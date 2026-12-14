/*
 * Math of AI features without app state and DOM: image <-> tensor of model, splitting image into tiles.
 * Tensors are Float32Array, planar RGB (all red values, then green, then blue), inpainting model uses bytes.
 */

//pixels with smaller alpha have no reliable color
const MIN_ALPHA = 8;

/**
 * converts opaque image to tensor: (value - mean) / std
 *
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} mean
 * @param {number} std
 * @returns {Float32Array}
 */
export function image_to_tensor(data, mean, std) {
	var count = data.length / 4;
	var tensor = new Float32Array(count * 3);
	for (var i = 0; i < count; i++) {
		tensor[i] = (data[i * 4] - mean) / std;
		tensor[i + count] = (data[i * 4 + 1] - mean) / std;
		tensor[i + count * 2] = (data[i * 4 + 2] - mean) / std;
	}
	return tensor;
}

/**
 * converts probabilities to alpha image with black color, which is how layer masks are kept
 *
 * @param {Float32Array} values 0-1
 * @returns {{data: Uint8ClampedArray, max: number}} max: highest alpha
 */
export function matte_to_image(values) {
	var data = new Uint8ClampedArray(values.length * 4);
	var max = 0;
	for (var i = 0; i < values.length; i++) {
		data[i * 4 + 3] = values[i] * 255; //clamped and rounded by array type
		if (data[i * 4 + 3] > max) {
			max = data[i * 4 + 3];
		}
	}
	return { data: data, max: max };
}

/**
 * Splits one axis into tiles of same size. Each tile also reads padding around its own part ("core"), because result
 * near the edge of tile is less exact.
 *
 * @param {int} length
 * @param {int} max_tile size of tile with padding
 * @param {int} padding
 * @returns {{tile: int, parts: Array<{start: int, length: int}>}} tile: size that model gets, parts: cores
 */
export function plan_tiles(length, max_tile, padding) {
	var tile = Math.min(max_tile, length + padding * 2);
	var step = tile - padding * 2;
	var parts = [];
	for (var start = 0; start < length; start += step) {
		parts.push({ start: start, length: Math.min(step, length - start) });
	}
	return { tile: tile, parts: parts };
}

/**
 * returns tensor (0-1) of image area. Outside of image its edge pixels are repeated.
 *
 * @param {Uint8ClampedArray} data RGBA
 * @param {int} width
 * @param {int} height
 * @param {int} left can be negative
 * @param {int} top
 * @param {int} tile_width
 * @param {int} tile_height
 * @returns {Float32Array}
 */
export function read_tile(data, width, height, left, top, tile_width, tile_height) {
	var count = tile_width * tile_height;
	var tensor = new Float32Array(count * 3);
	var i = 0;
	for (var y = 0; y < tile_height; y++) {
		var row = Math.min(height - 1, Math.max(0, top + y)) * width;
		for (var x = 0; x < tile_width; x++, i++) {
			var source = (row + Math.min(width - 1, Math.max(0, left + x))) * 4;
			tensor[i] = data[source] / 255;
			tensor[i + count] = data[source + 1] / 255;
			tensor[i + count * 2] = data[source + 2] / 255;
		}
	}
	return tensor;
}

/**
 * Converts part of model output to opaque pixels. If model enlarges more than needed, result is average of its pixels.
 *
 * @param {Float32Array} tensor output of model
 * @param {int} tensor_width
 * @param {int} left part of output to use, in pixels of output
 * @param {int} top
 * @param {int} width size of result
 * @param {int} height
 * @param {int} reduce how many output pixels (in one direction) make one pixel of result
 * @returns {Uint8ClampedArray} RGBA
 */
export function write_tile(tensor, tensor_width, left, top, width, height, reduce) {
	var count = tensor.length / 3;
	var data = new Uint8ClampedArray(width * height * 4);
	var ratio = 255 / (reduce * reduce);
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			var target = (y * width + x) * 4;
			for (var channel = 0; channel < 3; channel++) {
				var sum = 0;
				for (var v = 0; v < reduce; v++) {
					var i = channel * count + (top + y * reduce + v) * tensor_width + left + x * reduce;
					for (var u = 0; u < reduce; u++) {
						sum += Math.min(1, Math.max(0, tensor[i + u]));
					}
				}
				data[target + channel] = sum * ratio;
			}
			data[target + 3] = 255;
		}
	}
	return data;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {boolean} true if some pixels are not opaque
 */
export function has_transparency(data) {
	for (var i = 3; i < data.length; i += 4) {
		if (data[i] != 255) {
			return true;
		}
	}
	return false;
}

/**
 * Fills transparent pixels near visible ones with their color, in place. Otherwise model sees black color there, and
 * makes dark edges. Alpha is not changed.
 *
 * @param {Uint8ClampedArray} data RGBA
 * @param {int} width
 * @param {int} height
 * @param {int} distance in pixels
 */
export function extend_colors(data, width, height, distance) {
	var count = width * height;
	var known = new Uint8Array(count); //1 = has color, 2 = in queue
	for (var i = 0; i < count; i++) {
		known[i] = data[i * 4 + 3] >= MIN_ALPHA ? 1 : 0;
	}

	//calls callback with index of each neighbour
	var neighbours = function (index, callback) {
		var x = index % width;
		var y = (index - x) / width;
		for (var v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++) {
			for (var u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
				callback(v * width + u);
			}
		}
	};

	var queue = [];
	var add = function (index) {
		if (known[index] == 0) {
			known[index] = 2;
			queue.push(index);
		}
	};
	for (var i = 0; i < count; i++) {
		if (known[i] != 1) {
			continue;
		}
		//quick check, most of pixels have no transparent neighbours
		var x = i % width;
		if ((x > 0 && known[i - 1] == 0) || (x < width - 1 && known[i + 1] == 0)
			|| (i >= width && known[i - width] == 0) || (i < count - width && known[i + width] == 0)) {
			neighbours(i, add);
		}
	}

	for (var step = 0; step < distance && queue.length > 0; step++) {
		var current = queue;
		queue = [];
		for (var index of current) {
			var red = 0, green = 0, blue = 0, total = 0;
			neighbours(index, function (other) {
				if (known[other] == 1) {
					red += data[other * 4];
					green += data[other * 4 + 1];
					blue += data[other * 4 + 2];
					total++;
				}
			});
			data[index * 4] = red / total;
			data[index * 4 + 1] = green / total;
			data[index * 4 + 2] = blue / total;
		}
		for (var index of current) {
			known[index] = 1;
		}
		for (var index of current) {
			neighbours(index, add);
		}
	}
}

/**
 * Writes alpha of enlarged image into its tile (bicubic interpolation)
 *
 * @param {Uint8ClampedArray} target RGBA pixels of tile
 * @param {int} target_width
 * @param {int} target_height
 * @param {int} left position of tile in enlarged image
 * @param {int} top
 * @param {Uint8ClampedArray} data RGBA pixels of original image
 * @param {int} width
 * @param {int} height
 * @param {int} scale
 */
export function write_alpha(target, target_width, target_height, left, top, data, width, height, scale) {
	//Catmull-Rom weights for each position inside of original pixel
	var positions = [];
	for (var i = 0; i < scale; i++) {
		var position = (i + 0.5) / scale - 0.5;
		var offset = Math.floor(position);
		var t = position - offset;
		positions.push({
			offset: offset,
			weights: [
				((-0.5 * t + 1) * t - 0.5) * t,
				(1.5 * t - 2.5) * t * t + 1,
				((-1.5 * t + 2) * t + 0.5) * t,
				(0.5 * t - 0.5) * t * t,
			],
		});
	}
	for (var y = 0; y < target_height; y++) {
		var row = positions[(top + y) % scale];
		var source_y = Math.floor((top + y) / scale) + row.offset;
		for (var x = 0; x < target_width; x++) {
			var column = positions[(left + x) % scale];
			var source_x = Math.floor((left + x) / scale) + column.offset;
			var sum = 0;
			for (var v = 0; v < 4; v++) {
				var line = Math.min(height - 1, Math.max(0, source_y + v - 1)) * width;
				for (var u = 0; u < 4; u++) {
					var pixel = line + Math.min(width - 1, Math.max(0, source_x + u - 1));
					sum += data[pixel * 4 + 3] * row.weights[v] * column.weights[u];
				}
			}
			target[(y * target_width + x) * 4 + 3] = sum;
		}
	}
}

/**
 * Area of image that inpainting model gets: painted area with surroundings, inside of image.
 *
 * @param {{x: int, y: int, width: int, height: int}} bounds painted area
 * @param {int} width image size
 * @param {int} height
 * @returns {{x: int, y: int, width: int, height: int}}
 */
export function get_inpaint_area(bounds, width, height) {
	var margin = Math.max(32, Math.round(Math.max(bounds.width, bounds.height) / 2));
	var x = Math.max(0, bounds.x - margin);
	var y = Math.max(0, bounds.y - margin);
	return {
		x: x,
		y: y,
		width: Math.min(width, bounds.x + bounds.width + margin) - x,
		height: Math.min(height, bounds.y + bounds.height + margin) - y,
	};
}

/**
 * converts painted area to mask of inpainting model: 0 = fill, 255 = known. Area is bigger, so edges of object are
 * also filled.
 *
 * @param {Uint8ClampedArray} data RGBA, pixels with alpha above 0 are filled
 * @param {int} width
 * @param {int} height
 * @param {int} grow pixels added around painted area
 * @returns {Uint8Array}
 */
export function make_inpaint_mask(data, width, height, grow) {
	var mask = new Uint8Array(width * height).fill(255);
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			if (data[(y * width + x) * 4 + 3] == 0) {
				continue;
			}
			for (var yy = Math.max(0, y - grow); yy <= Math.min(height - 1, y + grow); yy++) {
				for (var xx = Math.max(0, x - grow); xx <= Math.min(width - 1, x + grow); xx++) {
					mask[yy * width + xx] = 0;
				}
			}
		}
	}
	return mask;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {Uint8Array} planar RGB
 */
export function image_to_bytes(data) {
	var count = data.length / 4;
	var bytes = new Uint8Array(count * 3);
	for (var i = 0; i < count; i++) {
		bytes[i] = data[i * 4];
		bytes[i + count] = data[i * 4 + 1];
		bytes[i + count * 2] = data[i * 4 + 2];
	}
	return bytes;
}

/**
 * @param {Uint8Array} bytes planar RGB
 * @returns {Uint8ClampedArray} opaque RGBA
 */
export function bytes_to_image(bytes) {
	var count = bytes.length / 3;
	var data = new Uint8ClampedArray(count * 4);
	for (var i = 0; i < count; i++) {
		data[i * 4] = bytes[i];
		data[i * 4 + 1] = bytes[i + count];
		data[i * 4 + 2] = bytes[i + count * 2];
		data[i * 4 + 3] = 255;
	}
	return data;
}
