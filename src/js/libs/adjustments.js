/*
 * Adjustment layers: math without app state and without DOM.
 *
 * Adjustment layer (layer.type = 'adjustment') has no pixels, it changes colors of everything below it.
 * layer.data = {kind, ...values}, immutable: every change assigns new object. Values by kind:
 * - levels: {rgb, red, green, blue}, each {in_black, gamma, in_white, out_black, out_white}
 * - curves: {rgb, red, green, blue}, each array of points [input, output], 0-255
 * - hue_saturation: {hue, saturation, lightness, colorize, reds, yellows, greens, cyans, blues, magentas}, each range
 *   {hue, saturation, lightness} changes only colors of that hue. Ranges are not used with colorize. Old data can
 *   be without ranges.
 * - exposure: {exposure, offset, gamma}
 * - color_balance: {shadows_red, shadows_green, shadows_blue, midtones_*, highlights_*, preserve_luminosity}
 * - brightness_contrast: {brightness, contrast, legacy}, legacy - linear, dark and light colors are cut off
 * - vibrance: {vibrance, saturation}
 * - black_white: {reds, yellows, greens, cyans, blues, magentas, tint, tint_color}, brightness of each hue in percents
 * - channel_mixer: {red, green, blue, gray, monochrome}, each output channel {red, green, blue, constant} in percents
 * - selective_color: {reds, ... magentas, whites, neutrals, blacks, absolute}, each {cyan, magenta, yellow, black}
 * - gradient_map: {stops, reverse}, stops: array of [position 0-255, '#rrggbb'], brightness selects color
 * - color_lookup: {name, size, table, curve}, colors from LUT file, see libs/cube-lut.js. table: size * size * size RGB
 *   colors, red changes first, curve: 256 RGB colors, applied before table. Both are base64 or null.
 *
 * compile_adjustment() turns data into a small program: lookup tables + HSL change or other color change (see
 * COLOR_CHANGES) + luminosity restore. Same
 * program is run by WebGL shader (adjustments-gl.js) and by apply_adjustment() here (fallback and reference),
 * so formulas in these 2 files must match.
 */

import { rgb_to_hsl, hsl_to_rgb } from './hsl.js';

export const CHANNELS = ['rgb', 'red', 'green', 'blue'];

//color ranges of hue_saturation, centers at 0, 60, ... 300 degrees. Each range changes hues within 15 degrees of its
//center fully, then less until 45 degrees: neighbour ranges overlap, weights of all ranges add up to 1.
export const HUE_RANGES = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];

//color ranges of selective_color. Weights of all of them add up to 1, see get_range_weights()
export const INK_RANGES = [...HUE_RANGES, 'whites', 'neutrals', 'blacks'];
export const INKS = ['cyan', 'magenta', 'yellow', 'black'];

//types of program.color, position + 1 is number in shader
export const COLOR_CHANGES = ['black_white', 'vibrance', 'selective_color', 'channel_mixer', 'gradient_map', 'color_lookup'];

//biggest table of color_lookup, colors in each direction
export const MAX_TABLE_SIZE = 65;

//blend modes of adjusted colors over original colors. Other compositions work as normal.
export const BLEND_MODES = ['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge',
	'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
	'lighter', 'linear-burn', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix', 'subtract', 'divide'];

//blend modes that canvas does not have as globalCompositeOperation, see Layers_renderer_class.draw_composed()
export const CUSTOM_BLEND_MODES = ['linear-burn', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix', 'subtract',
	'divide'];

/**
 * returns new data with default values. It changes nothing, except kinds that always replace colors: black_white and
 * gradient_map.
 *
 * @param {string} kind
 * @returns {object}
 */
export function get_default_data(kind) {
	var data = { kind: kind };
	if (kind == 'levels') {
		for (let channel of CHANNELS) {
			data[channel] = { in_black: 0, gamma: 1, in_white: 255, out_black: 0, out_white: 255 };
		}
	}
	else if (kind == 'curves') {
		for (let channel of CHANNELS) {
			data[channel] = [[0, 0], [255, 255]];
		}
	}
	else if (kind == 'hue_saturation') {
		Object.assign(data, { hue: 0, saturation: 0, lightness: 0, colorize: false });
		for (let range of HUE_RANGES) {
			data[range] = { hue: 0, saturation: 0, lightness: 0 };
		}
	}
	else if (kind == 'exposure') {
		Object.assign(data, { exposure: 0, offset: 0, gamma: 1 });
	}
	else if (kind == 'color_balance') {
		for (let tone of ['shadows', 'midtones', 'highlights']) {
			for (let channel of ['red', 'green', 'blue']) {
				data[tone + '_' + channel] = 0;
			}
		}
		data.preserve_luminosity = true;
	}
	else if (kind == 'brightness_contrast') {
		Object.assign(data, { brightness: 0, contrast: 0, legacy: false });
	}
	else if (kind == 'vibrance') {
		Object.assign(data, { vibrance: 0, saturation: 0 });
	}
	else if (kind == 'black_white') {
		Object.assign(data, { reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80, tint: false,
			tint_color: '#e1d3b3' });
	}
	else if (kind == 'channel_mixer') {
		for (let channel of ['red', 'green', 'blue']) {
			data[channel] = { red: 0, green: 0, blue: 0, constant: 0 };
			data[channel][channel] = 100;
		}
		data.gray = { red: 40, green: 40, blue: 20, constant: 0 };
		data.monochrome = false;
	}
	else if (kind == 'selective_color') {
		for (let range of INK_RANGES) {
			data[range] = { cyan: 0, magenta: 0, yellow: 0, black: 0 };
		}
		data.absolute = false;
	}
	else if (kind == 'gradient_map') {
		Object.assign(data, { stops: [[0, '#1d1a5c'], [255, '#ffc04d']], reverse: false });
	}
	else if (kind == 'color_lookup') {
		Object.assign(data, { name: '', size: 0, table: null, curve: null });
	}
	else {
		throw new Error('Unknown adjustment: ' + kind);
	}
	return data;
}

/**
 * checks data that can be from any file
 *
 * @param {*} data
 * @returns {object|null} new data with only known values, missing ones are default. Null if any value is wrong.
 */
export function get_valid_data(data) {
	try {
		var result = get_default_data(data.kind);
	}
	catch {
		return null;
	}
	var is_byte = (value) => Number.isFinite(value) && value >= 0 && value <= 255;
	var is_list = (value, callback) => Array.isArray(value) && value.length >= 2 && value.length <= 256
		&& value.every((item) => Array.isArray(item) && item.length == 2 && callback(item));
	var is_color = (value) => typeof value == 'string' && /^#[0-9a-f]{6}$/i.test(value);

	if (data.kind == 'color_lookup') {
		var { name = '', size = 0, table = null, curve = null } = data;
		if (typeof name != 'string' || !Number.isInteger(size) || size < 0 || size > MAX_TABLE_SIZE
			|| (table !== null && (size < 2 || decode_bytes(table, size ** 3 * 3) == null))
			|| (curve !== null && decode_bytes(curve, 256 * 3) == null)) {
			return null;
		}
		return Object.assign(result, { name: name.slice(0, 200), size, table, curve });
	}

	//returns false if something is wrong
	var copy = (from, to) => Object.keys(to).every((key) => {
		var value = from[key];
		if (value === undefined) {
			return true;
		}
		var is_valid = typeof value == typeof to[key];
		if (key == 'stops') {
			is_valid = is_list(value, ([position, color]) => is_byte(position) && is_color(color));
		}
		else if (Array.isArray(to[key])) {
			is_valid = is_list(value, (point) => point.every(is_byte));
		}
		else if (typeof to[key] == 'object') {
			return value !== null && typeof value == 'object' && copy(value, to[key]);
		}
		else if (typeof to[key] == 'number') {
			is_valid = Number.isFinite(value);
		}
		else if (key == 'tint_color') {
			is_valid = is_color(value);
		}
		if (is_valid) {
			to[key] = Array.isArray(value) ? value.map((item) => [...item]) : value;
		}
		return is_valid;
	});
	return copy(data, result) ? result : null;
}

function clamp(value, min = 0, max = 1) {
	return value < min ? min : (value > max ? max : value);
}

function number(value, fallback) {
	value = parseFloat(value);
	return isNaN(value) ? fallback : value;
}

function levels_function(values) {
	values = values || {};
	var in_black = clamp(number(values.in_black, 0), 0, 254) / 255;
	var in_white = clamp(number(values.in_white, 255), in_black * 255 + 1, 255) / 255;
	var gamma = clamp(number(values.gamma, 1), 0.01, 10);
	var out_black = number(values.out_black, 0) / 255;
	var out_white = number(values.out_white, 255) / 255;
	return (x) => {
		var t = clamp((x - in_black) / (in_white - in_black));
		return clamp(out_black + Math.pow(t, 1 / gamma) * (out_white - out_black));
	};
}

/**
 * Curve through points, without overshoot between them (monotone cubic interpolation, Fritsch-Carlson).
 * Flat before first and after last point.
 *
 * @param {number[][]} points [input, output] 0-255
 * @returns {function} x => y, both 0-1
 */
export function curve_function(points) {
	var list = (points || []).map((point) => [point[0] / 255, point[1] / 255]).sort((a, b) => a[0] - b[0]);
	list = list.filter((point, i) => i == 0 || point[0] > list[i - 1][0]);
	if (list.length == 0) {
		return (x) => x;
	}
	var count = list.length;
	var slopes = [];
	for (var i = 0; i < count - 1; i++) {
		slopes.push((list[i + 1][1] - list[i][1]) / (list[i + 1][0] - list[i][0]));
	}
	var tangents = [];
	for (var i = 0; i < count; i++) {
		if (count == 1) {
			tangents.push(0);
		}
		else if (i == 0) {
			tangents.push(slopes[0]);
		}
		else if (i == count - 1) {
			tangents.push(slopes[count - 2]);
		}
		else {
			tangents.push(slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2);
		}
	}
	for (var i = 0; i < count - 1; i++) {
		if (slopes[i] == 0) {
			tangents[i] = 0;
			tangents[i + 1] = 0;
			continue;
		}
		var a = tangents[i] / slopes[i];
		var b = tangents[i + 1] / slopes[i];
		var length = Math.hypot(a, b);
		if (length > 3) {
			tangents[i] = 3 * a / length * slopes[i];
			tangents[i + 1] = 3 * b / length * slopes[i];
		}
	}
	return (x) => {
		if (x <= list[0][0]) {
			return clamp(list[0][1]);
		}
		if (x >= list[count - 1][0]) {
			return clamp(list[count - 1][1]);
		}
		var i = 0;
		while (x > list[i + 1][0]) {
			i++;
		}
		var width = list[i + 1][0] - list[i][0];
		var t = (x - list[i][0]) / width;
		var t2 = t * t;
		var t3 = t2 * t;
		return clamp((2 * t3 - 3 * t2 + 1) * list[i][1] + (t3 - 2 * t2 + t) * width * tangents[i]
			+ (3 * t2 - 2 * t3) * list[i + 1][1] + (t3 - t2) * width * tangents[i + 1]);
	};
}

/**
 * exposure is calculated in linear light
 */
function exposure_function(data) {
	var multiplier = Math.pow(2, number(data.exposure, 0));
	var offset = number(data.offset, 0);
	var gamma = clamp(number(data.gamma, 1), 0.01, 10);
	return (x) => {
		var linear = x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
		linear = Math.pow(clamp(linear * multiplier + offset), 1 / gamma);
		return clamp(linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055);
	};
}

/**
 * shadows, midtones and highlights overlap, each changes channel value by up to 70%
 */
function color_balance_function(data, channel) {
	var shadows = number(data['shadows_' + channel], 0) / 100;
	var midtones = number(data['midtones_' + channel], 0) / 100;
	var highlights = number(data['highlights_' + channel], 0) / 100;
	return (x) => {
		var low = clamp((x - 0.333) / -0.25 + 0.5);
		var high = clamp((x + 0.333 - 1) / 0.25 + 0.5);
		var middle = clamp((x - 0.333) / 0.25 + 0.5) * clamp((x + 0.333 - 1) / -0.25 + 0.5);
		return clamp(x + (shadows * low + midtones * middle + highlights * high) * 0.7);
	};
}

/**
 * smooth curve, black and white do not change. Legacy: all values are shifted and stretched around the middle.
 */
function brightness_contrast_function(data) {
	var brightness = clamp(number(data.brightness, 0), -150, 150);
	var contrast = clamp(number(data.contrast, 0), -100, 100);
	if (data.legacy === true) {
		var slope = contrast < 0 ? 1 + contrast / 100 : 1 / Math.max(1 - contrast / 100, 1 / 255);
		return (x) => clamp((x + brightness / 255 - 0.5) * slope + 0.5);
	}
	var points = [[0, 0], [64, 64 + brightness * 0.375 - contrast / 4], [128, 128 + brightness / 2],
		[192, 192 + brightness * 0.375 + contrast / 4], [255, 255]];
	return curve_function(points.map(([input, output]) => [input, clamp(output, 0, 255)]));
}

/**
 * @param {string} color #rrggbb
 * @returns {int[]} [r, g, b], black if color is not valid
 */
export function parse_hex(color) {
	var match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
	return match ? match.slice(1).map((value) => parseInt(value, 16)) : [0, 0, 0];
}

/**
 * @param {Array} stops of gradient_map, can be from any file
 * @returns {Array} new array of [position 0-255, '#rrggbb'], sorted, at least 2 (default ones if there are less)
 */
export function get_valid_stops(stops) {
	var list = (Array.isArray(stops) ? stops : [])
		.filter((stop) => Array.isArray(stop) && /^#[0-9a-f]{6}$/i.test(stop[1]))
		.map((stop) => [clamp(number(stop[0], 0), 0, 255), stop[1]])
		.sort((a, b) => a[0] - b[0]);
	return list.length >= 2 ? list : get_default_data('gradient_map').stops;
}

/**
 * colors of gradient
 *
 * @param {Array} stops [position 0-255, '#rrggbb'], in any order
 * @param {boolean} [reverse]
 * @returns {Uint8Array} 256 RGB colors
 */
export function get_gradient_colors(stops, reverse = false) {
	var result = new Uint8Array(256 * 3);
	var list = get_valid_stops(stops).map(([position, color]) => ({ position: position, color: parse_hex(color) }));
	for (var i = 0; i < 256; i++) {
		var after = list.findIndex((stop) => stop.position > i);
		var from = list[after == -1 ? list.length - 1 : Math.max(0, after - 1)];
		var to = after == -1 ? from : list[after];
		var t = from === to ? 0 : clamp((i - from.position) / (to.position - from.position));
		for (var c = 0; c < 3; c++) {
			result[(reverse ? 255 - i : i) * 3 + c] = Math.round(from.color[c] + (to.color[c] - from.color[c]) * t);
		}
	}
	return result;
}

/**
 * @param {string} text base64
 * @param {int} length expected count of bytes
 * @returns {Uint8Array|null} null if data is not valid (it can be from any file)
 */
export function decode_bytes(text, length) {
	if (typeof text != 'string') {
		return null;
	}
	try {
		var bytes = Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
		return bytes.length == length ? bytes : null;
	}
	catch {
		return null;
	}
}

/**
 * program.color of kinds that need more than one channel to calculate result
 *
 * @returns {object|null} {type, values, tint, absolute, table}, null if nothing changes
 */
function compile_color(data) {
	var type = data.kind;
	//4 values for each of INK_RANGES, all types use the same array
	var values = new Float32Array(INK_RANGES.length * 4);
	var result = { type: type, values: values, tint: null, absolute: false, table: null };
	var percent = (value) => number(value, 0) / 100;

	if (type == 'black_white') {
		HUE_RANGES.forEach((name, i) => {
			values[i * 4] = percent(data[name]);
		});
		if (data.tint === true) {
			result.tint = parse_hex(data.tint_color).map((value) => value / 255);
		}
		return result;
	}
	if (type == 'vibrance') {
		values.set([clamp(percent(data.vibrance), -1, 1), clamp(percent(data.saturation), -1, 1)]);
		return values[0] != 0 || values[1] != 0 ? result : null;
	}
	if (type == 'channel_mixer') {
		['red', 'green', 'blue'].forEach((name, i) => {
			var output = (data.monochrome === true ? data.gray : data[name]) || {};
			values.set([percent(output.red), percent(output.green), percent(output.blue), percent(output.constant)], i * 4);
		});
		var is_identity = values.every((value, i) => value == (i == 0 || i == 5 || i == 10 ? 1 : 0));
		return is_identity ? null : result;
	}
	if (type == 'selective_color') {
		INK_RANGES.forEach((name, i) => {
			var inks = data[name] || {};
			values.set(INKS.map((ink) => clamp(percent(inks[ink]), -1, 1)), i * 4);
		});
		result.absolute = data.absolute === true;
		return values.some((value) => value != 0) ? result : null;
	}
	if (type == 'gradient_map') {
		result.table = { size: 256, data: get_gradient_colors(data.stops, data.reverse === true) };
		return result;
	}
	//color_lookup
	result.table = get_lookup_table(data);
	return result.table != null ? result : null;
}

/**
 * @param {object} data color_lookup data
 * @returns {{size: int, data: Uint8Array}|null}
 */
export function get_lookup_table(data) {
	var size = data.size;
	if (!Number.isInteger(size) || size < 2 || size > MAX_TABLE_SIZE) {
		return null;
	}
	var table = decode_bytes(data.table, size * size * size * 3);
	return table != null ? { size: size, data: table } : null;
}

/**
 * values of hue_saturation sliders: hue 0-1 (full circle), saturation and lightness -1 - 1
 */
function hsl_values(values) {
	values = values || {};
	return {
		hue: number(values.hue, 0) / 360,
		saturation: clamp(number(values.saturation, 0) / 100, -1, 1),
		lightness: clamp(number(values.lightness, 0) / 100, -1, 1),
	};
}

/**
 * saturation slider -1 - 1 -> multiplier, up to 3 times more saturation
 */
function saturation_multiplier(value) {
	return value < 0 ? 1 + value : 1 + value * 2;
}

/**
 * how much color range changes color of this hue
 *
 * @param {number} hue 0-1, any number
 * @param {int} index of range in HUE_RANGES
 * @returns {number} 0-1
 */
export function hue_range_weight(hue, index) {
	var shifted = hue - index / 6 + 0.5;
	var distance = Math.abs(shifted - Math.floor(shifted) - 0.5); //0 - 0.5
	return clamp((0.125 - distance) * 12);
}

/**
 * turns adjustment data into program for shader and apply_adjustment()
 *
 * @param {object} data layer.data
 * @returns {{lut: Uint8Array, hsl: object|null, color: object|null, preserve_luminosity: boolean}|null} null if nothing changes.
 *     lut: 256 RGBA values (alpha not used). hsl: {colorize, hue, saturation, lightness, ranges}, ranges is null or
 *     Float32Array of [hue, saturation multiplier, lightness] for each of HUE_RANGES. color: see compile_color()
 */
export function compile_adjustment(data) {
	if (data == null) {
		return null;
	}
	var functions = [null, null, null];
	var hsl = null;
	var color = null;
	var preserve_luminosity = false;

	if (data.kind == 'levels' || data.kind == 'curves') {
		var create = data.kind == 'levels' ? levels_function : curve_function;
		var all = create(data.rgb);
		functions = ['red', 'green', 'blue'].map((channel) => {
			var one = create(data[channel]);
			return (x) => all(one(x));
		});
	}
	else if (data.kind == 'exposure') {
		functions.fill(exposure_function(data));
	}
	else if (data.kind == 'brightness_contrast') {
		functions.fill(brightness_contrast_function(data));
	}
	else if (data.kind == 'color_balance') {
		functions = ['red', 'green', 'blue'].map((channel) => color_balance_function(data, channel));
		preserve_luminosity = data.preserve_luminosity === true;
	}
	else if (data.kind == 'hue_saturation') {
		var { hue, saturation, lightness } = hsl_values(data);
		if (data.colorize === true) {
			//slider in the middle is 50% saturation
			hsl = { colorize: true, hue: hue - Math.floor(hue), saturation: (saturation + 1) / 2, lightness: lightness,
				ranges: null };
		}
		else {
			//[hue, saturation multiplier, lightness] of each range
			var ranges = new Float32Array(HUE_RANGES.length * 3);
			var has_ranges = false;
			HUE_RANGES.forEach((name, i) => {
				var values = hsl_values(data[name]);
				ranges.set([values.hue, saturation_multiplier(values.saturation), values.lightness], i * 3);
				has_ranges = has_ranges || values.hue != 0 || values.saturation != 0 || values.lightness != 0;
			});
			if (hue != 0 || saturation != 0 || lightness != 0 || has_ranges) {
				hsl = { colorize: false, hue: hue, saturation: saturation_multiplier(saturation), lightness: lightness,
					ranges: has_ranges ? ranges : null };
			}
		}
	}
	else if (COLOR_CHANGES.includes(data.kind)) {
		color = compile_color(data);
		var curve = data.kind == 'color_lookup' ? decode_bytes(data.curve, 256 * 3) : null;
		if (curve != null) {
			functions = [0, 1, 2].map((c) => (x) => curve[Math.round(x * 255) * 3 + c] / 255);
		}
	}

	var lut = new Uint8Array(256 * 4);
	var changed = hsl != null || color != null;
	for (var i = 0; i < 256; i++) {
		for (var c = 0; c < 3; c++) {
			var value = functions[c] ? Math.round(functions[c](i / 255) * 255) : i;
			lut[i * 4 + c] = value;
			if (value != i) {
				changed = true;
			}
		}
		lut[i * 4 + 3] = 255;
	}
	if (!changed) {
		return null;
	}
	return { lut: lut, hsl: hsl, color: color, preserve_luminosity: preserve_luminosity };
}

/**
 * multiplies alpha of pixels by alpha of mask (e.g. selection), colors stay exact
 *
 * @param {Uint8ClampedArray} pixels RGBA, changed
 * @param {Uint8ClampedArray} mask RGBA of same size, only alpha is used
 */
export function multiply_alpha(pixels, mask) {
	for (var i = 3; i < pixels.length; i += 4) {
		pixels[i] = pixels[i] * mask[i] / 255;
	}
}

/**
 * counts pixels by color value, weighted by alpha: half transparent pixel (antialiased edge, feathered selection)
 * counts as half. Transparent pixels are skipped.
 *
 * @param {Uint8ClampedArray} pixels RGBA
 * @param {Uint8Array} [lut] from compile_adjustment(): count colors after adjustment (only for kinds that need nothing
 *     more than lookup table: levels, curves, exposure)
 * @returns {{rgb: Float64Array, red: Float64Array, green: Float64Array, blue: Float64Array}} 256 counts, rgb = luminosity
 */
export function count_histogram(pixels, lut) {
	var result = {};
	for (let channel of CHANNELS) {
		result[channel] = new Float64Array(256);
	}
	var { rgb, red, green, blue } = result;
	for (var i = 0; i < pixels.length; i += 4) {
		var weight = pixels[i + 3] / 255;
		if (weight == 0) {
			continue;
		}
		var r = pixels[i];
		var g = pixels[i + 1];
		var b = pixels[i + 2];
		if (lut) {
			r = lut[r * 4];
			g = lut[g * 4 + 1];
			b = lut[b * 4 + 2];
		}
		red[r] += weight;
		green[g] += weight;
		blue[b] += weight;
		rgb[Math.round(r * 0.3 + g * 0.59 + b * 0.11)] += weight;
	}
	return result;
}

/**
 * total weight of pixels in histogram (count_histogram() result), 0 if all are transparent
 */
export function get_histogram_total(histogram) {
	return histogram.rgb.reduce((sum, value) => sum + value, 0);
}

/**
 * values of the darkest and of the brightest pixels, after ignoring clip part of them on each side
 *
 * @param {Float64Array} counts 256 counts
 * @param {number} clip
 * @returns {{low: number, high: number}|null} null if counts are empty
 */
function find_range(counts, clip) {
	var total = counts.reduce((sum, value) => sum + value, 0);
	if (total == 0) {
		return null;
	}
	var low = 0;
	for (var sum = counts[0]; sum <= total * clip; sum += counts[low]) {
		low++;
	}
	var high = 255;
	for (var sum = counts[255]; sum <= total * clip; sum += counts[high]) {
		high--;
	}
	return { low: low, high: high };
}

/**
 * input black and white of levels for range, contrast is increased by max_contrast times at most
 */
function stretch_range({ low, high }, max_contrast) {
	var range = high - low;
	var new_range = Math.max(range, 255 / max_contrast);
	if (new_range > range) {
		//free space is divided so that single color does not change
		low -= (new_range - range) * low / (255 - range);
	}
	return { in_black: low, in_white: low + new_range };
}

/**
 * mean brightness 0-1 of midtones after levels input range is stretched. Pixel weight is how much gamma can change
 * it: flat black or white areas (background) are not counted, otherwise they would pull gamma to its limit and only
 * midtones of subject would change. 0.5 if there are no midtones.
 */
function get_midtones_mean(counts, { in_black, in_white }) {
	var total = 0;
	var sum = 0;
	for (var i = 0; i < 256; i++) {
		var value = clamp((i - in_black) / (in_white - in_black));
		var weight = counts[i] * 4 * value * (1 - value);
		total += weight;
		sum += weight * value;
	}
	return total == 0 ? 0.5 : sum / total;
}

/**
 * returns levels that stretch image to full range, so image gets black and white
 *
 * @param {object} histogram from count_histogram()
 * @param {object} [options]
 * @param {boolean} [options.per_channel] each channel is stretched separately, so color cast is removed (Auto Adjust
 *     Colors). Otherwise all channels get same levels and colors keep their hue (Auto Contrast).
 * @param {number} [options.midtones] 0-1, how much mean brightness of midtones is moved to the middle (gamma), 0 - not
 *     changed. Less in images of low contrast, image of one color does not change. Dark images are made lighter more
 *     than light ones darker: light image (snow, white background) is usually light on purpose.
 * @param {number} [options.clip] part of the darkest and of the brightest pixels that is ignored
 * @param {number} [options.max_contrast] limit, so image of almost one color does not become noise
 * @returns {object} data of levels adjustment
 */
export function get_auto_levels(histogram, { per_channel = true, midtones = 0.5, clip = 0.001, max_contrast = 4 } = {}) {
	var data = get_default_data('levels');
	var channels = ['red', 'green', 'blue'];
	var ranges = channels.map((channel) => find_range(histogram[channel], clip));
	if (ranges.includes(null)) {
		//transparent pixels only
		return data;
	}

	//mean brightness of midtones after stretch, and contrast of image 0-1 (1 - stretch is not limited by max_contrast)
	var mean = 0;
	var contrast = 0;
	if (per_channel) {
		channels.forEach((channel, i) => {
			Object.assign(data[channel], stretch_range(ranges[i], max_contrast));
			var weight = [0.3, 0.59, 0.11][i];
			mean += weight * get_midtones_mean(histogram[channel], data[channel]);
			contrast += weight * (ranges[i].high - ranges[i].low);
		});
	}
	else {
		//common range of all channels, so no channel is clipped more than clip
		var range = {
			low: Math.min(...ranges.map((range) => range.low)),
			high: Math.max(...ranges.map((range) => range.high)),
		};
		//difference of channels is not contrast: limit depends on range of brightness, so one color does not change
		var brightness = find_range(histogram.rgb, clip);
		contrast = brightness.high - brightness.low;
		var limit = 1 + (max_contrast - 1) * clamp(contrast * max_contrast / 255);
		Object.assign(data.rgb, stretch_range(range, limit));
		mean = get_midtones_mean(histogram.rgb, data.rgb);
	}
	contrast = clamp(contrast * max_contrast / 255);

	if (midtones > 0 && contrast > 0) {
		//gamma that moves mean to the middle, only partly: dark photo can be dark on purpose
		mean = clamp(mean, 0.02, 0.98);
		var gamma = Math.pow(Math.log(mean) / Math.log(0.5), midtones * contrast);
		gamma = clamp(gamma, 0.8, 2);
		if (Math.abs(gamma - 1) >= 0.05) {
			data.rgb.gamma = Math.round(gamma * 100) / 100;
		}
	}
	return data;
}

//color functions, all colors are arrays of 3 values 0-1. Same functions are in shader.

function luminosity(c) {
	return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
}

function set_luminosity(c, target) {
	var d = target - luminosity(c);
	var r = [c[0] + d, c[1] + d, c[2] + d];
	var l = luminosity(r);
	var n = Math.min(r[0], r[1], r[2]);
	var x = Math.max(r[0], r[1], r[2]);
	if (n < 0) {
		r = r.map((v) => l + (v - l) * l / (l - n));
	}
	if (x > 1) {
		r = r.map((v) => l + (v - l) * (1 - l) / (x - l));
	}
	return r;
}

function color_saturation(c) {
	return Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
}

function set_saturation(c, s) {
	var n = Math.min(c[0], c[1], c[2]);
	var d = Math.max(c[0], c[1], c[2]) - n;
	return d > 0 ? c.map((v) => (v - n) * s / d) : [0, 0, 0];
}

function apply_hsl(c, hsl) {
	var r;
	if (hsl.colorize) {
		r = hsl_to_rgb(hsl.hue, hsl.saturation, luminosity(c));
	}
	else {
		var values = rgb_to_hsl(c[0], c[1], c[2]);
		//changes of color ranges, mixed by weight of this hue
		var hue = 0;
		var saturation = 1;
		var lightness = 0;
		if (hsl.ranges != null) {
			for (var i = 0; i < 6; i++) {
				var weight = hue_range_weight(values[0], i);
				hue += weight * hsl.ranges[i * 3];
				saturation += weight * (hsl.ranges[i * 3 + 1] - 1);
				lightness += weight * hsl.ranges[i * 3 + 2];
			}
			//grays have no hue
			lightness *= values[1];
		}
		r = hsl_to_rgb(values[0] + hue + hsl.hue, clamp(values[1] * saturation * hsl.saturation), values[2]);
		r = change_lightness(r, lightness);
	}
	return change_lightness(r, hsl.lightness);
}

/**
 * mixes color with white or black
 *
 * @param {number[]} c
 * @param {number} lightness -1 - 1
 */
function change_lightness(c, lightness) {
	if (lightness > 0) {
		return c.map((v) => v + (1 - v) * lightness);
	}
	return c.map((v) => v * (1 + lightness));
}

/**
 * how much color belongs to each of INK_RANGES (first 6 are HUE_RANGES)
 *
 * @param {number[]} c
 * @returns {number[]}
 */
function get_range_weights(c) {
	var [r, g, b] = c;
	var max = Math.max(r, g, b);
	var min = Math.min(r, g, b);
	var middle = Math.max(Math.min(r, g), Math.min(Math.max(r, g), b));
	var high = max - middle;
	var low = middle - min;
	return [
		r == max ? high : 0,
		b == min ? low : 0,
		g == max ? high : 0,
		r == min ? low : 0,
		b == max ? high : 0,
		g == min ? low : 0,
		clamp(min * 2 - 1),
		clamp(1 - Math.abs(max - 0.5) - Math.abs(min - 0.5)),
		clamp(1 - max * 2),
	];
}

/**
 * color from table, interpolated between 4 nearest colors (tetrahedral interpolation: grays stay neutral)
 *
 * @param {{size: int, data: Uint8Array}} table
 * @param {number[]} c
 * @returns {number[]}
 */
export function sample_table(table, c) {
	var { size, data } = table;
	var position = c.map((v) => clamp(v) * (size - 1));
	var cell = position.map((v) => Math.min(Math.floor(v), size - 2));
	var part = position.map((v, i) => v - cell[i]);
	var max = Math.max(...part);
	var min = Math.min(...part);
	var middle = Math.max(Math.min(part[0], part[1]), Math.min(Math.max(part[0], part[1]), part[2]));
	//if parts are equal, weight of wrong corner is 0
	var corners = [
		[[0, 0, 0], 1 - max],
		[part.map((v) => v == max ? 1 : 0), max - middle],
		[part.map((v) => v == min ? 0 : 1), middle - min],
		[[1, 1, 1], min],
	];
	var result = [0, 0, 0];
	for (var [corner, weight] of corners) {
		var index = (cell[0] + corner[0] + (cell[1] + corner[1] + (cell[2] + corner[2]) * size) * size) * 3;
		for (var i = 0; i < 3; i++) {
			result[i] += data[index + i] / 255 * weight;
		}
	}
	return result;
}

/**
 * @param {number[]} c
 * @param {object} color program.color
 * @returns {number[]}
 */
function change_color(c, { type, values, tint, absolute, table }) {
	if (type == 'vibrance') {
		//less saturated colors change more
		var strength = values[0] * (1 - color_saturation(c));
		var multiplier = (1 + (strength > 0 ? strength * 1.5 : strength)) * (1 + values[1]);
		var l = luminosity(c);
		return set_luminosity(c.map((v) => l + (v - l) * multiplier), l);
	}
	if (type == 'channel_mixer') {
		return [0, 4, 8].map((i) => clamp(c[0] * values[i] + c[1] * values[i + 1] + c[2] * values[i + 2] + values[i + 3]));
	}
	if (type == 'gradient_map') {
		var position = clamp(luminosity(c)) * 255;
		var index = Math.min(Math.floor(position), 254);
		return [0, 1, 2].map((i) => {
			var from = table.data[index * 3 + i];
			return (from + (table.data[index * 3 + 3 + i] - from) * (position - index)) / 255;
		});
	}
	if (type == 'color_lookup') {
		return sample_table(table, c);
	}
	var weights = get_range_weights(c);
	if (type == 'black_white') {
		var gray = Math.min(...c);
		for (var i = 0; i < 6; i++) {
			gray += weights[i] * values[i * 4];
		}
		gray = clamp(gray);
		return tint != null ? set_luminosity(tint, gray) : [gray, gray, gray];
	}
	//selective_color
	return c.map((v, k) => {
		var sum = v;
		for (var i = 0; i < 9; i++) {
			var ink = values[i * 4 + k];
			var change = (-1 - ink) * values[i * 4 + 3] - ink;
			if (!absolute) {
				//percents of ink that color already has
				change *= 1 - v;
			}
			sum += clamp(change, -v, 1 - v) * weights[i];
		}
		return clamp(sum);
	});
}

function blend_channel(mode, b, s) {
	switch (mode) {
		case 'multiply': return b * s;
		case 'screen': return b + s - b * s;
		case 'overlay': return blend_channel('hard-light', s, b);
		case 'darken': return Math.min(b, s);
		case 'lighten': return Math.max(b, s);
		case 'color-dodge': return b <= 0 ? 0 : (s >= 1 ? 1 : Math.min(1, b / (1 - s)));
		case 'color-burn': return b >= 1 ? 1 : (s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s));
		case 'hard-light': return s <= 0.5 ? b * 2 * s : b + (2 * s - 1) - b * (2 * s - 1);
		case 'soft-light':
			if (s <= 0.5) {
				return b - (1 - 2 * s) * b * (1 - b);
			}
			return b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b);
		case 'difference': return Math.abs(b - s);
		case 'exclusion': return b + s - 2 * b * s;
		case 'lighter': return Math.min(1, b + s);
		case 'linear-burn': return Math.max(0, b + s - 1);
		case 'vivid-light': return s <= 0.5 ? blend_channel('color-burn', b, 2 * s) : blend_channel('color-dodge', b, 2 * s - 1);
		case 'linear-light': return clamp(b + 2 * s - 1);
		case 'pin-light': return s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1);
		//sum of 8 bit values is exactly 1 or at least 1 / 255 less, 0.998 is for float precision
		case 'hard-mix': return b + s > 0.998 ? 1 : 0;
		case 'subtract': return Math.max(0, b - s);
		case 'divide': return s <= 0 ? 1 : Math.min(1, b / s);
		default: return s;
	}
}

function blend(mode, b, s) {
	switch (mode) {
		case 'hue': return set_luminosity(set_saturation(s, color_saturation(b)), luminosity(b));
		case 'saturation': return set_luminosity(set_saturation(b, color_saturation(s)), luminosity(b));
		case 'color': return set_luminosity(s, luminosity(b));
		case 'luminosity': return set_luminosity(b, luminosity(s));
		default: return [0, 1, 2].map((i) => blend_channel(mode, b[i], s[i]));
	}
}

/**
 * applies adjustment to pixels in place. Alpha does not change.
 *
 * @param {Uint8ClampedArray} pixels RGBA
 * @param {object} program from compile_adjustment()
 * @param {object} [options]
 * @param {number} [options.opacity] 0-1
 * @param {string} [options.mode] one of BLEND_MODES
 * @param {Uint8ClampedArray} [options.mask] RGBA, alpha = strength of adjustment
 * @param {boolean} [options.mask_color] new color is color of mask, not result of adjustment
 */
export function apply_adjustment(pixels, program, options = {}) {
	var opacity = options.opacity == null ? 1 : options.opacity;
	var mode = BLEND_MODES.includes(options.mode) ? options.mode : 'source-over';
	var mask = options.mask;
	var lut = program.lut;
	var mask_color = mask != null && options.mask_color === true;
	var only_lut = program.hsl == null && program.color == null && !program.preserve_luminosity && mode == 'source-over' && !mask_color;

	for (var i = 0; i < pixels.length; i += 4) {
		var strength = mask ? opacity * mask[i + 3] / 255 : opacity;
		if (pixels[i + 3] == 0 || strength == 0) {
			continue;
		}
		if (only_lut) {
			for (var c = 0; c < 3; c++) {
				pixels[i + c] += (lut[pixels[i + c] * 4 + c] - pixels[i + c]) * strength;
			}
			continue;
		}
		var old = [pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255];
		var color = [lut[pixels[i] * 4] / 255, lut[pixels[i + 1] * 4 + 1] / 255, lut[pixels[i + 2] * 4 + 2] / 255];
		if (program.hsl != null) {
			color = apply_hsl(color, program.hsl);
		}
		if (program.color != null) {
			color = change_color(color, program.color);
		}
		if (program.preserve_luminosity) {
			color = set_luminosity(color, luminosity(old));
		}
		if (mask_color) {
			color = [mask[i] / 255, mask[i + 1] / 255, mask[i + 2] / 255];
		}
		if (mode != 'source-over') {
			color = blend(mode, old, color);
		}
		for (var c = 0; c < 3; c++) {
			pixels[i + c] = (old[c] + (color[c] - old[c]) * strength) * 255;
		}
	}
}
