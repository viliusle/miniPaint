/**
 * Worker that runs AI models with ONNX Runtime (MIT): on GPU with WebGPU, or on CPU if browser or computer has no WebGPU
 * or it fails. It does one task at a time, see ai.js.
 *
 * Message in:  {type: 'matte', model, image: ImageData}  opaque image of model.input_size
 *              {type: 'upscale', model, image: ImageData, scale}
 *              {type: 'inpaint', model, image: ImageData, mask: Uint8Array}  opaque image, mask: 0 = fill, 255 = known
 *              {type: 'segment', model, image: ImageData, image_id, points: [{x, y, include}], width, height}
 *              opaque image, its longer side is model.input_size; same image_id = same image. Points are in pixels of
 *              image. width, height: size of result
 *              model is item of models.js with absolute url
 * Message out: {type: 'progress', stage: 'download'|'prepare'|'run', value: 0..1, cpu: boolean}
 *              {type: 'tile', x, y, image: ImageData}  part of enlarged image
 *              {type: 'done', image: ImageData, max}  matte: alpha is probability of subject. Upscale: no image.
 *                                                     Inpaint: filled image
 *              {type: 'done', mask: {x, y, width, height, data}|null}  segment: see libs/selection-mask.js
 *              {type: 'error', message}
 */
import * as ort from 'onnxruntime-web/webgpu';
import {
	image_to_tensor, matte_to_image, plan_tiles, read_tile, write_tile, write_alpha, has_transparency, extend_colors,
	image_to_bytes, bytes_to_image, image_to_padded_tensor, choose_segment, remove_dots,
	segment_to_mask,
} from './ai-core.js';

const CACHE_NAME = 'miniPaint-ai-models';
const TILE_SIZE = 256;
const TILE_PADDING = 16;

ort.env.logLevel = 'error';
//more threads need cross origin isolated page
ort.env.wasm.numThreads = 1;

var session = null; //{url, object, provider}: the one used now
var sessions = []; //opened sessions, more than one only if model has several files
var embedding = null; //{image_id, url, data, dims}: result of encoder for last image, see run_segment()
var download_part = { start: 0, total: 0 }; //bytes of all files of model, total is 0 if there is only one file
var gpu_failed = false;

self.onmessage = async function (event) {
	var task = event.data;
	try {
		if (task.type == 'matte') {
			await run_matte(task);
		}
		else if (task.type == 'inpaint') {
			await run_inpaint(task);
		}
		else if (task.type == 'segment') {
			await run_segment(task);
		}
		else {
			await run_upscale(task);
		}
	}
	catch (error) {
		self.postMessage({ type: 'error', message: String(error && error.message ? error.message : error) });
	}
};

function send_progress(stage, value) {
	self.postMessage({ type: 'progress', stage: stage, value: value, cpu: session != null && session.provider == 'wasm' });
}

/**
 * returns content of model file, downloads it only if it is not in browser cache yet
 */
async function load_model(model) {
	//not available on pages without https
	var cache = null;
	if (self.caches && model.host != null) {
		cache = await self.caches.open(CACHE_NAME).catch(() => null);
	}
	if (cache != null) {
		var cached = await cache.match(model.url).catch(() => null);
		if (cached) {
			var content = new Uint8Array(await cached.arrayBuffer());
			if (await is_valid(content, model)) {
				return content;
			}
			await cache.delete(model.url);
		}
	}

	var content = await download(model);
	if (!await is_valid(content, model)) {
		throw new Error('Downloaded AI model is not valid.');
	}
	if (cache != null) {
		//no space left: works without cache
		await cache.put(model.url, new Response(content)).catch(() => null);
	}
	return content;
}

async function download(model) {
	var start = download_part.total ? download_part.start / download_part.total : 0;
	var share = download_part.total ? model.size / download_part.total : 1;
	send_progress('download', start);
	var options = { credentials: 'omit', referrerPolicy: 'no-referrer' };
	if (!(self.crypto && self.crypto.subtle)) {
		//browser checks content itself
		var bytes = model.sha256.match(/../g).map((value) => parseInt(value, 16));
		options.integrity = 'sha256-' + btoa(String.fromCharCode(...bytes));
	}
	try {
		var response = await fetch(model.url, options);
		if (!response.ok) {
			throw new Error(response.status);
		}
		var content = new Uint8Array(model.size);
		var position = 0;
		var last_progress = 0;
		var reader = response.body.getReader();
		while (true) {
			var part = await reader.read();
			if (part.done) {
				break;
			}
			if (position + part.value.length > model.size) {
				reader.cancel();
				throw new Error('wrong size');
			}
			content.set(part.value, position);
			position += part.value.length;
			if (position / model.size - last_progress >= 0.01) {
				last_progress = position / model.size;
				send_progress('download', start + last_progress * share);
			}
		}
	}
	catch (error) {
		throw new Error('AI model could not be downloaded (' + error.message + ').');
	}
	return content.subarray(0, position);
}

async function is_valid(content, model) {
	if (content.length != model.size) {
		return false;
	}
	if (!(self.crypto && self.crypto.subtle)) {
		return true; //already checked in download()
	}
	var hash = new Uint8Array(await self.crypto.subtle.digest('SHA-256', content));
	return Array.from(hash, (value) => value.toString(16).padStart(2, '0')).join('') == model.sha256;
}

async function has_gpu() {
	if (gpu_failed || !navigator.gpu) {
		return false;
	}
	var adapter = await navigator.gpu.requestAdapter().catch(() => null);
	//software emulation is slower than CPU version
	return adapter != null && !(adapter.info && adapter.info.isFallbackAdapter);
}

/**
 * prepares session of model, it is kept for next tasks until other model is needed
 *
 * @param {object} model
 * @param {object[]} [group] models used together, their sessions stay open
 */
async function open_session(model, group = [model]) {
	var urls = group.map((item) => item.url);
	await close_sessions((item) => !urls.includes(item.url));
	session = sessions.find((item) => item.url == model.url) || null;
	if (session != null) {
		return;
	}
	var content = await load_model(model);
	send_progress('prepare', 0);
	if (await has_gpu()) {
		try {
			session = {
				url: model.url,
				provider: 'webgpu',
				object: await ort.InferenceSession.create(content, { executionProviders: ['webgpu'], logSeverityLevel: 3 }),
			};
			sessions.push(session);
			return;
		}
		catch (error) {
			console.warn('AI model can not run on GPU, using CPU.', error);
			gpu_failed = true;
		}
	}
	session = {
		url: model.url,
		provider: 'wasm',
		object: await ort.InferenceSession.create(content, { executionProviders: ['wasm'], logSeverityLevel: 3 }),
	};
	sessions.push(session);
}

/**
 * @param {function} [filter] function(session) returns true for sessions to close, default: all
 */
async function close_sessions(filter = () => true) {
	var closed = sessions.filter(filter);
	sessions = sessions.filter((item) => !closed.includes(item));
	if (closed.includes(session)) {
		session = null;
	}
	for (var item of closed) {
		await item.object.release().catch(() => null);
	}
}

/**
 * runs model
 *
 * @param {object} model
 * @param {function} get_inputs function(input_names) returns {name: ort.Tensor}
 * @param {object[]} [group] see open_session()
 * @returns {Promise<{data: TypedArray, dims: int[], width: int, height: int}>}
 */
async function run_session(model, get_inputs, group) {
	await open_session(model, group);
	try {
		var result = await session.object.run(get_inputs(session.object.inputNames), [model.output]);
		var output = result[model.output];
		var data = await output.getData();
		return { data: data, dims: output.dims, width: output.dims[3], height: output.dims[2] };
	}
	catch (error) {
		if (session == null || session.provider != 'webgpu') {
			throw error;
		}
		//not enough GPU memory, or GPU was reset
		console.warn('AI model failed on GPU, using CPU.', error);
		gpu_failed = true;
		await close_sessions();
		return run_session(model, get_inputs, group);
	}
}

/**
 * runs model with one input
 *
 * @param {object} model
 * @param {Float32Array} tensor planar RGB
 * @param {int} width
 * @param {int} height
 * @returns {Promise<{data: Float32Array, width: int, height: int}>}
 */
function run_model(model, tensor, width, height) {
	return run_session(model, (names) => ({ [names[0]]: new ort.Tensor('float32', tensor, [1, 3, height, width]) }));
}

async function run_matte(task) {
	var image = task.image;
	await open_session(task.model);
	send_progress('run', 0);
	var output = await run_model(task.model, image_to_tensor(image.data, 128, 256), image.width, image.height);
	var matte = matte_to_image(output.data);
	self.postMessage({
		type: 'done',
		image: new ImageData(matte.data, output.width, output.height),
		max: matte.max,
	}, [matte.data.buffer]);
}

async function run_inpaint(task) {
	var { image, mask } = task;
	var bytes = image_to_bytes(image.data);
	await open_session(task.model);
	send_progress('run', 0);
	var output = await run_session(task.model, () => ({
		image: new ort.Tensor('uint8', bytes, [1, 3, image.height, image.width]),
		mask: new ort.Tensor('uint8', mask, [1, 1, image.height, image.width]),
	}));
	var data = bytes_to_image(output.data);
	self.postMessage({ type: 'done', image: new ImageData(data, output.width, output.height) }, [data.buffer]);
}

/**
 * finds object at given points. Encoder is slow, so its result is kept until image changes.
 */
async function run_segment(task) {
	var { model, image, points } = task;
	var group = [model, model.decoder];
	//both files are downloaded before work starts
	download_part = { start: 0, total: model.size + model.decoder.size };
	try {
		await open_session(model, group);
		download_part.start = model.size;
		await open_session(model.decoder, group);
	}
	finally {
		download_part = { start: 0, total: 0 };
	}
	send_progress('run', 0);

	if (embedding == null || embedding.image_id != task.image_id || embedding.url != model.url) {
		var size = model.input_size;
		var tensor = image_to_padded_tensor(image.data, image.width, image.height, size);
		var output = await run_session(model,
			(names) => ({ [names[0]]: new ort.Tensor('float32', tensor, [1, 3, size, size]) }), group);
		embedding = { image_id: task.image_id, url: model.url, data: output.data, dims: output.dims };
	}

	var values = points.flatMap((point) => [point.x, point.y, point.include ? 1 : 0]).concat([0, 0, -1]);
	var result = await run_session(model.decoder, () => ({
		embedding: new ort.Tensor('float32', embedding.data, embedding.dims),
		points: new ort.Tensor('float32', new Float32Array(values), [1, points.length + 1, 3]),
	}), group);
	//mask is 4 times smaller than image
	var cells = points.map((point) => ({ x: Math.floor(point.x / 4), y: Math.floor(point.y / 4), include: point.include }));
	var mask = segment_to_mask(remove_dots(choose_segment(result.data, cells), cells), image.width / model.input_size,
		image.height / model.input_size, task.width, task.height);
	self.postMessage({ type: 'done', mask: mask }, mask ? [mask.data.buffer] : []);
}

async function run_upscale(task) {
	var { model, image, scale } = task;
	var { width, height, data } = image;
	var reduce = model.scale / scale;
	var transparent = has_transparency(data);
	if (transparent) {
		extend_colors(data, width, height, TILE_PADDING);
	}

	await open_session(model);
	send_progress('run', 0);
	var columns = plan_tiles(width, TILE_SIZE, TILE_PADDING);
	var rows = plan_tiles(height, TILE_SIZE, TILE_PADDING);
	var total = columns.parts.length * rows.parts.length;
	var count = 0;
	for (var row of rows.parts) {
		for (var column of columns.parts) {
			var tensor = read_tile(data, width, height, column.start - TILE_PADDING, row.start - TILE_PADDING,
				columns.tile, rows.tile);
			var output = await run_model(model, tensor, columns.tile, rows.tile);
			var tile = new ImageData(
				write_tile(output.data, output.width, TILE_PADDING * model.scale, TILE_PADDING * model.scale,
					column.length * scale, row.length * scale, reduce),
				column.length * scale, row.length * scale
			);
			var x = column.start * scale;
			var y = row.start * scale;
			if (transparent) {
				write_alpha(tile.data, tile.width, tile.height, x, y, data, width, height, scale);
			}
			self.postMessage({ type: 'tile', x: x, y: y, image: tile }, [tile.data.buffer]);
			count++;
			send_progress('run', count / total);
		}
	}
	self.postMessage({ type: 'done' });
}
