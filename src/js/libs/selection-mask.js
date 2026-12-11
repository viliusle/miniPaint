/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

/**
 * Selection mask: 8-bit alpha mask in document coordinates.
 *
 * Mask object (treat as immutable, functions return new objects):
 * {
 *   x, y: position of mask data in document (int),
 *   width, height: size of mask data (int, > 0),
 *   data: Uint8Array(width * height), 0 = not selected, 255 = selected, values between = partially selected.
 * }
 * Pixels outside of mask data are not selected. Empty selection is null, never a mask with only zeros
 * (functions trim their result and return null).
 *
 * No DOM is used except in to_canvas() and get_outline(), so other functions also work in workers.
 */

/** pixels with value >= threshold are inside of outline (marching ants) */
export const OUTLINE_THRESHOLD = 128;

export const MODE_REPLACE = 'replace';
export const MODE_ADD = 'add';
export const MODE_SUBTRACT = 'subtract';
export const MODE_INTERSECT = 'intersect';

var canvas_cache = new WeakMap();
var outline_cache = new WeakMap();

/**
 * creates mask object
 *
 * @param {int} x
 * @param {int} y
 * @param {int} width
 * @param {int} height
 * @param {Uint8Array} [data] filled with zeros if not given
 * @returns {object}
 */
export function create_mask(x, y, width, height, data) {
	return {
		x: x,
		y: y,
		width: width,
		height: height,
		data: data || new Uint8Array(width * height),
	};
}

/**
 * clips rectangle to document, returns null if nothing is left
 *
 * @returns {object|null} {x, y, width, height}
 */
export function clip_rect(x, y, width, height, doc_width, doc_height) {
	if (width < 0) {
		x += width;
		width = -width;
	}
	if (height < 0) {
		y += height;
		height = -height;
	}
	var left = Math.max(0, Math.round(x));
	var top = Math.max(0, Math.round(y));
	var right = Math.min(doc_width, Math.round(x + width));
	var bottom = Math.min(doc_height, Math.round(y + height));
	if (right <= left || bottom <= top) {
		return null;
	}
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * creates rectangular mask, clipped to document. Negative width/height are allowed.
 *
 * @returns {object|null}
 */
export function from_rect(x, y, width, height, doc_width, doc_height) {
	var rect = clip_rect(x, y, width, height, doc_width, doc_height);
	if (rect == null) {
		return null;
	}
	var mask = create_mask(rect.x, rect.y, rect.width, rect.height);
	mask.data.fill(255);
	return mask;
}

/**
 * creates mask from alpha channel of canvas (e.g. a filled path), clipped to document
 *
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas
 * @param {int} x position of canvas in document
 * @param {int} y
 * @returns {object|null}
 */
export function from_canvas(canvas, x, y, doc_width, doc_height) {
	var rect = clip_rect(x, y, canvas.width, canvas.height, doc_width, doc_height);
	if (rect == null) {
		return null;
	}
	var pixels = canvas.getContext('2d').getImageData(rect.x - x, rect.y - y, rect.width, rect.height).data;
	var mask = create_mask(rect.x, rect.y, rect.width, rect.height);
	var data = mask.data;
	for (var i = 0, n = data.length; i < n; i++) {
		data[i] = pixels[i * 4 + 3];
	}
	return trim(mask);
}

/**
 * returns mask value (0-255) at document pixel
 */
export function get_value(mask, x, y) {
	if (mask == null) {
		return 0;
	}
	x = Math.floor(x) - mask.x;
	y = Math.floor(y) - mask.y;
	if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) {
		return 0;
	}
	return mask.data[y * mask.width + x];
}

/**
 * shrinks mask to bounds of non zero values
 *
 * @returns {object|null} same object if nothing to trim, null if mask is empty
 */
export function trim(mask) {
	if (mask == null) {
		return null;
	}
	var width = mask.width;
	var height = mask.height;
	var data = mask.data;
	var left = width, right = -1, top = -1, bottom = -1;

	for (var y = 0; y < height; y++) {
		var offset = y * width;
		var first = -1;
		for (var x = 0; x < width; x++) {
			if (data[offset + x] !== 0) {
				first = x;
				break;
			}
		}
		if (first == -1) {
			continue;
		}
		if (top == -1) {
			top = y;
		}
		bottom = y;
		if (first < left) {
			left = first;
		}
		for (var x = width - 1; x > right; x--) {
			if (data[offset + x] !== 0) {
				right = x;
				break;
			}
		}
	}

	if (top == -1) {
		return null;
	}
	if (left == 0 && top == 0 && right == width - 1 && bottom == height - 1) {
		return mask;
	}
	return crop(mask, mask.x + left, mask.y + top, right - left + 1, bottom - top + 1);
}

/**
 * copies mask values into new rectangle (document coordinates), area outside of mask becomes 0
 *
 * @returns {object}
 */
export function crop(mask, x, y, width, height) {
	var result = create_mask(x, y, width, height);
	if (mask == null) {
		return result;
	}
	var left = Math.max(x, mask.x);
	var top = Math.max(y, mask.y);
	var right = Math.min(x + width, mask.x + mask.width);
	var bottom = Math.min(y + height, mask.y + mask.height);
	if (right <= left || bottom <= top) {
		return result;
	}
	for (var row = top; row < bottom; row++) {
		var source = (row - mask.y) * mask.width + (left - mask.x);
		var target = (row - y) * width + (left - x);
		result.data.set(mask.data.subarray(source, source + right - left), target);
	}
	return result;
}

/**
 * combines selection with new shape
 *
 * @param {object|null} base current selection
 * @param {object|null} shape new shape
 * @param {string} mode replace, add, subtract or intersect
 * @returns {object|null}
 */
export function combine(base, shape, mode) {
	if (mode == MODE_REPLACE || mode == null) {
		return trim(shape);
	}
	if (mode == MODE_ADD) {
		if (base == null) return trim(shape);
		if (shape == null) return base;
		var x = Math.min(base.x, shape.x);
		var y = Math.min(base.y, shape.y);
		var width = Math.max(base.x + base.width, shape.x + shape.width) - x;
		var height = Math.max(base.y + base.height, shape.y + shape.height) - y;
		var result = crop(base, x, y, width, height);
		merge(result, shape, (a, b) => (a > b ? a : b));
		return trim(result);
	}
	if (mode == MODE_SUBTRACT) {
		if (base == null) return null;
		if (shape == null) return base;
		var result = crop(base, base.x, base.y, base.width, base.height);
		merge(result, shape, (a, b) => Math.round(a * (255 - b) / 255));
		return trim(result);
	}
	if (mode == MODE_INTERSECT) {
		if (base == null || shape == null) return null;
		var x = Math.max(base.x, shape.x);
		var y = Math.max(base.y, shape.y);
		var width = Math.min(base.x + base.width, shape.x + shape.width) - x;
		var height = Math.min(base.y + base.height, shape.y + shape.height) - y;
		if (width <= 0 || height <= 0) return null;
		var result = crop(base, x, y, width, height);
		merge(result, shape, (a, b) => (a < b ? a : b));
		return trim(result);
	}
	throw new Error('Unknown selection mode: ' + mode);
}

/**
 * changes target values in area of source: target = fn(target, source)
 */
function merge(target, source, fn) {
	var left = Math.max(target.x, source.x);
	var top = Math.max(target.y, source.y);
	var right = Math.min(target.x + target.width, source.x + source.width);
	var bottom = Math.min(target.y + target.height, source.y + source.height);
	for (var row = top; row < bottom; row++) {
		var t = (row - target.y) * target.width + (left - target.x);
		var s = (row - source.y) * source.width + (left - source.x);
		for (var col = left; col < right; col++, t++, s++) {
			target.data[t] = fn(target.data[t], source.data[s]);
		}
	}
}

/**
 * inverts selection inside document
 *
 * @returns {object|null}
 */
export function invert(mask, doc_width, doc_height) {
	var result = crop(mask, 0, 0, doc_width, doc_height);
	var data = result.data;
	for (var i = 0, n = data.length; i < n; i++) {
		data[i] = 255 - data[i];
	}
	return trim(result);
}

/**
 * true if mask selects whole rectangle area fully (255)
 */
export function is_rect(mask) {
	if (mask == null) {
		return false;
	}
	var data = mask.data;
	for (var i = 0, n = data.length; i < n; i++) {
		if (data[i] !== 255) return false;
	}
	return true;
}

/**
 * returns canvas of mask size: black pixels with alpha = mask value. Use it for compositing,
 * e.g. destination-in / destination-out, drawn at mask.x, mask.y. Cached per mask object, do not change it.
 *
 * @returns {HTMLCanvasElement}
 */
export function to_canvas(mask) {
	var canvas = canvas_cache.get(mask);
	if (canvas) {
		return canvas;
	}
	canvas = document.createElement('canvas');
	canvas.width = mask.width;
	canvas.height = mask.height;
	var ctx = canvas.getContext('2d');
	var image_data = ctx.createImageData(mask.width, mask.height);
	var pixels = new Uint32Array(image_data.data.buffer);
	var data = mask.data;
	//little endian: alpha is highest byte
	for (var i = 0, n = data.length; i < n; i++) {
		pixels[i] = data[i] << 24;
	}
	ctx.putImageData(image_data, 0, 0);
	canvas_cache.set(mask, canvas);
	return canvas;
}

/**
 * returns outline of selected area (values >= OUTLINE_THRESHOLD) as pixel edge segments,
 * in document coordinates. Neighbor edges on same line are merged. Cached per mask object.
 *
 * @returns {{path: Path2D, segments: int}}
 */
export function get_outline(mask) {
	var outline = outline_cache.get(mask);
	if (outline) {
		return outline;
	}
	var segments = get_outline_segments(mask);
	var path = new Path2D();
	for (var i = 0; i < segments.length; i += 4) {
		path.moveTo(segments[i], segments[i + 1]);
		path.lineTo(segments[i + 2], segments[i + 3]);
	}
	outline = { path: path, segments: segments.length / 4 };
	outline_cache.set(mask, outline);
	return outline;
}

/**
 * returns outline segments as flat array [x1, y1, x2, y2, ...] (document coordinates).
 * Horizontal and vertical edges between selected and not selected pixels, merged into longest lines.
 *
 * @returns {number[]}
 */
export function get_outline_segments(mask) {
	var result = [];
	if (mask == null) {
		return result;
	}
	var width = mask.width;
	var height = mask.height;
	var data = mask.data;
	var ox = mask.x;
	var oy = mask.y;
	var previous = new Uint8Array(width); //row above, outside = 0
	var current = new Uint8Array(width);
	var vertical_start = new Int32Array(width + 1).fill(-1);

	for (var y = 0; y <= height; y++) {
		//current row
		if (y < height) {
			var offset = y * width;
			for (var x = 0; x < width; x++) {
				current[x] = data[offset + x] >= OUTLINE_THRESHOLD ? 1 : 0;
			}
		}
		else {
			current.fill(0);
		}

		//horizontal edges on boundary between previous and current row
		var start = -1;
		for (var x = 0; x <= width; x++) {
			var edge = x < width && previous[x] !== current[x];
			if (edge && start == -1) {
				start = x;
			}
			else if (!edge && start != -1) {
				result.push(ox + start, oy + y, ox + x, oy + y);
				start = -1;
			}
		}

		//vertical edges in current row, on boundary left of pixel x
		if (y < height) {
			var left = 0;
			for (var x = 0; x <= width; x++) {
				var value = x < width ? current[x] : 0;
				var edge = left !== value;
				if (edge && vertical_start[x] == -1) {
					vertical_start[x] = y;
				}
				else if (!edge && vertical_start[x] != -1) {
					result.push(ox + x, oy + vertical_start[x], ox + x, oy + y);
					vertical_start[x] = -1;
				}
				left = value;
			}
		}
		else {
			for (var x = 0; x <= width; x++) {
				if (vertical_start[x] != -1) {
					result.push(ox + x, oy + vertical_start[x], ox + x, oy + y);
				}
			}
		}

		var swap = previous;
		previous = current;
		current = swap;
	}
	return result;
}
