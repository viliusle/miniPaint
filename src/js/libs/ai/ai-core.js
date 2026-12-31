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

//size of masks made by MobileSAM
const SEGMENT_SIZE = 256;
//colors that MobileSAM was trained with
const SEGMENT_MEAN = [123.675, 116.28, 103.53];
const SEGMENT_STD = [58.395, 57.12, 57.375];
//stability of mask, see choose_segment(): it is used without looking at others, and it can be used at all
const GOOD_STABILITY = 0.8;
const MIN_STABILITY = 0.5;
//separate areas with less cells are removed
const MIN_AREA = 20;

/**
 * converts opaque image to square tensor: image is at top left, the rest is 0
 *
 * @param {Uint8ClampedArray} data RGBA
 * @param {int} width up to size
 * @param {int} height up to size
 * @param {int} size
 * @returns {Float32Array} planar RGB
 */
export function image_to_padded_tensor(data, width, height, size) {
	var tensor = new Float32Array(size * size * 3);
	for (var channel = 0; channel < 3; channel++) {
		for (var y = 0; y < height; y++) {
			var k = (channel * size + y) * size;
			for (var i = y * width * 4 + channel, end = i + width * 4; i < end; i += 4) {
				tensor[k++] = (data[i] - SEGMENT_MEAN[channel]) / SEGMENT_STD[channel];
			}
		}
	}
	return tensor;
}

/**
 * Stability of mask (0-1): how little it changes when threshold changes. Not stable mask is full of holes and dots.
 */
function get_stability(mask) {
	var small = 0;
	var large = 0;
	for (var i = 0; i < mask.length; i++) {
		if (mask[i] > 1) small++;
		if (mask[i] > -1) large++;
	}
	return large > 0 ? small / large : 0;
}

/**
 * Chooses one of 4 masks that MobileSAM returns. First mask is for several points, others are for one point, which can
 * mean a part or whole object. If the first one is not good, for several points others can also be used, but only if they
 * agree with all points.
 *
 * @param {Float32Array} output 4 masks, then 4 scores
 * @param {Array<{x: int, y: int, include: boolean}>} points cells of mask
 * @returns {Float32Array} SEGMENT_SIZE x SEGMENT_SIZE, above 0 = object
 */
export function choose_segment(output, points) {
	var length = SEGMENT_SIZE * SEGMENT_SIZE;
	var items = [0, 1, 2, 3].map(function (i) {
		var mask = output.subarray(length * i, length * (i + 1));
		return {
			mask: mask,
			score: output[length * 4 + i],
			stability: get_stability(mask),
			is_valid: points.every((point) => (mask[point.y * SEGMENT_SIZE + point.x] > 0) == point.include),
		};
	});
	var [main, ...others] = items;
	if (points.length == 1) {
		return others.reduce((best, item) => item.score > best.score ? item : best).mask;
	}
	if (main.is_valid && main.stability >= GOOD_STABILITY) {
		return main.mask;
	}
	return items.filter((item) => item.is_valid && item.stability >= MIN_STABILITY)
		.reduce((best, item) => best == null || item.score * item.stability > best.score * best.stability ? item : best, null)
		?.mask || main.mask;
}

/**
 * removes small separate dots from mask, except the largest area and areas with points
 *
 * @param {Float32Array} values SEGMENT_SIZE x SEGMENT_SIZE, above 0 = object
 * @param {Array<{x: int, y: int}>} points cells of mask
 * @returns {Float32Array} new mask
 */
export function remove_dots(values, points) {
	var result = values.slice();
	var visited = new Uint8Array(values.length);
	var keep = new Set(points.map((point) => point.y * SEGMENT_SIZE + point.x));
	var largest = 0;
	var dots = [];
	for (var start = 0; start < values.length; start++) {
		if (visited[start] || values[start] <= 0) {
			continue;
		}
		var area = [start];
		visited[start] = 1;
		for (var i = 0; i < area.length; i++) {
			var x = area[i] % SEGMENT_SIZE;
			for (var [next, is_inside] of [[area[i] - 1, x > 0], [area[i] + 1, x < SEGMENT_SIZE - 1],
				[area[i] - SEGMENT_SIZE, true], [area[i] + SEGMENT_SIZE, true]]) {
				if (is_inside && values[next] > 0 && !visited[next]) {
					visited[next] = 1;
					area.push(next);
				}
			}
		}
		largest = Math.max(largest, area.length);
		if (area.length < MIN_AREA && !area.some((cell) => keep.has(cell))) {
			dots.push(area);
		}
	}
	for (var dot of dots) {
		if (dot.length < largest) {
			dot.forEach((cell) => { result[cell] = -values[cell]; });
		}
	}
	return result;
}

/**
 * weights of cubic B-spline and its derivative, for 4 neighbor values. It has no corners, unlike linear interpolation, so
 * outline stays smooth when small mask is enlarged many times.
 */
function get_spline_weights(t) {
	var s = 1 - t;
	return [
		s * s * s / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (3 * s * s * s - 6 * s * s + 4) / 6, t * t * t / 6,
		-s * s / 2, (3 * t * t - 4 * t) / 2, (4 * s - 3 * s * s) / 2, t * t / 2,
	];
}

/**
 * Enlarges mask of MobileSAM to selection mask with smooth outline.
 *
 * @param {Float32Array} values SEGMENT_SIZE x SEGMENT_SIZE, above 0 = object
 * @param {number} part_x part of mask that is covered with image, 0-1, the rest is padding
 * @param {number} part_y
 * @param {int} width size of document
 * @param {int} height
 * @returns {{x: int, y: int, width: int, height: int, data: Uint8Array}|null} see libs/selection-mask.js, null if empty
 */
export function segment_to_mask(values, part_x, part_y, width, height) {
	var used_x = Math.min(SEGMENT_SIZE, Math.ceil(SEGMENT_SIZE * part_x));
	var used_y = Math.min(SEGMENT_SIZE, Math.ceil(SEGMENT_SIZE * part_y));
	var left = used_x, top = used_y, right = -1, bottom = -1;
	for (var y = 0; y < used_y; y++) {
		for (var x = 0; x < used_x; x++) {
			if (values[y * SEGMENT_SIZE + x] > 0) {
				left = Math.min(left, x);
				right = Math.max(right, x);
				top = Math.min(top, y);
				bottom = y;
			}
		}
	}
	if (right < 0) {
		return null;
	}

	//cells of mask for one pixel of document
	var step_x = SEGMENT_SIZE * part_x / width;
	var step_y = SEGMENT_SIZE * part_y / height;
	var start_x = Math.max(0, Math.floor((left - 1) / step_x));
	var start_y = Math.max(0, Math.floor((top - 1) / step_y));
	var end_x = Math.min(width, Math.ceil((right + 2) / step_x));
	var end_y = Math.min(height, Math.ceil((bottom + 2) / step_y));

	//cells and weights for each pixel of axis
	var get_axis = function (start, end, step, used) {
		var items = [];
		for (var i = start; i < end; i++) {
			var position = (i + 0.5) * step - 0.5;
			var cell = Math.floor(position);
			items.push({
				cells: [-1, 0, 1, 2].map((shift) => Math.max(0, Math.min(used - 1, cell + shift))),
				weights: get_spline_weights(position - cell),
			});
		}
		return items;
	};
	var columns = get_axis(start_x, end_x, step_x, used_x);
	var rows = get_axis(start_y, end_y, step_y, used_y);

	var data = new Uint8Array(columns.length * rows.length);
	var line = new Float32Array(SEGMENT_SIZE); //mask at y of pixel
	var slope = new Float32Array(SEGMENT_SIZE); //and its change to bottom
	var k = 0;
	for (var row of rows) {
		for (var i = 0; i < used_x; i++) {
			line[i] = 0;
			slope[i] = 0;
			for (var j = 0; j < 4; j++) {
				var value = values[row.cells[j] * SEGMENT_SIZE + i];
				line[i] += value * row.weights[j];
				slope[i] += value * row.weights[j + 4];
			}
		}
		for (var { cells, weights } of columns) {
			var [a, b, c, d] = cells;
			var level = line[a] * weights[0] + line[b] * weights[1] + line[c] * weights[2] + line[d] * weights[3];
			var change_x = (line[a] * weights[4] + line[b] * weights[5] + line[c] * weights[6] + line[d] * weights[7]) * step_x;
			var change_y = (slope[a] * weights[0] + slope[b] * weights[1] + slope[c] * weights[2] + slope[d] * weights[3]) * step_y;
			//distance to outline in pixels, so its edge is always 1 pixel wide
			var distance = level / Math.max(1e-6, Math.sqrt(change_x * change_x + change_y * change_y));
			data[k++] = Math.max(0, Math.min(255, Math.round((distance + 0.5) * 255)));
		}
	}
	return { x: start_x, y: start_y, width: columns.length, height: rows.length, data: data };
}
