/*
 * Reducing count of colors: palette that fits the image best, and replacing colors with it. No app state, no DOM, runs
 * also in worker (ImageFilters.MapColors, ImageFilters.DitherColors).
 *
 * Palette is flat array: [r, g, b, r, g, b, ...].
 */

//importance of channels for difference of colors
const WEIGHTS = [2, 4, 3];
const REFINE_STEPS = 5;
const CACHE_BITS = 16;

function get_gray(r, g, b) {
	return Math.round(r * 0.2126 + g * 0.7152 + b * 0.0722);
}

/**
 * Returns colors that represent image best. If image has no more colors than count, returns exactly its colors.
 *
 * @param {Uint8ClampedArray} pixels RGBA, can be smaller image. Transparent pixels are skipped.
 * @param {int} count max colors
 * @param {boolean} [greyscale] palette for image converted to gray
 * @returns {int[]} palette, empty if image is transparent
 */
export function build_palette(pixels, count, greyscale) {
	count = Math.max(1, Math.round(count));

	//similar colors are joined to 32 x 32 x 32 cells
	var cells = new Map(); //key -> {weight, sum: [r, g, b], color}
	var unique = new Set(); //exact colors, until there are too many
	for (var i = 0; i < pixels.length; i += 4) {
		var alpha = pixels[i + 3];
		if (alpha == 0) {
			continue;
		}
		var r = pixels[i];
		var g = pixels[i + 1];
		var b = pixels[i + 2];
		if (greyscale) {
			r = g = b = get_gray(r, g, b);
		}
		if (unique.size <= count) {
			unique.add(r << 16 | g << 8 | b);
		}
		var key = greyscale ? r : (r >> 3) << 10 | (g >> 3) << 5 | b >> 3;
		var cell = cells.get(key);
		if (cell === undefined) {
			cell = { weight: 0, sum: [0, 0, 0], color: null };
			cells.set(key, cell);
		}
		cell.weight += alpha;
		cell.sum[0] += r * alpha;
		cell.sum[1] += g * alpha;
		cell.sum[2] += b * alpha;
	}
	if (unique.size <= count) {
		return to_flat_palette(unique);
	}
	var list = [...cells.values()];
	for (let cell of list) {
		cell.color = cell.sum.map((value) => value / cell.weight);
	}

	var palette = refine_palette(split_colors(list, count), list);

	//rounded colors can repeat
	return to_flat_palette(new Set(palette.map((color) => {
		var [r, g, b] = color.map(Math.round);
		return r << 16 | g << 8 | b;
	})));
}

function to_flat_palette(colors) {
	return [...colors].flatMap((color) => [color >> 16, color >> 8 & 255, color & 255]);
}

/**
 * returns average color of cells, and channel with the biggest differences
 */
function create_box(cells) {
	var weight = 0;
	var mean = [0, 0, 0];
	for (let cell of cells) {
		weight += cell.weight;
		for (let c = 0; c < 3; c++) {
			mean[c] += cell.sum[c];
		}
	}
	mean = mean.map((value) => value / weight);
	var errors = [0, 0, 0];
	for (let cell of cells) {
		for (let c = 0; c < 3; c++) {
			errors[c] += Math.pow(cell.color[c] - mean[c], 2) * cell.weight * WEIGHTS[c];
		}
	}
	var error = Math.max(...errors);
	return { cells: cells, mean: mean, error: cells.length > 1 ? error : 0, channel: errors.indexOf(error) };
}

/**
 * splits colors to groups: each time the group with the biggest differences is divided at its average
 *
 * @returns {number[][]} average colors of groups
 */
function split_colors(cells, count) {
	var boxes = [create_box(cells)];
	while (boxes.length < count) {
		let worst = boxes.reduce((a, b) => (b.error > a.error ? b : a));
		if (worst.error < 0.001) {
			break;
		}
		let channel = worst.channel;
		let low = worst.cells.filter((cell) => cell.color[channel] <= worst.mean[channel]);
		let high = worst.cells.filter((cell) => cell.color[channel] > worst.mean[channel]);
		if (low.length == 0 || high.length == 0) {
			//only rounding error
			worst.error = 0;
			continue;
		}
		boxes.splice(boxes.indexOf(worst), 1, create_box(low), create_box(high));
	}
	return boxes.map((box) => box.mean);
}

/**
 * moves palette colors to average of colors that they replace (k-means)
 */
function refine_palette(palette, cells) {
	for (var step = 0; step < REFINE_STEPS; step++) {
		let flat = palette.flat();
		let sums = palette.map(() => [0, 0, 0, 0]);
		for (let cell of cells) {
			let sum = sums[find_nearest(flat, cell.color[0], cell.color[1], cell.color[2])];
			sum[0] += cell.sum[0];
			sum[1] += cell.sum[1];
			sum[2] += cell.sum[2];
			sum[3] += cell.weight;
		}
		palette = palette.map((color, i) => {
			var weight = sums[i][3];
			return weight == 0 ? color : [sums[i][0] / weight, sums[i][1] / weight, sums[i][2] / weight];
		});
	}
	return palette;
}

/**
 * returns index of palette color (not position in array)
 */
function find_nearest(palette, r, g, b) {
	var nearest = 0;
	var min = Infinity;
	for (var i = 0, k = 0; k < palette.length; i++, k += 3) {
		var dr = palette[k] - r;
		var dg = palette[k + 1] - g;
		var db = palette[k + 2] - b;
		var distance = dr * dr * WEIGHTS[0] + dg * dg * WEIGHTS[1] + db * db * WEIGHTS[2];
		if (distance < min) {
			min = distance;
			nearest = i;
		}
	}
	return nearest;
}

/**
 * returns find_nearest() for whole colors 0-255, that remembers results
 */
function create_finder(palette) {
	var keys = new Int32Array(1 << CACHE_BITS).fill(-1);
	var values = new Uint16Array(1 << CACHE_BITS);
	return (r, g, b) => {
		var color = r << 16 | g << 8 | b;
		var slot = Math.imul(color, 0x9E3779B1) >>> (32 - CACHE_BITS);
		if (keys[slot] !== color) {
			keys[slot] = color;
			values[slot] = find_nearest(palette, r, g, b);
		}
		return values[slot];
	};
}

/**
 * returns how much of the image each palette color covers: pixels are counted by the nearest color, weighted by alpha
 *
 * @param {Uint8ClampedArray} pixels RGBA
 * @param {int[]} palette
 * @returns {number[]} share 0-1 for each palette color, same order as palette
 */
export function get_palette_coverage(pixels, palette) {
	var weights = new Array(palette.length / 3).fill(0);
	if (palette.length == 0) {
		return weights;
	}
	var find = create_finder(palette);
	var total = 0;
	for (var i = 0; i < pixels.length; i += 4) {
		var alpha = pixels[i + 3];
		if (alpha == 0) {
			continue;
		}
		weights[find(pixels[i], pixels[i + 1], pixels[i + 2])] += alpha;
		total += alpha;
	}
	return weights.map((weight) => (total > 0 ? weight / total : 0));
}

/**
 * replaces each color with the nearest color of palette. Alpha does not change.
 *
 * @param {Uint8ClampedArray} pixels RGBA, changed in place
 * @param {int[]} palette
 * @param {boolean} [greyscale] colors are converted to gray first
 */
export function map_colors(pixels, palette, greyscale) {
	if (palette.length == 0) {
		return;
	}
	var find = create_finder(palette);
	for (var i = 0; i < pixels.length; i += 4) {
		if (pixels[i + 3] == 0) {
			continue;
		}
		var r = pixels[i];
		var g = pixels[i + 1];
		var b = pixels[i + 2];
		if (greyscale) {
			r = g = b = get_gray(r, g, b);
		}
		var k = find(r, g, b) * 3;
		pixels[i] = palette[k];
		pixels[i + 1] = palette[k + 1];
		pixels[i + 2] = palette[k + 2];
	}
}

/**
 * Same as map_colors(), but difference of color goes to next pixels (Floyd-Steinberg), so average color of area is kept.
 * Every second row goes from right to left, this makes less visible patterns.
 *
 * @param {Uint8ClampedArray} pixels RGBA, changed in place
 * @param {int} width
 * @param {int} height
 * @param {int[]} palette
 * @param {boolean} [greyscale]
 */
export function dither_colors(pixels, width, height, palette, greyscale) {
	if (palette.length == 0) {
		return;
	}
	var find = create_finder(palette);
	var clamp = (value) => (value < 0 ? 0 : (value > 255 ? 255 : Math.round(value)));
	//errors of this and next row, with 1 extra pixel on each side
	var errors = new Float32Array((width + 2) * 3);
	var next_errors = new Float32Array((width + 2) * 3);
	var color = [0, 0, 0];

	for (var y = 0; y < height; y++) {
		var direction = y % 2 == 0 ? 1 : -1;
		for (var n = 0; n < width; n++) {
			var x = direction == 1 ? n : width - 1 - n;
			var i = (y * width + x) * 4;
			if (pixels[i + 3] == 0) {
				continue;
			}
			var e = (x + 1) * 3;
			var gray = greyscale ? get_gray(pixels[i], pixels[i + 1], pixels[i + 2]) : 0;
			for (var c = 0; c < 3; c++) {
				color[c] = clamp((greyscale ? gray : pixels[i + c]) + errors[e + c]);
			}
			var k = find(color[0], color[1], color[2]) * 3;
			for (var c = 0; c < 3; c++) {
				var value = palette[k + c];
				var error = color[c] - value;
				pixels[i + c] = value;
				errors[e + direction * 3 + c] += error * 7 / 16;
				next_errors[e - direction * 3 + c] += error * 3 / 16;
				next_errors[e + c] += error * 5 / 16;
				next_errors[e + direction * 3 + c] += error / 16;
			}
		}
		[errors, next_errors] = [next_errors, errors];
		next_errors.fill(0);
	}
}
