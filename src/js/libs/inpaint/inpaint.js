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
 * returns bounding box of non transparent mask pixels, or null if mask is empty
 */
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
 * @returns {Promise<HTMLCanvasElement|null>} new canvas, or null if mask is empty
 */
export function inpaint_canvas(source_canvas, mask_canvas, on_progress) {
	var width = source_canvas.width;
	var height = source_canvas.height;
	var mask_data = mask_canvas.getContext('2d').getImageData(0, 0, width, height).data;
	var bounds = get_mask_bounds(mask_data, width, height);
	if (bounds == null)
		return Promise.resolve(null);

	//area around hole that is used as sample source
	var margin = Math.max(48, Math.round(Math.max(bounds.width, bounds.height) * 1.5));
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

	return new Promise(function (resolve, reject) {
		var id = ++request_id;
		requests[id] = {resolve: resolve, reject: reject, on_progress: on_progress};
		get_worker().postMessage({
			id: id,
			data: image_data.data,
			mask: mask,
			width: crop_w,
			height: crop_h,
		}, [image_data.data.buffer, mask.buffer]);
	}).then(function (data) {
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(source_canvas, 0, 0);
		ctx.putImageData(new ImageData(data, crop_w, crop_h), crop_x, crop_y);
		return canvas;
	});
}
