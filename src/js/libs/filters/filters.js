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
import { clip_rect, get_effect_area, save_effect_area } from './effect-area.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const MAX_WORKERS = 8;
const MIN_STRIP_ROWS = 16;
const PROGRESS_MESSAGE_DELAY = 400; //ms

/**
 * how ImageFilters functions can be split into strips. Functions not listed here run as one piece.
 * overlap(args) - rows above and below strip (and columns at sides of selection) needed to compute pixels exactly
 * align(args) - strip top must be multiple of this (e.g. mosaic blocks)
 */
const STRIP_RULES = {
	Sharpen: { overlap: () => 1 },
	Edge: { overlap: () => 1 },
	Emboss: { overlap: () => 1 },
	Solarize: { overlap: () => 0 },
	Oil: { overlap: (args) => args[0] },
	Mosaic: { overlap: () => 0, align: (args) => args[0] },
	MapColors: { overlap: () => 0 },
	//Dither, DitherColors: error diffusion depends on all previous pixels, can not be split
};

var workers = null; //[{worker, pending}]
var workers_failed = false;
var request_id = 0;
var requests = {}; //id -> {resolve, reject}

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
	if (document.hidden) {
		//timers of background tab wait for a second, later for a minute: File > Batch Process would almost stop
		return new Promise((resolve) => {
			var channel = new MessageChannel();
			channel.port1.onmessage = () => {
				channel.port1.close();
				resolve();
			};
			channel.port2.postMessage(null);
		});
	}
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
 * returns part of image that filter must read, so pixels of area are computed the same as from whole image.
 * Filters that can not be split get only area itself: e.g. dithering starts at corner of area.
 *
 * @param {string} name ImageFilters function name
 * @param {Array} args
 * @param {object} area {x, y, width, height}
 * @param {int} width image size
 * @param {int} height
 * @returns {object} {x, y, width, height}
 */
export function get_filter_source_rect(name, args, area, width, height) {
	var whole = { x: 0, y: 0, width: width, height: height };
	var rule = STRIP_RULES[name];
	if (rule == undefined)
		return area;
	var overlap = Math.ceil(rule.overlap(args));
	var align = rule.align ? rule.align(args) : 1;
	if (!(overlap >= 0) || !(align >= 1) || Math.floor(align) != align)
		return whole;
	var left = Math.floor(Math.max(0, area.x - overlap) / align) * align;
	var top = Math.floor(Math.max(0, area.y - overlap) / align) * align;
	var right = Math.ceil((area.x + area.width + overlap) / align) * align;
	var bottom = Math.ceil((area.y + area.height + overlap) / align) * align;
	return clip_rect({ x: left, y: top, width: right - left, height: bottom - top }, width, height) || whole;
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
 * copies part of source image to empty canvas and runs filter on it, in workers if possible. Source is copied and read
 * strip by strip, so main thread is not blocked for long and no full size copy of pixels is needed.
 *
 * @param {CanvasRenderingContext2D} ctx empty canvas of part size, should be CPU backed (willReadFrequently)
 * @param {HTMLCanvasElement|HTMLImageElement} source
 * @param {object} part {x, y, width, height} of source
 * @param {object} [range] {top, bottom} only these rows of part are needed: other rows of result may stay empty
 * @returns {Promise<object|null>} bounding box of changed pixels, inside of part
 */
async function run_canvas_filter(ctx, source, part, name, args, range) {
	var width = part.width;
	var height = part.height;
	var copied_bottom = 0;
	function copy_rows(top, bottom) {
		//strips are read top to bottom, neighbours overlap: copy only new rows
		top = Math.max(top, copied_bottom);
		if (bottom > top) {
			ctx.drawImage(source, part.x, part.y + top, width, bottom - top, 0, top, width, bottom - top);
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
	ctx.drawImage(source, part.x, part.y, width, height, 0, 0, width, height);
	var image_data = ctx.getImageData(0, 0, width, height);
	var before = image_data.data.slice();
	run_on_main_thread(image_data, name, args);
	ctx.putImageData(image_data, 0, 0);
	return get_changed_rect(before, image_data.data, width, height);
}

/**
 * applies ImageFilters function to image layer in workers and saves result with Update_layer_image_action.
 * Only selected part, or whole layer if nothing is selected, is processed (see effect-area.js).
 * If layer pixels were changed while filter was running, result is dropped.
 *
 * @param {string} name ImageFilters function name
 * @param {Array|function} args filter arguments, or function({width, height}) returning them
 *     (when they depend on image size)
 * @param {int} [layer_id] default active layer
 * @param {string} [description] name of history step
 * @returns {Promise} resolves when history action is done
 */
export async function apply_filter_to_layer(name, args, layer_id, description) {
	if (layer_id == null)
		layer_id = config.layer.id;
	//geometry of pixels: of mask, if it has own position
	var layer = app.Layers.get_pixel_layer(app.Layers.get_layer(layer_id));
	//pixels, or gray view of layer mask if mask is edited
	var link = app.Layers.get_pixel_source(layer);
	var width = layer.width_original;
	var height = layer.height_original;
	if (typeof args == 'function')
		args = args({ width: width, height: height });
	args = args || [];

	//only selected part is computed
	var mask = app.Selection.get_mask();
	var area = get_effect_area(layer, width, height);
	if (area == null) {
		//selection does not cover layer
		return;
	}
	var part = get_filter_source_rect(name, args, area, width, height);
	var range = { top: area.y - part.y, bottom: area.y - part.y + area.height };

	config.background_tasks++;
	var message = null;
	var message_timer = setTimeout(function () {
		message = alertify.message('Applying effect...', 0);
	}, PROGRESS_MESSAGE_DELAY);
	try {
		//like Layers.convert_layer_to_canvas(layer_id, true), but CPU backed canvas: reading and writing its
		//pixels is much faster than with GPU canvas
		var canvas = create_canvas(part.width, part.height);
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		var changed_rect = await run_canvas_filter(ctx, link, part, name, args, range);
		await next_task();

		layer = app.Layers.get_layer(layer_id);
		if (!layer || app.Layers.get_pixel_source(layer) !== link) {
			alertify.error('Layer was changed while effect was running, effect was not applied.');
			return;
		}
		var area_after = get_effect_area(layer, width, height);
		if (app.Selection.get_mask() !== mask || (area_after != null && (area_after.x < area.x || area_after.y < area.y
			|| area_after.x + area_after.width > area.x + area.width
			|| area_after.y + area_after.height > area.y + area.height))) {
			//not computed pixels could be inside new area (selection or layer position changed)
			alertify.error('Selection was changed while effect was running, effect was not applied.');
			return;
		}
		//changed area is already known, so action does not need to compare pixels again
		if (changed_rect != null) {
			changed_rect = clip_rect({
				x: Math.max(area.x, part.x + changed_rect.x),
				y: Math.max(area.y, part.y + changed_rect.y),
				width: Math.min(area.x + area.width, part.x + changed_rect.x + changed_rect.width)
					- Math.max(area.x, part.x + changed_rect.x),
				height: Math.min(area.y + area.height, part.y + changed_rect.y + changed_rect.height)
					- Math.max(area.y, part.y + changed_rect.y),
			}, width, height);
		}
		return await save_effect_area(layer, link, canvas, part, area,
			changed_rect || { x: 0, y: 0, width: 0, height: 0 }, description);
	}
	finally {
		config.background_tasks--;
		clearTimeout(message_timer);
		if (message != null)
			message.dismiss();
	}
}
