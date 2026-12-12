/*
 * Pixel math of retouching brushes (dodge, burn, smudge), without app state and DOM.
 *
 * Brush mark ("dab") is ellipse {x, y, rx, ry} in layer pixels: circle in document can be ellipse if layer is stretched.
 */

/**
 * returns strength of brush at distance from its center
 *
 * @param {number} distance 0 = center, 1 = edge
 * @param {number} hardness 0-1, part of radius with full strength
 * @returns {number} 0-1
 */
export function get_dab_strength(distance, hardness) {
	if (distance >= 1) {
		return 0;
	}
	if (distance <= hardness) {
		return 1;
	}
	var t = (1 - distance) / (1 - hardness);
	return t * t * (3 - 2 * t);
}

/**
 * hardness with at least 1 pixel of soft edge
 */
function get_smooth_hardness(hardness, dab) {
	return Math.max(0, Math.min(hardness, 1 - 1 / Math.max(1, Math.min(dab.rx, dab.ry))));
}

/**
 * returns integer rectangle covered by dabs, inside of image
 *
 * @param {object[]} dabs
 * @param {int} width image size
 * @param {int} height
 * @param {int} margin pixels added around dabs
 * @returns {{x: int, y: int, width: int, height: int}|null} null if dabs are outside
 */
export function get_dabs_rect(dabs, width, height, margin = 0) {
	var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
	for (var dab of dabs) {
		left = Math.min(left, dab.x - dab.rx);
		right = Math.max(right, dab.x + dab.rx);
		top = Math.min(top, dab.y - dab.ry);
		bottom = Math.max(bottom, dab.y + dab.ry);
	}
	left = Math.max(0, Math.floor(left - margin));
	top = Math.max(0, Math.floor(top - margin));
	right = Math.min(width, Math.ceil(right + margin));
	bottom = Math.min(height, Math.ceil(bottom + margin));
	if (!(right > left && bottom > top)) {
		return null;
	}
	return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Adds dab to coverage of stroke. Strongest dab wins, so overlapping dabs of one stroke do not add up and result does
 * not depend on mouse speed.
 *
 * @param {Uint8Array} coverage image size, changed in place
 * @param {int} width image size
 * @param {int} height
 * @param {object} dab
 * @param {number} hardness 0-1
 */
export function add_coverage(coverage, width, height, dab, hardness) {
	var rect = get_dabs_rect([dab], width, height);
	if (rect == null) {
		return;
	}
	hardness = get_smooth_hardness(hardness, dab);
	for (var y = rect.y; y < rect.y + rect.height; y++) {
		var dy = (y + 0.5 - dab.y) / dab.ry;
		for (var x = rect.x; x < rect.x + rect.width; x++) {
			var dx = (x + 0.5 - dab.x) / dab.rx;
			var value = Math.round(get_dab_strength(Math.sqrt(dx * dx + dy * dy), hardness) * 255);
			var i = y * width + x;
			if (value > coverage[i]) {
				coverage[i] = value;
			}
		}
	}
}

/**
 * returns new value for each color value, for dodge (lighter) and burn (darker)
 *
 * @param {string} range Shadows, Midtones, Highlights: which tones change most
 * @param {number} exposure from -1 (burn) to 1 (dodge)
 * @returns {Float32Array} 256 values 0-255
 */
export function get_dodge_burn_table(range, exposure) {
	var table = new Float32Array(256);
	var amount = Math.abs(exposure);
	for (var i = 0; i < 256; i++) {
		var x = i / 255;
		var value;
		if (range == 'Highlights') {
			//black does not change
			value = x * (1 + exposure / 3);
		}
		else if (range == 'Shadows') {
			//white does not change
			var part = amount / 3;
			value = exposure > 0 ? part + x * (1 - part) : (x - part) / (1 - part);
		}
		else {
			//black and white do not change
			value = Math.pow(x, exposure > 0 ? 1 / (1 + amount) : 1 + amount);
		}
		table[i] = Math.min(1, Math.max(0, value)) * 255;
	}
	return table;
}

/**
 * changes colors by table, as strong as coverage is. Alpha does not change.
 *
 * @param {Uint8ClampedArray} pixels RGBA of rect, original pixels before stroke, changed in place
 * @param {object} rect position of pixels in image
 * @param {Float32Array} table from get_dodge_burn_table()
 * @param {Uint8Array} coverage image size
 * @param {int} width image width
 */
export function apply_table(pixels, rect, table, coverage, width) {
	for (var y = 0, i = 0; y < rect.height; y++) {
		var k = (rect.y + y) * width + rect.x;
		for (var x = 0; x < rect.width; x++, i += 4, k++) {
			if (coverage[k] == 0) {
				continue;
			}
			var strength = coverage[k] / 255;
			for (var c = 0; c < 3; c++) {
				var value = pixels[i + c];
				pixels[i + c] = value + (table[value] - value) * strength;
			}
		}
	}
}

/**
 * removes colors, as strong as coverage is. See apply_table().
 */
export function apply_gray(pixels, rect, coverage, width) {
	for (var y = 0, i = 0; y < rect.height; y++) {
		var k = (rect.y + y) * width + rect.x;
		for (var x = 0; x < rect.width; x++, i += 4, k++) {
			if (coverage[k] == 0) {
				continue;
			}
			var strength = coverage[k] / 255;
			var gray = (pixels[i] * 19595 + pixels[i + 1] * 38470 + pixels[i + 2] * 7471) >> 16;
			for (var c = 0; c < 3; c++) {
				pixels[i + c] += (gray - pixels[i + c]) * strength;
			}
		}
	}
}

/**
 * changes pixels under one dab with image filter (blur, sharpen)
 *
 * @param {Uint8ClampedArray} pixels RGBA of rect, changed in place
 * @param {object} rect position of pixels in image
 * @param {object} dab
 * @param {number} hardness 0-1
 * @param {int} margin pixels around dab that filter needs
 * @param {function} filter (ImageData) => ImageData
 * @param {boolean} with_alpha true: filter also changes transparency, colors of transparent pixels do not mix in. False:
 *     only colors are changed.
 */
export function apply_filter_dab(pixels, rect, dab, hardness, margin, filter, with_alpha) {
	var center_x = dab.x - rect.x;
	var center_y = dab.y - rect.y;
	var area = get_dabs_rect([{ x: center_x, y: center_y, rx: dab.rx, ry: dab.ry }], rect.width, rect.height, margin);
	if (area == null) {
		return;
	}
	hardness = get_smooth_hardness(hardness, dab);

	var source = new ImageData(area.width, area.height);
	for (var y = 0; y < area.height; y++) {
		var start = ((area.y + y) * rect.width + area.x) * 4;
		source.data.set(pixels.subarray(start, start + area.width * 4), y * area.width * 4);
	}
	if (with_alpha) {
		//premultiplied
		for (var i = 0; i < source.data.length; i += 4) {
			var alpha = source.data[i + 3];
			if (alpha < 255) {
				source.data[i] *= alpha / 255;
				source.data[i + 1] *= alpha / 255;
				source.data[i + 2] *= alpha / 255;
			}
		}
	}
	var filtered = filter(source).data;

	for (var y = 0, k = 0; y < area.height; y++) {
		var dy = (area.y + y + 0.5 - center_y) / dab.ry;
		var i = ((area.y + y) * rect.width + area.x) * 4;
		for (var x = 0; x < area.width; x++, k += 4, i += 4) {
			var dx = (area.x + x + 0.5 - center_x) / dab.rx;
			var strength = get_dab_strength(Math.sqrt(dx * dx + dy * dy), hardness);
			if (strength == 0) {
				continue;
			}
			if (!with_alpha) {
				for (var c = 0; c < 3; c++) {
					pixels[i + c] += (filtered[k + c] - pixels[i + c]) * strength;
				}
				continue;
			}
			var alpha = pixels[i + 3];
			var new_alpha = alpha + (filtered[k + 3] - alpha) * strength;
			if (new_alpha > 0) {
				for (var c = 0; c < 3; c++) {
					var value = pixels[i + c] * alpha / 255;
					pixels[i + c] = (value + (filtered[k + c] - value) * strength) * 255 / new_alpha;
				}
			}
			pixels[i + 3] = new_alpha;
		}
	}
}

/**
 * Smudge: brush takes color from image and carries it along the stroke.
 */
export class Smudge {

	/**
	 * @param {number} rx max radius in pixels
	 * @param {number} ry
	 * @param {number} hardness 0-1
	 * @param {number} keep 0-1, part of color on brush that stays after each dab
	 */
	constructor(rx, ry, hardness, keep) {
		this.hardness = hardness;
		this.keep = keep;
		this.width = Math.ceil(rx * 2) + 1;
		this.height = Math.ceil(ry * 2) + 1;
		//size of last dab, part of brush that has color
		this.last_width = 0;
		this.last_height = 0;
		//color on brush, premultiplied
		this.paint = null;
	}

	/**
	 * @param {Uint8ClampedArray} pixels RGBA of rect, changed in place. Must contain whole dab, except parts outside
	 *     of image.
	 * @param {object} rect position of pixels in image
	 * @param {object} dab can have own "keep" value
	 */
	apply(pixels, rect, dab) {
		var left = Math.round(dab.x - this.width / 2);
		var top = Math.round(dab.y - this.height / 2);
		var is_first = this.paint == null;
		if (is_first) {
			this.paint = new Float32Array(this.width * this.height * 4);
		}
		var paint = this.paint;
		var keep = is_first ? 0 : (dab.keep !== undefined ? dab.keep : this.keep);
		var hardness = get_smooth_hardness(this.hardness, dab);

		//Only pixels under dab are used. If dab is bigger than last one, its new pixels start with color of image.
		var left_x = Math.max(0, Math.floor((this.width - 1) / 2 - dab.rx));
		var left_y = Math.max(0, Math.floor((this.height - 1) / 2 - dab.ry));
		var old_x = (this.width - this.last_width) / 2;
		var old_y = (this.height - this.last_height) / 2;
		this.last_width = this.width - left_x * 2;
		this.last_height = this.height - left_y * 2;

		for (var y = left_y; y < this.height - left_y; y++) {
			var k = (y * this.width + left_x) * 4;
			var is_old_row = y >= old_y && y < this.height - old_y;
			var image_y = top + y;
			var dy = (image_y + 0.5 - dab.y) / dab.ry;
			var pixel_y = Math.min(rect.height - 1, Math.max(0, image_y - rect.y));
			for (var x = left_x; x < this.width - left_x; x++, k += 4) {
				var pixel_keep = is_old_row && x >= old_x && x < this.width - old_x ? keep : 0;
				var image_x = left + x;
				var dx = (image_x + 0.5 - dab.x) / dab.rx;
				//outside of image: nearest pixel, so image edges do not become transparent
				var pixel_x = Math.min(rect.width - 1, Math.max(0, image_x - rect.x));
				var i = (pixel_y * rect.width + pixel_x) * 4;
				var alpha = pixels[i + 3];
				var r = pixels[i] * alpha / 255;
				var g = pixels[i + 1] * alpha / 255;
				var b = pixels[i + 2] * alpha / 255;

				paint[k] = r + (paint[k] - r) * pixel_keep;
				paint[k + 1] = g + (paint[k + 1] - g) * pixel_keep;
				paint[k + 2] = b + (paint[k + 2] - b) * pixel_keep;
				paint[k + 3] = alpha + (paint[k + 3] - alpha) * pixel_keep;

				if (is_first || pixel_x != image_x - rect.x || pixel_y != image_y - rect.y) {
					continue;
				}
				var strength = get_dab_strength(Math.sqrt(dx * dx + dy * dy), hardness);
				if (strength == 0) {
					continue;
				}
				var new_alpha = alpha + (paint[k + 3] - alpha) * strength;
				if (new_alpha > 0) {
					pixels[i] = (r + (paint[k] - r) * strength) * 255 / new_alpha;
					pixels[i + 1] = (g + (paint[k + 1] - g) * strength) * 255 / new_alpha;
					pixels[i + 2] = (b + (paint[k + 2] - b) * strength) * 255 / new_alpha;
				}
				pixels[i + 3] = new_alpha;
			}
		}
	}

}
