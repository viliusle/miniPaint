/*
 * AI features: background removal, upscaling, object removal and selection of objects. Models run in a worker on this computer (ai-worker.js), images are
 * never sent anywhere. Worker, its runtime and models are loaded on first use.
 */

import app from './../../app.js';
import models from './models.js';
import config from './../../config.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Helper_class from './../helpers.js';
import Dialog_class from './../popup.js';
import { create_canvas, get_source_size } from './../layer-image.js';
import { get_inpaint_area, make_inpaint_mask } from './ai-core.js';

//worker with loaded model is kept for next use this long, then memory is freed
const KEEP_WORKER_TIME = 2 * 60 * 1000;
//subject is not found, if nothing is more probable (0-255)
const MIN_SUBJECT = 128;

var Helper = new Helper_class();
var worker = null;
var close_timer = null;
var running = false;
var segment_image = null; //last result of get_segment_image()
var segment_image_id = 0;

/**
 * error of task stopped by user, see run_with_progress()
 */
export class Canceled_error extends Error {}

/**
 * returns model from models.js, with changes from config.ai_models
 *
 * @param {string} name
 * @returns {object}
 */
export function get_model(name) {
	var model = Object.assign({}, models[name], (config.ai_models || {})[name]);
	model.url = new URL(model.url, document.baseURI).href;
	if (model.decoder) {
		model.decoder = Object.assign({}, model.decoder, { url: new URL(model.decoder.url, document.baseURI).href });
	}
	return model;
}

/**
 * returns files of model that must be downloaded from other website
 *
 * @param {string} name
 * @returns {Promise<object[]>} items have url, size and host
 */
async function get_missing_files(name) {
	var model = get_model(name);
	var missing = [];
	for (var file of [model, model.decoder]) {
		if (file == null || file.host == null) {
			continue;
		}
		//no cache on pages without https
		var cached = await Promise.resolve().then(() => window.caches.match(file.url)).catch(() => null);
		if (cached == null) {
			missing.push(file);
		}
	}
	return missing;
}

/**
 * true if user must be asked before model is downloaded from other website
 *
 * @param {string} name
 * @returns {Promise<boolean>}
 */
export async function needs_download(name) {
	return (await get_missing_files(name)).length > 0;
}

/**
 * Asks user before the first download of model. Nothing is asked while recorded action is playing: it was done for all its
 * steps before, see app.Recorder.confirm_models().
 *
 * @param {string} name
 * @returns {Promise<boolean>} true if model can be used
 */
export async function confirm_download(name) {
	return app.Recorder.is_playing() || ask_download(name);
}

/**
 * asks user before the first download of model from other website
 *
 * @param {string} name
 * @returns {Promise<boolean>} true if model can be used
 */
export async function ask_download(name) {
	var files = await get_missing_files(name);
	if (files.length == 0) {
		return true;
	}
	var size = files.reduce((sum, file) => sum + file.size, 0);
	var hosts = [...new Set(files.map((file) => file.host))].join(', ');
	var confirmed = false;
	return new Promise(function (resolve) {
		new Dialog_class().show({
			title: 'AI Model',
			params: [
				{
					title: 'Download:',
					html: '<span class="trn">This feature needs AI model, it will be downloaded only once.</span><br />'
						+ Math.round(size / 1000 / 1000) + ' MB, ' + hosts,
				},
				{
					title: 'Privacy:',
					html: '<span class="trn">Your image stays on this computer, it is not sent anywhere.</span>',
				},
			],
			on_finish: () => {
				confirmed = true;
			},
			on_close: () => resolve(confirmed),
		});
	});
}

function close_worker() {
	clearTimeout(close_timer);
	if (worker != null) {
		worker.terminate();
		worker = null;
	}
}

/**
 * runs one task in worker
 *
 * @param {object} message see ai-worker.js
 * @param {object} options
 * @param {function} [options.on_progress] function({stage, value, cpu})
 * @param {function} [options.on_tile]
 * @param {AbortSignal} [options.signal]
 * @param {boolean} [options.keep_image] image of message is used later, so it is copied to worker
 * @returns {Promise<object>} last message of worker
 */
function run_task(message, options) {
	if (running) {
		return Promise.reject(new Error('Please wait, previous task is still running.'));
	}
	running = true;
	clearTimeout(close_timer);
	return new Promise(function (resolve, reject) {
		if (worker == null) {
			worker = new Worker(new URL('./ai-worker.js', import.meta.url));
		}
		var finish = function (callback, value, keep_worker) {
			running = false;
			if (options.signal) {
				options.signal.removeEventListener('abort', on_abort);
			}
			if (keep_worker) {
				close_timer = setTimeout(close_worker, KEEP_WORKER_TIME);
			}
			else {
				close_worker();
			}
			callback(value);
		};
		var on_abort = function () {
			finish(reject, new Canceled_error('Canceled'), false);
		};
		if (options.signal) {
			if (options.signal.aborted) {
				return on_abort();
			}
			options.signal.addEventListener('abort', on_abort);
		}
		worker.onmessage = function (event) {
			var type = event.data.type;
			if (type == 'progress' && options.on_progress) {
				options.on_progress(event.data);
			}
			else if (type == 'tile') {
				options.on_tile(event.data);
			}
			else if (type == 'done') {
				finish(resolve, event.data, true);
			}
			else if (type == 'error') {
				finish(reject, new Error(event.data.message), false);
			}
		};
		worker.onerror = function (event) {
			event.preventDefault();
			finish(reject, new Error('AI worker error: ' + (event.message || 'unknown')), false);
		};
		worker.postMessage(message, options.keep_image ? [] : [message.image.data.buffer]);
	});
}

/**
 * finds main subject of image
 *
 * @param {CanvasImageSource} source
 * @param {object} [options] on_progress, signal, see run_task()
 * @returns {Promise<HTMLCanvasElement|null>} layer mask (see layer-mask.js) of image size that shows only the subject,
 *     null if there is no clear subject
 */
export async function get_subject_mask(source, options) {
	var model = get_model('background');
	var size = get_source_size(source);

	//model always gets image of same size, proportions do not matter
	var input = create_canvas(model.input_size, model.input_size);
	var ctx = input.getContext('2d', { willReadFrequently: true });
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, input.width, input.height);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, input.width, input.height);

	var result = await run_task({
		type: 'matte',
		model: model,
		image: ctx.getImageData(0, 0, input.width, input.height),
	}, options || {});
	if (result.max < MIN_SUBJECT) {
		return null;
	}

	var small = create_canvas(result.image.width, result.image.height);
	small.getContext('2d').putImageData(result.image, 0, 0);
	var mask = create_canvas(size.width, size.height);
	var mask_ctx = mask.getContext('2d');
	mask_ctx.imageSmoothingQuality = 'high';
	mask_ctx.drawImage(small, 0, 0, size.width, size.height);
	return mask;
}

/**
 * enlarges image and restores its details
 *
 * @param {CanvasImageSource} source
 * @param {int} scale 2 or 4
 * @param {object} [options] on_progress, signal, see run_task()
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function upscale_canvas(source, scale, options) {
	var size = get_source_size(source);
	var input = create_canvas(size.width, size.height);
	var ctx = input.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(source, 0, 0);

	var canvas = create_canvas(size.width * scale, size.height * scale);
	var canvas_ctx = canvas.getContext('2d', { willReadFrequently: true });
	await run_task({
		type: 'upscale',
		model: get_model('upscale'),
		image: ctx.getImageData(0, 0, size.width, size.height),
		scale: scale,
	}, Object.assign({}, options, {
		on_tile: (tile) => canvas_ctx.putImageData(tile.image, tile.x, tile.y),
	}));
	return canvas;
}

/**
 * fills painted area with content made by AI, see get_inpaint_area() for area that model sees
 *
 * @param {CanvasImageSource} source image, opaque in area of mask
 * @param {HTMLCanvasElement} mask_canvas same size as image, pixels with alpha above 0 are filled
 * @param {{x: int, y: int, width: int, height: int}} bounds area that contains whole mask, inside of image
 * @param {object} [options] on_progress, signal, see run_task()
 * @returns {Promise<{canvas: HTMLCanvasElement, scale: number}>} canvas: new image, scale: resolution of new content,
 *     1 = same as image, 0.5 = half
 */
export async function inpaint_canvas_ai(source, mask_canvas, bounds, options) {
	var model = get_model('inpaint');
	var width = mask_canvas.width;
	var height = mask_canvas.height;
	var area = get_inpaint_area(bounds, width, height);
	//model works in its own size anyway, smaller input is faster
	var scale = Math.min(1, model.input_size / Math.max(area.width, area.height));
	var small_width = Math.max(1, Math.round(area.width * scale));
	var small_height = Math.max(1, Math.round(area.height * scale));
	var read = function (image) {
		var canvas = create_canvas(small_width, small_height);
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, small_width, small_height);
		return ctx.getImageData(0, 0, small_width, small_height);
	};
	//smaller content is enlarged later, its soft edge must stay outside of painted area
	var mask = make_inpaint_mask(read(mask_canvas).data, small_width, small_height, scale < 1 ? 2 : 1);

	var result = await run_task({
		type: 'inpaint',
		model: model,
		image: read(source),
		mask: mask,
	}, options || {});

	//new content, only in mask
	var content = create_canvas(small_width, small_height);
	var content_ctx = content.getContext('2d');
	content_ctx.putImageData(result.image, 0, 0);
	var alpha = new ImageData(small_width, small_height);
	for (var i = 0; i < mask.length; i++) {
		alpha.data[i * 4 + 3] = 255 - mask[i];
	}
	var alpha_canvas = create_canvas(small_width, small_height);
	alpha_canvas.getContext('2d').putImageData(alpha, 0, 0);
	content_ctx.globalCompositeOperation = 'destination-in';
	content_ctx.drawImage(alpha_canvas, 0, 0);

	var canvas = create_canvas(width, height);
	var ctx = canvas.getContext('2d');
	ctx.drawImage(source, 0, 0);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(content, area.x, area.y, area.width, area.height);
	return { canvas: canvas, scale: scale };
}

/**
 * Prepares image for select_object(). Same object is returned while image looks the same, so caller can use it to find
 * out that image was changed.
 *
 * @param {HTMLCanvasElement} canvas
 * @returns {{id: int, pixels: ImageData, width: int, height: int}} width, height: size of canvas
 */
export function get_segment_image(canvas) {
	var scale = get_model('segment').input_size / Math.max(canvas.width, canvas.height);
	var input = create_canvas(canvas.width * scale, canvas.height * scale);
	var ctx = input.getContext('2d', { willReadFrequently: true });
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, input.width, input.height);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(canvas, 0, 0, input.width, input.height);
	var pixels = ctx.getImageData(0, 0, input.width, input.height);

	var last = segment_image;
	if (last != null && last.width == canvas.width && last.height == canvas.height) {
		var a = new Uint32Array(last.pixels.data.buffer);
		var b = new Uint32Array(pixels.data.buffer);
		if (a.length == b.length && a.every((value, i) => value == b[i])) {
			return last;
		}
	}
	segment_image = { id: ++segment_image_id, pixels: pixels, width: canvas.width, height: canvas.height };
	return segment_image;
}

/**
 * finds object of image
 *
 * @param {object} image see get_segment_image()
 * @param {Array<{x: number, y: number, include: boolean}>} points in pixels of image, include: point is on the object,
 *     otherwise it is outside of it
 * @param {object} [options] on_progress, signal, see run_task()
 * @returns {Promise<object|null>} selection mask (see selection-mask.js), null if nothing was found
 */
export async function select_object(image, points, options) {
	var result = await run_task({
		type: 'segment',
		model: get_model('segment'),
		image: image.pixels,
		image_id: image.id,
		points: points.map((point) => ({
			x: point.x * image.pixels.width / image.width,
			y: point.y * image.pixels.height / image.height,
			include: point.include,
		})),
		width: image.width,
		height: image.height,
	}, Object.assign({}, options, { keep_image: true }));
	return result.mask;
}

/**
 * Runs AI task and shows its progress with cancel button. Errors are shown to user.
 *
 * @param {string} title what is done, e.g. 'Upscaling'
 * @param {function} task async function({on_progress, signal})
 * @param {int} [delay] progress is shown only if task takes longer, in ms
 * @returns {Promise<*>} result of task, undefined if it failed or was canceled
 * @throws {Canceled_error} only while recorded action is playing: it must stop
 */
export async function run_with_progress(title, task, delay = 0) {
	if (running) {
		alertify.error('Please wait, previous task is still running.');
		return;
	}
	var controller = new AbortController();
	var content = document.createElement('div');
	content.className = 'ai_progress';
	var text = document.createElement('span');
	text.textContent = title + '...';
	var button = document.createElement('button');
	button.type = 'button';
	button.className = 'trn';
	button.textContent = 'Cancel';
	button.addEventListener('click', () => controller.abort());
	content.append(text, button);

	config.background_tasks++;
	var finished = false;
	var notification = null;
	var show = function () {
		notification = alertify.message(content, 0);
		//click closes other messages, but this one is needed until the end
		notification.ondismiss = () => finished;
	};
	var timer = null;
	if (delay > 0) {
		timer = setTimeout(show, delay);
	}
	else {
		show();
	}
	try {
		return await task({
			signal: controller.signal,
			on_progress: function (progress) {
				var percent = Math.round(progress.value * 100) + '%';
				if (progress.stage == 'download') {
					text.textContent = 'Downloading AI model... ' + percent;
				}
				else if (progress.stage == 'run' && progress.value > 0) {
					text.textContent = title + '... ' + percent;
				}
				else {
					text.textContent = title + '...';
				}
				if (progress.cpu) {
					text.textContent += ' (without GPU, can take a few minutes)';
				}
			},
		});
	}
	catch (error) {
		if (!(error instanceof Canceled_error)) {
			console.warn(error);
			alertify.error(Helper.escapeHtml(error.message));
		}
		else if (app.Recorder.is_playing()) {
			throw error;
		}
	}
	finally {
		finished = true;
		config.background_tasks--;
		clearTimeout(timer);
		if (notification != null) {
			notification.dismiss();
		}
	}
}
