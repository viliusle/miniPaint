/**
 * Runs pixel filters (libs/imagefilters.js) in Web Workers, so the main thread stays responsive.
 *
 * Image is split into horizontal strips that are processed in parallel by a pool of workers. Filters that read
 * neighbour pixels get extra overlap rows, so the result is exactly the same as running the filter on whole image
 * in one piece. Filters without strip rule run in one worker as one piece.
 * If workers can not be used, filters run on main thread.
 */
import app from './../../app.js';
import config from './../../config.js';
import ImageFilters from './../imagefilters.js';
import { create_canvas } from './../layer-image.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const MAX_WORKERS = 8;
const MIN_STRIP_ROWS = 16;
const PROGRESS_MESSAGE_DELAY = 400; //ms

/**
 * how ImageFilters functions can be split into strips. Functions not listed here run as one piece.
 * overlap(args) - rows above and below strip needed to compute strip pixels exactly
 * align(args) - strip top must be multiple of this (e.g. mosaic blocks)
 */
const STRIP_RULES = {
	Sharpen: { overlap: () => 1 },
	Edge: { overlap: () => 1 },
	Emboss: { overlap: () => 1 },
	Enrich: { overlap: () => 1 },
	Solarize: { overlap: () => 0 },
	Oil: { overlap: (args) => args[0] },
	Mosaic: { overlap: () => 0, align: (args) => args[0] },
	//each pass blurs vertically by vRadius
	BoxBlur: { overlap: (args) => args[1] * args[2] },
	//Dither: error diffusion depends on all previous pixels, can not be split
};

var workers = null; //[{worker, pending}]
var workers_failed = false;
var request_id = 0;
var requests = {}; //id -> {resolve, reject}
var running = 0; //filters applied to layers that are not finished yet

class Worker_failure extends Error {}

function get_pool_size() {
	var cores = navigator.hardwareConcurrency || 4;
	return Math.max(1, Math.min(MAX_WORKERS, cores));
}

function create_worker() {
	var entry = { worker: null, pending: 0 };
	entry.worker = new Worker(new URL('./filter-worker.js', import.meta.url));
	entry.worker.onmessage = function (event) {
		var request = requests[event.data.id];
		if (request == undefined)
			return;
		delete requests[event.data.id];
		entry.pending--;
		if (event.data.error != undefined)
			request.reject(new Error(event.data.error));
		else
			request.resolve(event.data);
	};
	entry.worker.onerror = function (event) {
		//worker could not be loaded or crashed: stop using workers
		var error = new Worker_failure('Filter worker error: ' + (event.message || 'unknown'));
		workers_failed = true;
		terminate_workers(error);
	};
	return entry;
}

/**
 * stops all workers, pending filters are rejected
 */
export function terminate_workers(error) {
	if (workers == null)
		return;
	for (var entry of workers) {
		entry.worker.terminate();
	}
	workers = null;
	error = error || new Worker_failure('Filter workers terminated');
	var pending = requests;
	requests = {};
	for (var id in pending) {
		pending[id].reject(error);
	}
}

function get_workers() {
	if (workers_failed || typeof Worker == 'undefined')
		return null;
	if (workers == null) {
		try {
			workers = [];
			var size = get_pool_size();
			for (var i = 0; i < size; i++) {
				workers.push(create_worker());
			}
		}
		catch (error) {
			console.warn('Filter workers are not available, using main thread.', error);
			workers_failed = true;
			terminate_workers();
			return null;
		}
	}
	return workers;
}

function post_job(message, transfer) {
	var pool = get_workers();
	if (pool == null)
		return Promise.reject(new Worker_failure('No workers'));

	//least busy worker
	var entry = pool[0];
	for (var item of pool) {
		if (item.pending < entry.pending)
			entry = item;
	}

	var id = ++request_id;
	message.id = id;
	return new Promise(function (resolve, reject) {
		requests[id] = { resolve: resolve, reject: reject };
		entry.pending++;
		entry.worker.postMessage(message, transfer);
	});
}

/**
 * lets browser handle input and paint a frame between long main thread steps
 */
function next_task() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * splits image rows into strips
 *
 * @param {object} [range] {top, bottom}: only these rows are needed (e.g. selected area). Strips then cover at least
 *     these rows, if filter can be split; otherwise whole image.
 * @returns {Array<{top: int, rows: int, overlap: int}>}
 */
export function plan_strips(name, args, width, height, max_strips, range) {
	var single = [{ top: 0, rows: height, overlap: 0 }];
	var rule = STRIP_RULES[name];
	if (rule == undefined)
		return single;

	var overlap = Math.ceil(rule.overlap(args));
	if (!(overlap >= 0) || !isFinite(overlap))
		return single;
	var align = rule.align ? rule.align(args) : 1;
	if (!(align >= 1) || Math.floor(align) != align)
		return single;

	var start = 0;
	var end = height;
	if (range) {
		start = Math.floor(Math.max(0, range.top) / align) * align;
		end = Math.min(height, Math.ceil(Math.max(start + 1, range.bottom) / align) * align);
		if (start == 0 && end == height)
			range = null;
	}
	var span = end - start;
	if (max_strips < 2) {
		return range ? [{ top: start, rows: span, overlap: overlap }] : single;
	}

	var rows = Math.max(Math.ceil(span / max_strips), MIN_STRIP_ROWS, overlap * 2);
	rows = Math.ceil(rows / align) * align;
	if (rows >= span)
		return range ? [{ top: start, rows: span, overlap: overlap }] : single;

	var strips = [];
	for (var top = start; top < end; top += rows) {
		strips.push({ top: top, rows: Math.min(rows, end - top), overlap: overlap });
	}
	return strips;
}

/**
 * returns bounding box of changed pixels, or null
 */
function get_changed_rect(before, after, width, height) {
	var a = new Uint32Array(before.buffer, before.byteOffset, width * height);
	var b = new Uint32Array(after.buffer, after.byteOffset, width * height);
	var left = width, right = -1, top = -1, bottom = -1;
	for (var y = 0; y < height; y++) {
		var row = y * width;
		var x = 0;
		while (x < width && a[row + x] === b[row + x]) x++;
		if (x == width)
			continue;
		if (top == -1) top = y;
		bottom = y;
		if (x < left) left = x;
		for (var x2 = width - 1; x2 > right && x2 >= x; x2--) {
			if (a[row + x2] !== b[row + x2]) {
				right = x2;
				break;
			}
		}
	}
	if (top == -1)
		return null;
	return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * joins rectangles (null = empty)
 */
function union_rect(a, b) {
	if (a == null) return b;
	if (b == null) return a;
	var x = Math.min(a.x, b.x);
	var y = Math.min(a.y, b.y);
	return {
		x: x,
		y: y,
		width: Math.max(a.x + a.width, b.x + b.width) - x,
		height: Math.max(a.y + a.height, b.y + b.height) - y,
	};
}

/**
 * runs filter in workers, strip by strip
 *
 * @param {function(int, int): Uint8ClampedArray} read_rows returns new copy of pixels of rows (top, count)
 * @param {object} [range] {top, bottom} rows that are needed, see plan_strips()
 * @returns {Promise<{strips: Array<{top: int, rows: int, pixels: Uint8ClampedArray}>, rect: object|null}>}
 *     filtered pixels of each strip and bounding box of changed pixels
 */
async function run_in_workers(read_rows, width, height, name, args, range) {
	var strips = plan_strips(name, args, width, height, get_pool_size(), range);
	var jobs = [];
	for (var i = 0; i < strips.length; i++) {
		var strip = strips[i];
		var source_top = Math.max(0, strip.top - strip.overlap);
		var source_bottom = Math.min(height, strip.top + strip.rows + strip.overlap);
		var buffer = read_rows(source_top, source_bottom - source_top).buffer;
		jobs.push(post_job({
			name: name,
			args: args,
			width: width,
			height: source_bottom - source_top,
			buffer: buffer,
			keep_top: strip.top - source_top,
			keep_rows: strip.rows,
		}, [buffer]));
		if (i < strips.length - 1) {
			//first workers can start, and browser can paint, while next strip is read
			await next_task();
		}
	}
	var results = await Promise.all(jobs);

	var rect = null;
	for (var i = 0; i < strips.length; i++) {
		strips[i].pixels = new Uint8ClampedArray(results[i].buffer);
		var strip_rect = results[i].rect;
		if (strip_rect) {
			strip_rect.y += strips[i].top;
			rect = union_rect(rect, strip_rect);
		}
	}
	return { strips: strips, rect: rect };
}

function run_on_main_thread(image_data, name, args) {
	var filter = ImageFilters[name];
	if (typeof filter != 'function') {
		throw new Error('Unknown filter: ' + name);
	}
	var result = filter.apply(ImageFilters, [image_data].concat(args));
	if (result !== image_data) {
		image_data.data.set(result.data);
	}
	return image_data;
}

/**
 * runs ImageFilters function in workers.
 * Result is written into given image_data, so caller should not use its pixels until promise resolves.
 *
 * @param {ImageData} image_data
 * @param {string} name ImageFilters function name, e.g. 'Sharpen'
 * @param {Array} args other arguments of filter function, must be cloneable
 * @returns {Promise<ImageData>} same image_data, with filtered pixels
 */
export async function run_image_filter(image_data, name, args) {
	args = args || [];
	var width = image_data.width;
	var height = image_data.height;
	if (width == 0 || height == 0)
		return image_data;

	if (get_workers() != null) {
		try {
			var pixels = image_data.data;
			var result = await run_in_workers(function (top, rows) {
				return pixels.slice(top * width * 4, (top + rows) * width * 4);
			}, width, height, name, args);
			for (var strip of result.strips) {
				pixels.set(strip.pixels, strip.top * width * 4);
			}
			return image_data;
		}
		catch (error) {
			//image_data is not changed until all strips are done, so it can be used again
			if (!(error instanceof Worker_failure))
				throw error;
			console.warn('Filter workers failed, using main thread.', error);
		}
	}
	return run_on_main_thread(image_data, name, args);
}

/**
 * copies source image to empty canvas and runs filter on it, in workers if possible. Source is copied and read
 * strip by strip, so main thread is not blocked for long and no full size copy of pixels is needed.
 *
 * @param {CanvasRenderingContext2D} ctx empty canvas of source size, should be CPU backed (willReadFrequently)
 * @param {HTMLCanvasElement|HTMLImageElement} source
 * @param {object} [range] {top, bottom} only these rows are needed: other rows of result may stay empty
 * @returns {Promise<object|null>} bounding box of changed pixels
 */
async function run_canvas_filter(ctx, source, width, height, name, args, range) {
	var copied_bottom = 0;
	function copy_rows(top, bottom) {
		//strips are read top to bottom, neighbours overlap: copy only new rows
		top = Math.max(top, copied_bottom);
		if (bottom > top) {
			ctx.drawImage(source, 0, top, width, bottom - top, 0, top, width, bottom - top);
			copied_bottom = bottom;
		}
	}

	if (get_workers() != null) {
		try {
			var result = await run_in_workers(function (top, rows) {
				copy_rows(top, top + rows);
				return ctx.getImageData(0, top, width, rows).data;
			}, width, height, name, args, range);
			await next_task();
			for (var strip of result.strips) {
				ctx.putImageData(new ImageData(strip.pixels, width, strip.rows), 0, strip.top);
			}
			return result.rect;
		}
		catch (error) {
			//canvas is not changed until all strips are done, so it can be used again
			if (!(error instanceof Worker_failure))
				throw error;
			console.warn('Filter workers failed, using main thread.', error);
		}
	}
	ctx.clearRect(0, 0, width, height);
	ctx.drawImage(source, 0, 0);
	var image_data = ctx.getImageData(0, 0, width, height);
	var before = image_data.data.slice();
	run_on_main_thread(image_data, name, args);
	ctx.putImageData(image_data, 0, 0);
	return get_changed_rect(before, image_data.data, width, height);
}

/**
 * applies ImageFilters function to image layer in workers and saves result with Update_layer_image_action.
 * If layer pixels were changed while filter was running, result is dropped.
 *
 * @param {string} name ImageFilters function name
 * @param {Array|function} args filter arguments, or function({width, height}) returning them
 *     (when they depend on image size)
 * @param {int} [layer_id] default active layer
 * @returns {Promise} resolves when history action is done
 */
export async function apply_filter_to_layer(name, args, layer_id) {
	if (layer_id == null)
		layer_id = config.layer.id;
	var layer = app.Layers.get_layer(layer_id);
	//pixels, or gray view of layer mask if mask is edited
	var link = app.Layers.get_pixel_source(layer);
	var target = app.Layers.is_mask_edit(layer) ? 'gray' : 'link';
	var width = layer.width_original;
	var height = layer.height_original;
	if (typeof args == 'function')
		args = args({ width: width, height: height });
	args = args || [];

	//with pixel selection only selected rows are computed (if filter can be split), rest comes from old pixels
	var mask = app.Selection.get_mask();
	var selection = app.Selection.get_layer_selection(layer, width, height);
	var range = null;
	if (selection != null) {
		if (selection.rect == null) {
			//selection does not cover layer
			return;
		}
		range = { top: selection.rect.y, bottom: selection.rect.y + selection.rect.height };
	}

	running++;
	config.background_tasks = running;
	var message = null;
	var message_timer = setTimeout(function () {
		message = alertify.message('Applying effect...', 0);
	}, PROGRESS_MESSAGE_DELAY);
	try {
		//like Layers.convert_layer_to_canvas(layer_id, true), but CPU backed canvas: reading and writing its
		//pixels is much faster than with GPU canvas
		var canvas = create_canvas(width, height);
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		var changed_rect = await run_canvas_filter(ctx, link, width, height, name, args, range);
		await next_task();

		layer = app.Layers.get_layer(layer_id);
		if (!layer || app.Layers.get_pixel_source(layer) !== link) {
			alertify.error('Layer was changed while effect was running, effect was not applied.');
			return;
		}
		var selection_after = app.Selection.get_layer_selection(layer, width, height);
		if (app.Selection.get_mask() !== mask || (selection_after && selection_after.rect
			&& (selection_after.rect.y < range.top || selection_after.rect.y + selection_after.rect.height > range.bottom))) {
			//not computed rows could be inside new selection (selection or layer position changed)
			alertify.error('Selection was changed while effect was running, effect was not applied.');
			return;
		}
		//changed area is already known, so action does not need to compare pixels again
		return await app.State.do_action(
			new app.Actions.Update_layer_image_action(canvas, layer_id, changed_rect || { x: 0, y: 0, width: 0, height: 0 },
				{ target: target })
		);
	}
	finally {
		running--;
		config.background_tasks = running;
		clearTimeout(message_timer);
		if (message != null)
			message.dismiss();
	}
}
