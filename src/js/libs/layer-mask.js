/*
 * Layer masks: helpers without app state.
 *
 * Mask of image layer (layer.mask) is a canvas of layer pixels size (layer.width_original x layer.height_original),
 * in layer pixel space. Its alpha channel is the mask: 255 = layer pixel visible, 0 = hidden. Color channels are
 * always 0. Like layer.link, mask canvas is never changed after it is assigned, so references can be kept.
 *
 * When user edits the mask, tools and effects work on "gray view" of it: opaque canvas, gray value = mask value
 * (white = visible). Gray result is converted back to alpha with gray_to_mask(): value = luminance * alpha, so
 * erased (transparent) pixels become hidden.
 */

import { create_canvas, get_source_size } from './layer-image.js';

var gray_cache = new WeakMap();

/**
 * creates mask canvas with all pixels of same value
 *
 * @param {int} width
 * @param {int} height
 * @param {int} value 0-255
 * @returns {HTMLCanvasElement}
 */
export function create_mask(width, height, value) {
	var canvas = create_canvas(width, height);
	if (value > 0) {
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = 'rgba(0, 0, 0, ' + (value / 255) + ')';
		if (value == 255) {
			ctx.fillStyle = '#000000';
		}
		ctx.fillRect(0, 0, width, height);
	}
	//gray view is known, no need to read mask later
	var gray = create_canvas(width, height);
	var gray_ctx = gray.getContext('2d', { willReadFrequently: true });
	gray_ctx.fillStyle = 'rgb(' + value + ', ' + value + ', ' + value + ')';
	gray_ctx.fillRect(0, 0, width, height);
	gray_cache.set(canvas, gray);
	return canvas;
}

/**
 * creates mask from alpha of source (e.g. selection mask in layer space), optionally inverted
 *
 * @param {CanvasImageSource} source
 * @param {int} width
 * @param {int} height
 * @param {boolean} [invert]
 * @returns {HTMLCanvasElement}
 */
export function mask_from_alpha(source, width, height, invert) {
	var canvas = create_canvas(width, height);
	var ctx = canvas.getContext('2d');
	if (invert) {
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, width, height);
		ctx.globalCompositeOperation = 'destination-out';
	}
	if (source != null) {
		ctx.drawImage(source, 0, 0);
	}
	if (!invert) {
		//color channels must be 0
		ctx.globalCompositeOperation = 'source-in';
		ctx.fillStyle = '#000000';
		ctx.fillRect(0, 0, width, height);
	}
	return canvas;
}

/**
 * returns inverted mask: value = 255 - value
 *
 * @param {HTMLCanvasElement} mask
 * @returns {HTMLCanvasElement}
 */
export function invert_mask(mask) {
	var size = get_source_size(mask);
	var canvas = create_canvas(size.width, size.height);
	var ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(mask, 0, 0);
	var image_data = ctx.getImageData(0, 0, size.width, size.height);
	var data = image_data.data;
	for (var i = 0; i < data.length; i += 4) {
		data[i] = 0;
		data[i + 1] = 0;
		data[i + 2] = 0;
		data[i + 3] = 255 - data[i + 3];
	}
	ctx.putImageData(image_data, 0, 0);
	return to_gpu_canvas(canvas);
}

/**
 * returns gray view of mask: opaque canvas, gray = mask value. Cached per mask (masks are immutable).
 *
 * @param {HTMLCanvasElement} mask
 * @returns {HTMLCanvasElement} must not be changed
 */
export function mask_to_gray(mask) {
	var cached = gray_cache.get(mask);
	if (cached) {
		return cached;
	}
	var size = get_source_size(mask);
	var canvas = create_canvas(size.width, size.height);
	var ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(mask, 0, 0);
	var image_data = ctx.getImageData(0, 0, size.width, size.height);
	var data = image_data.data;
	for (var i = 0; i < data.length; i += 4) {
		var value = data[i + 3];
		data[i] = value;
		data[i + 1] = value;
		data[i + 2] = value;
		data[i + 3] = 255;
	}
	ctx.putImageData(image_data, 0, 0);
	gray_cache.set(mask, canvas);
	return canvas;
}

/**
 * converts pixels of gray view to mask values in place: alpha = luminance * alpha, color = 0
 *
 * @param {Uint8ClampedArray} data RGBA
 */
export function gray_data_to_mask(data) {
	for (var i = 0; i < data.length; i += 4) {
		var luminance = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114 + 500) / 1000 | 0;
		data[i + 3] = (luminance * data[i + 3] + 127) / 255 | 0;
		data[i] = 0;
		data[i + 1] = 0;
		data[i + 2] = 0;
	}
}

/**
 * converts gray view (or any image) to mask. Only rect area is converted, rest is copied from base mask.
 *
 * @param {CanvasImageSource} source gray image, mask size
 * @param {HTMLCanvasElement} [base] old mask, used outside of rect
 * @param {object} [rect] {x, y, width, height} area to convert, default whole
 * @returns {HTMLCanvasElement} new mask canvas
 */
export function gray_to_mask(source, base, rect) {
	var size = get_source_size(source);
	var canvas = create_canvas(size.width, size.height);
	if (rect == null || base == null) {
		rect = { x: 0, y: 0, width: size.width, height: size.height };
	}
	if (rect.width <= 0 || rect.height <= 0) {
		canvas.getContext('2d').drawImage(base, 0, 0);
		return canvas;
	}
	var temp = create_canvas(rect.width, rect.height);
	var temp_ctx = temp.getContext('2d', { willReadFrequently: true });
	temp_ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
	var image_data = temp_ctx.getImageData(0, 0, rect.width, rect.height);
	gray_data_to_mask(image_data.data);
	temp_ctx.putImageData(image_data, 0, 0);

	var ctx = canvas.getContext('2d');
	if (base != null && (rect.width != size.width || rect.height != size.height)) {
		ctx.drawImage(base, 0, 0);
		ctx.clearRect(rect.x, rect.y, rect.width, rect.height);
	}
	ctx.drawImage(temp, rect.x, rect.y);

	//gray view of new mask: cached gray view of base with changed area updated, so next edit does not need
	//to read whole mask again
	var base_gray = base != null ? gray_cache.get(base) : null;
	if (base_gray != null && base_gray.width == size.width && base_gray.height == size.height) {
		var gray = create_canvas(size.width, size.height);
		var gray_ctx = gray.getContext('2d', { willReadFrequently: true });
		gray_ctx.drawImage(base_gray, 0, 0);
		var data = image_data.data;
		for (var i = 0; i < data.length; i += 4) {
			var value = data[i + 3];
			data[i] = value;
			data[i + 1] = value;
			data[i + 2] = value;
			data[i + 3] = 255;
		}
		gray_ctx.putImageData(image_data, rect.x, rect.y);
		gray_cache.set(canvas, gray);
	}
	return canvas;
}

/**
 * returns pixels multiplied by mask: new canvas
 *
 * @param {CanvasImageSource} source layer pixels
 * @param {HTMLCanvasElement} mask same size
 * @param {HTMLCanvasElement} [target] canvas to reuse
 * @returns {HTMLCanvasElement}
 */
export function apply_mask(source, mask, target) {
	var size = get_source_size(source);
	var canvas = target;
	if (canvas == null || canvas.width != size.width || canvas.height != size.height) {
		canvas = create_canvas(size.width, size.height);
	}
	var ctx = canvas.getContext('2d');
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalCompositeOperation = 'copy';
	ctx.drawImage(source, 0, 0);
	ctx.globalCompositeOperation = 'destination-in';
	ctx.drawImage(mask, 0, 0, size.width, size.height);
	ctx.globalCompositeOperation = 'source-over';
	return canvas;
}

/**
 * draws mask transformed into new mask of given size, e.g. when layer pixels are flipped, cropped or resized
 *
 * @param {HTMLCanvasElement} mask
 * @param {int} width new size
 * @param {int} height
 * @param {function} draw function(ctx, mask) that draws mask same way as layer pixels are drawn
 * @returns {HTMLCanvasElement}
 */
export function transform_mask(mask, width, height, draw) {
	var canvas = create_canvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
	var ctx = canvas.getContext('2d');
	draw(ctx, mask);
	return canvas;
}

/**
 * copies CPU backed canvas into normal canvas (faster to draw on GPU)
 */
function to_gpu_canvas(source) {
	var canvas = create_canvas(source.width, source.height);
	canvas.getContext('2d').drawImage(source, 0, 0);
	return canvas;
}
