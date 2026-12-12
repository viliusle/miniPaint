/**
 * Healing: painted area gets texture from other place, but keeps colors and light of its surroundings.
 *
 * Texture is found automatically (inpaint-core.js), or copied from given source image. Then difference between image
 * and texture at the border of area is spread smoothly over whole area and added to texture (Poisson image editing,
 * Perez et al. 2003, as membrane interpolation), so there is no visible edge.
 *
 * No DOM access, so it can run inside a Web Worker.
 */

import { inpaint } from './inpaint-core.js';

const ITERATIONS = 24; //per level, first guess is taken from smaller level

/**
 * @param {Uint8ClampedArray} rgba image data, width * height * 4
 * @param {Uint8Array} mask width * height, non zero = pixel must be healed
 * @param {int} width
 * @param {int} height
 * @param {Uint8ClampedArray} [source] texture, same size as image. Default: found automatically
 * @param {function} [on_progress] called with value 0..1
 * @returns {Uint8ClampedArray} new image data, pixels outside of mask are unchanged
 */
export function heal(rgba, mask, width, height, source, on_progress) {
	var texture = source || inpaint(rgba, mask, width, height, on_progress);
	var count = width * height;

	//known differences: pixels around the mask
	var values = new Float32Array(count * 3);
	var weights = new Float32Array(count);
	for (var y = 0, i = 0; y < height; y++) {
		for (var x = 0; x < width; x++, i++) {
			if (mask[i] || rgba[i * 4 + 3] == 0 || texture[i * 4 + 3] == 0) {
				continue;
			}
			if ((x > 0 && mask[i - 1]) || (x < width - 1 && mask[i + 1])
				|| (y > 0 && mask[i - width]) || (y < height - 1 && mask[i + width])) {
				weights[i] = 1;
				for (var c = 0; c < 3; c++) {
					values[i * 3 + c] = rgba[i * 4 + c] - texture[i * 4 + c];
				}
			}
		}
	}
	var hole = new Uint8Array(count);
	for (var i = 0; i < count; i++) {
		hole[i] = mask[i] ? 1 : 0;
	}
	var difference = interpolate(values, weights, hole, width, height);

	var result = new Uint8ClampedArray(rgba);
	for (var i = 0; i < count; i++) {
		if (!mask[i]) {
			continue;
		}
		var k = i * 4;
		//copied texture does not change transparency
		var strength = source ? texture[k + 3] / 255 : 1;
		for (var c = 0; c < 3; c++) {
			var value = Math.min(255, Math.max(0, texture[k + c] + difference[i * 3 + c]));
			result[k + c] = rgba[k + c] + (value - rgba[k + c]) * strength;
		}
		if (!source) {
			result[k + 3] = texture[k + 3];
		}
	}
	return result;
}

/**
 * Solves Laplace equation inside of hole: the smoothest surface that has known values at the border. Solved on smaller
 * image first, so big areas need only few iterations.
 *
 * @param {Float32Array} values 3 per pixel, changed in place
 * @param {Float32Array} weights above 0 = value is known
 * @param {Uint8Array} hole 1 = value must be found
 * @param {int} width
 * @param {int} height
 * @returns {Float32Array} values
 */
function interpolate(values, weights, hole, width, height) {
	if (width > 2 || height > 2) {
		//smaller level
		var w = Math.ceil(width / 2);
		var h = Math.ceil(height / 2);
		var small_values = new Float32Array(w * h * 3);
		var small_weights = new Float32Array(w * h);
		var small_hole = new Uint8Array(w * h);
		for (var y = 0, i = 0; y < height; y++) {
			for (var x = 0; x < width; x++, i++) {
				var k = (y >> 1) * w + (x >> 1);
				if (weights[i] > 0) {
					small_weights[k] += weights[i];
					for (var c = 0; c < 3; c++) {
						small_values[k * 3 + c] += values[i * 3 + c] * weights[i];
					}
				}
				else if (hole[i]) {
					small_hole[k] = 1;
				}
			}
		}
		for (var k = 0; k < w * h; k++) {
			if (small_weights[k] > 0) {
				small_hole[k] = 0;
				for (var c = 0; c < 3; c++) {
					small_values[k * 3 + c] /= small_weights[k];
				}
			}
		}
		interpolate(small_values, small_weights, small_hole, w, h);
		for (var y = 0, i = 0; y < height; y++) {
			for (var x = 0; x < width; x++, i++) {
				if (hole[i]) {
					var k = (y >> 1) * w + (x >> 1);
					values[i * 3] = small_values[k * 3];
					values[i * 3 + 1] = small_values[k * 3 + 1];
					values[i * 3 + 2] = small_values[k * 3 + 2];
				}
			}
		}
	}

	var pixels = [];
	for (var i = 0; i < hole.length; i++) {
		if (hole[i]) {
			pixels.push(i);
		}
	}
	for (var n = 0; n < ITERATIONS; n++) {
		for (var p = 0; p < pixels.length; p++) {
			//both directions, so values spread evenly
			var i = pixels[n % 2 == 0 ? p : pixels.length - 1 - p];
			var x = i % width;
			var r = 0, g = 0, b = 0, total = 0;
			for (var side = 0; side < 4; side++) {
				var j;
				if (side == 0) {
					if (x == 0) continue;
					j = i - 1;
				}
				else if (side == 1) {
					if (x == width - 1) continue;
					j = i + 1;
				}
				else if (side == 2) {
					if (i < width) continue;
					j = i - width;
				}
				else {
					if (i + width >= hole.length) continue;
					j = i + width;
				}
				if (!hole[j] && weights[j] == 0) {
					continue;
				}
				r += values[j * 3];
				g += values[j * 3 + 1];
				b += values[j * 3 + 2];
				total++;
			}
			if (total > 0) {
				values[i * 3] = r / total;
				values[i * 3 + 1] = g / total;
				values[i * 3 + 2] = b / total;
			}
		}
	}
	return values;
}
