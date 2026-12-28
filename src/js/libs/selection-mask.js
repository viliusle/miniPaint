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

/**
 * creates mask from pixels that have similar color: maximum difference of R, G, B and A channels <= tolerance.
 *
 * @param {Uint8ClampedArray|Uint8Array} pixels RGBA pixels of document (doc_width x doc_height)
 * @param {int} doc_width
 * @param {int} doc_height
 * @param {number[]} color [r, g, b, a] to compare with
 * @param {int} tolerance 0-255
 * @param {object|null} [seed] {x, y}: only area connected (4 neighbors) to this pixel. Null: all similar pixels.
 * @param {int} [fuzziness] 0-255, pixels up to this much above tolerance are selected partially: the more different
 *     color, the less. Ignored when seed is used.
 * @returns {object|null}
 */
export function from_color(pixels, doc_width, doc_height, color, tolerance, seed, fuzziness = 0) {
	var count = doc_width * doc_height;
	var r = color[0], g = color[1], b = color[2], a = color[3];
	var t = Math.max(0, tolerance);
	var matches = (i) => {
		var k = i * 4;
		return Math.abs(pixels[k] - r) <= t && Math.abs(pixels[k + 1] - g) <= t
			&& Math.abs(pixels[k + 2] - b) <= t && Math.abs(pixels[k + 3] - a) <= t;
	};
	var mask = create_mask(0, 0, doc_width, doc_height);
	var data = mask.data;

	if (seed == null && fuzziness > 0) {
		var end = t + fuzziness + 1; //first difference that is not selected
		for (var i = 0; i < count; i++) {
			var k = i * 4;
			var difference = Math.max(Math.abs(pixels[k] - r), Math.abs(pixels[k + 1] - g),
				Math.abs(pixels[k + 2] - b), Math.abs(pixels[k + 3] - a));
			if (difference <= t) {
				data[i] = 255;
			}
			else if (difference < end) {
				data[i] = Math.round(255 * (end - difference) / (end - t));
			}
		}
		return trim(mask);
	}
	if (seed == null) {
		for (var i = 0; i < count; i++) {
			if (matches(i)) data[i] = 255;
		}
		return trim(mask);
	}

	var sx = Math.floor(seed.x);
	var sy = Math.floor(seed.y);
	if (sx < 0 || sy < 0 || sx >= doc_width || sy >= doc_height || !matches(sy * doc_width + sx)) {
		return null;
	}
	//scanline flood fill: data is 255 for filled pixels
	var stack = [sx, sy];
	while (stack.length > 0) {
		var y = stack.pop();
		var x = stack.pop();
		var row = y * doc_width;
		if (data[row + x] !== 0) continue;
		var left = x;
		while (left > 0 && data[row + left - 1] === 0 && matches(row + left - 1)) left--;
		var right = x;
		while (right < doc_width - 1 && data[row + right + 1] === 0 && matches(row + right + 1)) right++;
		data.fill(255, row + left, row + right + 1);
		for (var ny = y - 1; ny <= y + 1; ny += 2) {
			if (ny < 0 || ny >= doc_height) continue;
			var nrow = ny * doc_width;
			var inside = false;
			for (var nx = left; nx <= right; nx++) {
				var ok = data[nrow + nx] === 0 && matches(nrow + nx);
				if (ok && !inside) {
					stack.push(nx, ny);
				}
				inside = ok;
			}
		}
	}
	return trim(mask);
}

/**
 * area of mask grown by padding on each side, clipped to document
 *
 * @returns {object|null} {x, y, width, height}
 */
function padded_rect(mask, padding, doc_width, doc_height) {
	return clip_rect(mask.x - padding, mask.y - padding, mask.width + padding * 2, mask.height + padding * 2,
		doc_width, doc_height);
}

/**
 * box blur of values in place, horizontal and vertical, repeated
 *
 * @param {Uint8Array} data
 * @param {int} width
 * @param {int} height
 * @param {int} radius box is radius * 2 + 1 pixels
 * @param {int} passes 3 passes are close to gaussian blur
 */
function box_blur(data, width, height, radius, passes) {
	var size = radius * 2 + 1;
	var length = Math.max(width, height);
	var line = new Uint8Array(length);
	var run = (offset, step, n) => {
		for (var i = 0; i < n; i++) line[i] = data[offset + i * step];
		//values outside are 0
		var sum = 0;
		for (var i = 0; i < radius && i < n; i++) sum += line[i];
		for (var i = 0; i < n; i++) {
			if (i + radius < n) sum += line[i + radius];
			if (i - radius - 1 >= 0) sum -= line[i - radius - 1];
			data[offset + i * step] = Math.round(sum / size);
		}
	};
	for (var pass = 0; pass < passes; pass++) {
		for (var y = 0; y < height; y++) run(y * width, 1, width);
		for (var x = 0; x < width; x++) run(x, width, height);
	}
}

/**
 * softens edges of selection (gaussian like blur). Transition is about radius pixels to each side of edge.
 *
 * @param {object|null} mask
 * @param {number} radius
 * @returns {object|null}
 */
export function feather(mask, radius, doc_width, doc_height) {
	radius = Math.max(0, Math.round(radius));
	if (mask == null || radius == 0) {
		return mask;
	}
	//3 box blurs with box radius k: sigma^2 = k * (k + 1), sigma = radius / 2
	var k = Math.max(1, Math.round((Math.sqrt(1 + radius * radius) - 1) / 2));
	return blur(mask, k, 3, doc_width, doc_height);
}

/**
 * box blur of mask, area grows by radius * passes, clipped to document
 *
 * @returns {object|null}
 */
export function blur(mask, radius, passes, doc_width, doc_height) {
	if (mask == null || radius < 1) {
		return mask;
	}
	var rect = padded_rect(mask, radius * passes, doc_width, doc_height);
	if (rect == null) {
		return null;
	}
	var result = crop(mask, rect.x, rect.y, rect.width, rect.height);
	box_blur(result.data, result.width, result.height, radius, passes);
	return trim(result);
}

/**
 * squared euclidean distance transform, in place (Felzenszwalb & Huttenlocher).
 * Input: 0 for source pixels, Infinity for others. Output: squared distance to nearest source pixel.
 *
 * @param {Float64Array} grid
 * @param {int} width
 * @param {int} height
 */
function distance_transform(grid, width, height) {
	var length = Math.max(width, height);
	var f = new Float64Array(length);
	var d = new Float64Array(length);
	var v = new Int32Array(length);
	var z = new Float64Array(length + 1);
	var transform_1d = (n) => {
		var k = 0;
		v[0] = 0;
		z[0] = -Infinity;
		z[1] = Infinity;
		for (var q = 1; q < n; q++) {
			if (f[q] === Infinity) continue;
			if (f[v[k]] === Infinity) {
				v[k] = q;
				continue;
			}
			var s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
			while (s <= z[k]) {
				k--;
				s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
			}
			k++;
			v[k] = q;
			z[k] = s;
			z[k + 1] = Infinity;
		}
		if (f[v[0]] === Infinity) {
			//no source pixels in this line
			for (var q = 0; q < n; q++) d[q] = Infinity;
			return;
		}
		k = 0;
		for (var q = 0; q < n; q++) {
			while (z[k + 1] < q) k++;
			var dq = q - v[k];
			d[q] = dq * dq + f[v[k]];
		}
	};
	for (var x = 0; x < width; x++) {
		for (var y = 0; y < height; y++) f[y] = grid[y * width + x];
		transform_1d(height);
		for (var y = 0; y < height; y++) grid[y * width + x] = d[y];
	}
	for (var y = 0; y < height; y++) {
		var offset = y * width;
		for (var x = 0; x < width; x++) f[x] = grid[offset + x];
		transform_1d(width);
		for (var x = 0; x < width; x++) grid[offset + x] = d[x];
	}
}

/**
 * grows selection by radius pixels (round corners, anti-aliased edge), clipped to document.
 * Distance is measured from pixels with value >= OUTLINE_THRESHOLD.
 *
 * @returns {object|null}
 */
export function expand(mask, radius, doc_width, doc_height) {
	if (mask == null || !(radius > 0)) {
		return mask;
	}
	var rect = padded_rect(mask, Math.ceil(radius) + 1, doc_width, doc_height);
	if (rect == null) {
		return null;
	}
	var result = crop(mask, rect.x, rect.y, rect.width, rect.height);
	var data = result.data;
	var grid = new Float64Array(data.length);
	for (var i = 0; i < data.length; i++) {
		grid[i] = data[i] >= OUTLINE_THRESHOLD ? 0 : Infinity;
	}
	distance_transform(grid, result.width, result.height);
	for (var i = 0; i < data.length; i++) {
		//full inside radius, linear edge 1 px wide
		var value = Math.round((radius + 1 - Math.sqrt(grid[i])) * 255);
		if (value > data[i]) {
			data[i] = value > 255 ? 255 : value;
		}
	}
	return trim(result);
}

/**
 * shrinks selection by radius pixels (anti-aliased edge). Area outside of document counts as not selected.
 *
 * @returns {object|null}
 */
export function contract(mask, radius, doc_width, doc_height) {
	if (mask == null || !(radius > 0)) {
		return mask;
	}
	//1 px border of not selected pixels around mask
	var result = crop(mask, mask.x - 1, mask.y - 1, mask.width + 2, mask.height + 2);
	var width = result.width;
	var height = result.height;
	var data = result.data;
	var grid = new Float64Array(data.length);
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			var i = y * width + x;
			var doc_x = result.x + x;
			var doc_y = result.y + y;
			var outside_document = doc_x < 0 || doc_y < 0 || doc_x >= doc_width || doc_y >= doc_height;
			grid[i] = (data[i] < OUTLINE_THRESHOLD || outside_document) ? 0 : Infinity;
			if (outside_document) data[i] = 0;
		}
	}
	distance_transform(grid, width, height);
	for (var i = 0; i < data.length; i++) {
		if (data[i] === 0) continue;
		var value = Math.round((Math.sqrt(grid[i]) - radius) * 255);
		if (value < data[i]) {
			data[i] = value < 0 ? 0 : value;
		}
	}
	return trim(result);
}

/**
 * creates mask from filled path
 *
 * @param {Path2D} path in document coordinates
 * @param {object} bounds {x, y, width, height} area containing path, document coordinates
 * @param {boolean} [anti_aliasing] default true
 * @returns {object|null}
 */
export function from_path(path, bounds, doc_width, doc_height, anti_aliasing) {
	var rect = clip_rect(Math.floor(bounds.x) - 1, Math.floor(bounds.y) - 1,
		Math.ceil(bounds.width) + 3, Math.ceil(bounds.height) + 3, doc_width, doc_height);
	if (rect == null) {
		return null;
	}
	var canvas = document.createElement('canvas');
	canvas.width = rect.width;
	canvas.height = rect.height;
	var ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.translate(-rect.x, -rect.y);
	ctx.fillStyle = '#000000';
	ctx.fill(path, 'nonzero');
	var mask = from_canvas(canvas, rect.x, rect.y, doc_width, doc_height);
	if (mask != null && anti_aliasing === false) {
		var data = mask.data;
		for (var i = 0; i < data.length; i++) {
			data[i] = data[i] >= OUTLINE_THRESHOLD ? 255 : 0;
		}
		mask = trim(mask);
	}
	return mask;
}

/**
 * anti-aliasing of hard edged mask (e.g. from_color): softens edge outwards with 3x3 blur, values of mask are
 * kept (max of mask and blurred mask), so edge of area at document border stays fully selected.
 *
 * @returns {object|null}
 */
export function soften(mask, doc_width, doc_height) {
	if (mask == null) {
		return null;
	}
	var result = blur(mask, 1, 1, doc_width, doc_height);
	merge(result, mask, (a, b) => (a > b ? a : b));
	return result;
}

/**
 * Transforms selection with affine matrix (document -> document), clipped to document, e.g. so selection follows
 * content that is moved, scaled, rotated or flipped. Values are sampled bilinearly (several samples per pixel when
 * area gets smaller), so moves by whole pixels, flips and right angle rotations around pixel corners or centers
 * keep exact values.
 *
 * @param {object|null} mask
 * @param {DOMMatrix|object} matrix {a, b, c, d, e, f}
 * @returns {object|null} same object if nothing changes
 */
export function transform(mask, matrix, doc_width, doc_height) {
	if (mask == null) {
		return null;
	}
	//results of matrix multiplications, e.g. 0.9999999999 instead of 1
	var snap = (v) => (Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : v);
	var a = snap(matrix.a), b = snap(matrix.b), c = snap(matrix.c), d = snap(matrix.d);
	var e = snap(matrix.e), f = snap(matrix.f);

	if (a == 1 && b == 0 && c == 0 && d == 1 && Number.isInteger(e) && Number.isInteger(f)) {
		//move by whole pixels
		var moved = create_mask(mask.x + e, mask.y + f, mask.width, mask.height, mask.data);
		var rect = clip_rect(moved.x, moved.y, moved.width, moved.height, doc_width, doc_height);
		if (rect == null) {
			return null;
		}
		if (e == 0 && f == 0 && rect.width == mask.width && rect.height == mask.height) {
			return mask;
		}
		return trim(crop(moved, rect.x, rect.y, rect.width, rect.height));
	}

	var det = a * d - b * c;
	if (!(Math.abs(det) > 1e-12)) {
		return null;
	}
	var xs = [], ys = [];
	for (var [px, py] of [[0, 0], [mask.width, 0], [0, mask.height], [mask.width, mask.height]]) {
		px += mask.x;
		py += mask.y;
		xs.push(snap(a * px + c * py + e));
		ys.push(snap(b * px + d * py + f));
	}
	var left = Math.floor(Math.min(...xs));
	var top = Math.floor(Math.min(...ys));
	var rect = clip_rect(left, top, Math.ceil(Math.max(...xs)) - left, Math.ceil(Math.max(...ys)) - top,
		doc_width, doc_height);
	if (rect == null) {
		return null;
	}

	//inverse: target document point -> source document point
	var ia = d / det, ib = -b / det, ic = -c / det, id = a / det;
	var ie = (c * f - d * e) / det, iff = (b * e - a * f) / det;
	//samples per axis: about 1 per source pixel
	var n = Math.min(4, Math.max(1, Math.ceil(Math.max(Math.hypot(ia, ib), Math.hypot(ic, id)) - 1e-9)));
	var offsets = [];
	for (var i = 0; i < n; i++) offsets.push((i + 0.5) / n);

	var width = mask.width;
	var height = mask.height;
	var data = mask.data;
	var value = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[y * width + x]);
	var result = create_mask(rect.x, rect.y, rect.width, rect.height);
	var target = result.data;
	var k = 0;
	for (var ty = rect.y; ty < rect.y + rect.height; ty++) {
		for (var tx = rect.x; tx < rect.x + rect.width; tx++, k++) {
			var sum = 0;
			for (var v of offsets) {
				for (var u of offsets) {
					var x = tx + u, y = ty + v;
					//source position relative to centers of mask pixels
					var sx = snap(ia * x + ic * y + ie - mask.x - 0.5);
					var sy = snap(ib * x + id * y + iff - mask.y - 0.5);
					var x0 = Math.floor(sx), y0 = Math.floor(sy);
					if (x0 < -1 || y0 < -1 || x0 >= width || y0 >= height) {
						continue;
					}
					var fx = sx - x0, fy = sy - y0;
					var top_value = value(x0, y0) * (1 - fx) + (fx > 0 ? value(x0 + 1, y0) * fx : 0);
					var bottom_value = fy > 0 ? value(x0, y0 + 1) * (1 - fx) + (fx > 0 ? value(x0 + 1, y0 + 1) * fx : 0) : 0;
					sum += top_value * (1 - fy) + bottom_value * fy;
				}
			}
			target[k] = Math.round(sum / (n * n));
		}
	}
	return trim(result);
}

/**
 * Selects band of given width along edge of selection, half of it inside and half outside, with soft edges.
 * Edge of document is edge of selection too.
 *
 * @returns {object|null}
 */
export function border(mask, width, doc_width, doc_height) {
	if (mask == null || !(width > 0)) {
		return mask;
	}
	var outer = expand(mask, width / 2, doc_width, doc_height);
	var inner = contract(mask, width / 2, doc_width, doc_height);
	return combine(outer, inner, MODE_SUBTRACT);
}

/**
 * Smooths selection: pixel is selected if most pixels of square around it ((radius * 2 + 1)^2) are selected.
 * Removes small spots and holes, rounds corners and jagged edges, keeps straight edges. Edge is anti-aliased
 * (1 px). Area outside of document counts as nearest document pixel, so edges on document border do not change.
 *
 * @returns {object|null}
 */
export function smooth(mask, radius, doc_width, doc_height) {
	radius = Math.round(radius);
	if (mask == null || !(radius > 0)) {
		return mask;
	}
	var rect = padded_rect(mask, radius, doc_width, doc_height);
	if (rect == null) {
		return null;
	}
	var size = radius * 2 + 1;
	var width = rect.width;
	var rows = rect.height + radius * 2;
	//value of document pixel, outside of document: nearest pixel
	var value = (x, y) => {
		x = Math.min(doc_width - 1, Math.max(0, x)) - mask.x;
		y = Math.min(doc_height - 1, Math.max(0, y)) - mask.y;
		return x < 0 || y < 0 || x >= mask.width || y >= mask.height ? 0 : mask.data[y * mask.width + x];
	};
	//horizontal sums of rows rect.y - radius ... rect.y + rect.height + radius
	var sums = new Uint32Array(width * rows);
	for (var row = 0; row < rows; row++) {
		var y = rect.y - radius + row;
		var sum = 0;
		for (var x = rect.x - radius; x < rect.x + radius; x++) sum += value(x, y);
		var offset = row * width;
		for (var i = 0; i < width; i++) {
			var x = rect.x + i;
			sum += value(x + radius, y);
			sums[offset + i] = sum;
			sum -= value(x - radius, y);
		}
	}
	var result = create_mask(rect.x, rect.y, rect.width, rect.height);
	var data = result.data;
	var area = size * size;
	for (var i = 0; i < width; i++) {
		var sum = 0;
		for (var row = 0; row < size - 1; row++) sum += sums[row * width + i];
		for (var y = 0; y < rect.height; y++) {
			sum += sums[(y + size - 1) * width + i];
			//average changes by 255 / size per pixel across straight edge: 1 px wide transition
			var result_value = Math.round((sum / area - 127.5) * size + 127.5);
			data[y * width + i] = result_value < 0 ? 0 : (result_value > 255 ? 255 : result_value);
			sum -= sums[y * width + i];
		}
	}
	return trim(result);
}
