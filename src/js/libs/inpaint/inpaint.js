/**
 * Main thread helper for object removal (inpainting). Crops the area around the mask, runs the fill
 * in a Web Worker and returns a new canvas with the result.
 */

var worker = null;
var request_id = 0;
var requests = {};

function get_worker() {
	if (worker != null)
		return worker;

	var new_worker = new Worker(new URL('./inpaint-worker.js', import.meta.url));
	new_worker.onmessage = function (event) {
		var request = requests[event.data.id];
		if (request == undefined)
			return;
		if (event.data.progress != undefined) {
			if (request.on_progress)
				request.on_progress(event.data.progress);
			return;
		}
		delete requests[event.data.id];
		if (event.data.error != undefined)
			request.reject(new Error(event.data.error));
		else
			request.resolve(event.data.data);
	};
	new_worker.onerror = function (event) {
		var error = new Error('Inpaint worker error: ' + (event.message || 'unknown'));
		for (var id in requests) {
			requests[id].reject(error);
		}
		requests = {};
		new_worker.terminate();
		if (worker === new_worker)
			worker = null;
	};
	worker = new_worker;
	return worker;
}

/**
 * runs task in worker
 *
 * @param {object} message see inpaint-worker.js, its arrays are transferred (can not be used later)
 * @param {function} [on_progress]
 * @returns {Promise<Uint8ClampedArray>}
 */
function run_worker(message, on_progress) {
	return new Promise(function (resolve, reject) {
		var id = ++request_id;
		requests[id] = {resolve: resolve, reject: reject, on_progress: on_progress};
		var buffers = [message.data, message.mask, message.source, message.guess].filter(Boolean).map((array) => array.buffer);
		get_worker().postMessage(Object.assign({id: id}, message), buffers);
	});
}

/**
 * area around the hole that is used as sample source
 */
function get_margin(bounds) {
	return Math.max(48, Math.round(Math.max(bounds.width, bounds.height) * 1.5));
}

/**
 * returns bounding box of non transparent mask pixels, or null if mask is empty
 *
 * @param {HTMLCanvasElement} mask_canvas
 * @returns {{x: int, y: int, width: int, height: int}|null}
 */
export function get_canvas_mask_bounds(mask_canvas) {
	var data = mask_canvas.getContext('2d').getImageData(0, 0, mask_canvas.width, mask_canvas.height).data;
	return get_mask_bounds(data, mask_canvas.width, mask_canvas.height);
}

function get_mask_bounds(mask_data, width, height) {
	var min_x = width, min_y = height, max_x = -1, max_y = -1;
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			if (mask_data[(y * width + x) * 4 + 3] > 0) {
				if (x < min_x) min_x = x;
				if (x > max_x) max_x = x;
				if (y < min_y) min_y = y;
				if (y > max_y) max_y = y;
			}
		}
	}
	if (max_x < 0)
		return null;
	return {x: min_x, y: min_y, width: max_x - min_x + 1, height: max_y - min_y + 1};
}

/**
 * fills masked area of image with content from surrounding area
 *
 * @param {HTMLCanvasElement} source_canvas image
 * @param {HTMLCanvasElement} mask_canvas same size as image, any non transparent pixel will be filled
 * @param {function} [on_progress] called with value 0..1
 * @param {{canvas: HTMLCanvasElement, scale: number}} [guess] filled image of same size, its content has lower
 *     resolution (scale), see inpaint_canvas_ai() in libs/ai/ai.js
 * @returns {Promise<HTMLCanvasElement|null>} new canvas, or null if mask is empty
 */
export function inpaint_canvas(source_canvas, mask_canvas, on_progress, guess) {
	var width = source_canvas.width;
	var height = source_canvas.height;
	var mask_data = mask_canvas.getContext('2d').getImageData(0, 0, width, height).data;
	var bounds = get_mask_bounds(mask_data, width, height);
	if (bounds == null)
		return Promise.resolve(null);

	//area around hole that is used as sample source
	var margin = get_margin(bounds);
	var crop_x = Math.max(0, bounds.x - margin);
	var crop_y = Math.max(0, bounds.y - margin);
	var crop_w = Math.min(width, bounds.x + bounds.width + margin) - crop_x;
	var crop_h = Math.min(height, bounds.y + bounds.height + margin) - crop_y;

	var image_data = source_canvas.getContext('2d').getImageData(crop_x, crop_y, crop_w, crop_h);
	var mask = new Uint8Array(crop_w * crop_h);
	for (var y = 0; y < crop_h; y++) {
		for (var x = 0; x < crop_w; x++) {
			mask[y * crop_w + x] = mask_data[((y + crop_y) * width + x + crop_x) * 4 + 3] > 0 ? 1 : 0;
		}
	}

	return run_worker({
		data: image_data.data,
		mask: mask,
		width: crop_w,
		height: crop_h,
		guess: guess ? guess.canvas.getContext('2d').getImageData(crop_x, crop_y, crop_w, crop_h).data : null,
		guess_scale: guess ? guess.scale : 1,
	}, on_progress).then(function (data) {
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(source_canvas, 0, 0);
		ctx.putImageData(new ImageData(data, crop_w, crop_h), crop_x, crop_y);
		return canvas;
	});
}

/**
 * Heals painted area of image: texture from other place, colors and light of surroundings, see heal-core.js.
 *
 * @param {CanvasImageSource} source image, not changed
 * @param {HTMLCanvasElement} mask_canvas same size as image, pixels with alpha above 0 are healed
 * @param {{x: int, y: int, width: int, height: int}} bounds area that contains whole mask, inside of image
 * @param {{x: int, y: int}|null} offset texture is copied from this distance, null: found automatically
 * @param {function} [on_progress] called with value 0..1
 * @returns {Promise<HTMLCanvasElement>} new canvas, different from image only inside bounds
 */
export async function heal_canvas(source, mask_canvas, bounds, offset, on_progress) {
	var image_width = mask_canvas.width;
	var image_height = mask_canvas.height;
	var margin = offset == null ? get_margin(bounds) : 1;
	var x = Math.max(0, bounds.x - margin);
	var y = Math.max(0, bounds.y - margin);
	var width = Math.min(image_width, bounds.x + bounds.width + margin) - x;
	var height = Math.min(image_height, bounds.y + bounds.height + margin) - y;

	//pixels of area, from other position of image
	var read = function (image, left, top) {
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d', {willReadFrequently: true});
		ctx.drawImage(image, -left, -top);
		return ctx.getImageData(0, 0, width, height).data;
	};
	var mask_data = read(mask_canvas, x, y);
	var mask = new Uint8Array(width * height);
	for (var i = 0; i < mask.length; i++) {
		mask[i] = mask_data[i * 4 + 3] > 0 ? 1 : 0;
	}

	var data = await run_worker({
		heal: true,
		data: read(source, x, y),
		mask: mask,
		source: offset == null ? null : read(source, x + offset.x, y + offset.y),
		width: width,
		height: height,
	}, on_progress);

	var canvas = document.createElement('canvas');
	canvas.width = image_width;
	canvas.height = image_height;
	var ctx = canvas.getContext('2d');
	ctx.drawImage(source, 0, 0);
	ctx.putImageData(new ImageData(data, width, height), x, y, bounds.x - x, bounds.y - y, bounds.width, bounds.height);
	return canvas;
}
