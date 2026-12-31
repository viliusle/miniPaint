/*
 * PSD files: conversion of values between ag-psd objects and miniPaint layers, in both directions, without app state
 * and DOM: blend modes, colors, adjustment layers, layer styles and drop shadow.
 *
 * Functions that read PSD call warn(text) when something can not be opened exactly as it was. Texts are fixed strings
 * and never contain data from file.
 */

import { PASS_THROUGH } from './../layer-groups.js';
import { CHANNELS, HUE_RANGES, INK_RANGES, INKS, get_default_data, get_valid_stops } from './../adjustments.js';
import { parse_cube, create_cube } from './../cube-lut.js';
import { GRADIENT_STYLES, get_valid_params, merge_stops, get_bounds_line, get_bounds_settings, get_layer_box,
	get_layer_line } from './../gradient.js';

//PSD blend mode => composition. Modes without exact match are replaced with similar one.
const BLEND_MODES = {
	'pass through': PASS_THROUGH,
	'normal': 'source-over',
	'darken': 'darken',
	'multiply': 'multiply',
	'color burn': 'color-burn',
	'linear burn': 'linear-burn',
	'lighten': 'lighten',
	'screen': 'screen',
	'color dodge': 'color-dodge',
	'linear dodge': 'lighter',
	'overlay': 'overlay',
	'soft light': 'soft-light',
	'hard light': 'hard-light',
	'vivid light': 'vivid-light',
	'linear light': 'linear-light',
	'pin light': 'pin-light',
	'hard mix': 'hard-mix',
	'difference': 'difference',
	'exclusion': 'exclusion',
	'subtract': 'subtract',
	'divide': 'divide',
	'hue': 'hue',
	'saturation': 'saturation',
	'color': 'color',
	'luminosity': 'luminosity',
};
const SIMILAR_BLEND_MODES = {
	'dissolve': 'source-over',
	'darker color': 'darken',
	'lighter color': 'lighten',
};
const COMPOSITIONS = Object.fromEntries(Object.entries(BLEND_MODES).map(([mode, composition]) => [composition, mode]));

const TONES = ['shadows', 'midtones', 'highlights'];
const INK_KEYS = { cyan: 'c', magenta: 'm', yellow: 'y', black: 'k' };
const BALANCE_KEYS = { red: 'cyanRed', green: 'magentaGreen', blue: 'yellowBlue' };

/**
 * @param {string} mode PSD blend mode
 * @param {function} warn
 * @returns {string} composition
 */
export function composition_from_psd(mode, warn) {
	if (mode == null || BLEND_MODES[mode]) {
		return BLEND_MODES[mode || 'normal'];
	}
	warn('some blend modes');
	return SIMILAR_BLEND_MODES[mode] || 'source-over';
}

/**
 * @param {string} composition
 * @param {function} warn
 * @returns {string} PSD blend mode
 */
export function composition_to_psd(composition, warn) {
	if (composition == null || COMPOSITIONS[composition]) {
		return COMPOSITIONS[composition || 'source-over'];
	}
	warn('some compositions');
	return 'normal';
}

function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}

function hex(value) {
	return Math.round(clamp(value || 0, 0, 255)).toString(16).padStart(2, '0');
}

/**
 * @param {object} color any color of ag-psd: RGB, float RGB, HSB, CMYK or grayscale. Others (LAB) become black.
 * @param {number} [opacity] 0-1, if less than 1, result has alpha
 * @returns {string} #rrggbb or #rrggbbaa
 */
export function color_from_psd(color, opacity = 1) {
	var rgb = [0, 0, 0];
	color = color || {};
	if ('r' in color) {
		rgb = [color.r, color.g, color.b];
	}
	else if ('fr' in color) {
		rgb = [color.fr * 255, color.fg * 255, color.fb * 255];
	}
	else if ('h' in color) {
		rgb = [5, 3, 1].map((shift) => {
			var k = (shift + color.h * 6) % 6;
			return 255 * color.b * (1 - color.s * clamp(Math.min(k, 4 - k), 0, 1));
		});
	}
	else if ('c' in color) {
		rgb = [color.c, color.m, color.y].map((ink) => 255 * (1 - ink / 255) * (1 - color.k / 255));
	}
	else if ('k' in color) {
		rgb = [color.k, color.k, color.k];
	}
	return '#' + rgb.map(hex).join('') + (opacity < 1 ? hex(opacity * 255) : '');
}

/**
 * @param {string} color #rgb, #rrggbb or #rrggbbaa
 * @returns {{r: int, g: int, b: int, alpha: number}} alpha is 0-1
 */
export function parse_color(color) {
	var value = String(color || '').replace('#', '');
	if (value.length == 3) {
		value = value.replace(/./g, '$&$&');
	}
	if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
		value = '000000';
	}
	var [r, g, b, a] = value.match(/../g).map((part) => parseInt(part, 16));
	return { r: r, g: g, b: b, alpha: a == null ? 1 : a / 255 };
}

export function color_to_psd(color) {
	var { r, g, b } = parse_color(color);
	return { r: r, g: g, b: b };
}

//adjustment layers

//hue limits of color ranges in Photoshop: start of fall-off, start and end of range, end of fall-off. Same ranges are
//in libs/adjustments.js.
const PSD_HUE_RANGES = [[315, 345, 15, 45], [15, 45, 75, 105], [75, 105, 135, 165], [135, 165, 195, 225],
	[195, 225, 255, 285], [255, 285, 315, 345]];

/**
 * @param {object} adjustment
 * @param {function} warn
 * @returns {object|null} layer.data of adjustment layer, null if there is no such adjustment in miniPaint
 */
export function adjustment_from_psd(adjustment, warn) {
	var type = adjustment.type;
	var data;

	if (type == 'levels') {
		data = get_default_data('levels');
		CHANNELS.forEach((name, i) => {
			var channel = adjustment.channels && adjustment.channels[i];
			if (channel) {
				data[name] = {
					in_black: channel.shadowInput,
					gamma: channel.midtoneInput,
					in_white: channel.highlightInput,
					out_black: channel.shadowOutput,
					out_white: channel.highlightOutput,
				};
			}
		});
		return data;
	}
	if (type == 'curves') {
		data = get_default_data('curves');
		CHANNELS.forEach((name, i) => {
			var points = adjustment.channels && adjustment.channels[i];
			var values = adjustment.values && adjustment.values[i];
			if (points && points.length > 0) {
				data[name] = points.map((point) => [point.input, point.output]);
			}
			else if (values && values.length == 256) {
				//drawn with pencil
				data[name] = [];
				for (var x = 0; x < 256; x += 15) {
					data[name].push([x, values[x]]);
				}
				warn('curves drawn with pencil');
			}
		});
		return data;
	}
	if (type == 'invert') {
		data = get_default_data('curves');
		data.rgb = [[0, 255], [255, 0]];
		return data;
	}
	if (type == 'hue/saturation') {
		data = get_default_data('hue_saturation');
		if (adjustment.colorize) {
			var values = adjustment.colorization || { hue: 0, saturation: 0, lightness: 0 };
			return Object.assign(data, {
				colorize: true,
				hue: values.hue > 180 ? values.hue - 360 : values.hue,
				saturation: values.saturation * 2 - 100, //middle of slider is 50%
				lightness: values.lightness,
			});
		}
		var custom = false;
		HUE_RANGES.forEach((name, i) => {
			var range = adjustment[name];
			if (!range || !(range.hue || range.saturation || range.lightness)) {
				return;
			}
			data[name] = { hue: range.hue || 0, saturation: range.saturation || 0, lightness: range.lightness || 0 };
			custom = custom || ['a', 'b', 'c', 'd'].some((key, k) => range[key] !== PSD_HUE_RANGES[i][k]);
		});
		if (custom) {
			warn('changed hue limits of color ranges in Hue / Saturation');
		}
		return Object.assign(data, adjustment.master);
	}
	if (type == 'exposure') {
		return Object.assign(get_default_data('exposure'), {
			exposure: round(adjustment.exposure || 0),
			offset: round(adjustment.offset || 0),
			gamma: round(adjustment.gamma || 1),
		});
	}
	if (type == 'color balance') {
		data = get_default_data('color_balance');
		for (let tone of TONES) {
			for (let channel in BALANCE_KEYS) {
				data[tone + '_' + channel] = (adjustment[tone] && adjustment[tone][BALANCE_KEYS[channel]]) || 0;
			}
		}
		data.preserve_luminosity = adjustment.preserveLuminosity !== false;
		return data;
	}
	if (type == 'black & white') {
		data = get_default_data('black_white');
		for (let name of HUE_RANGES) {
			data[name] = adjustment[name] || 0;
		}
		data.tint = adjustment.useTint === true;
		if (adjustment.tintColor) {
			data.tint_color = color_from_psd(adjustment.tintColor);
		}
		return data;
	}
	if (type == 'brightness/contrast') {
		return Object.assign(get_default_data('brightness_contrast'), {
			brightness: adjustment.brightness || 0,
			contrast: adjustment.contrast || 0,
			legacy: adjustment.useLegacy === true,
		});
	}
	if (type == 'vibrance') {
		return Object.assign(get_default_data('vibrance'), {
			vibrance: adjustment.vibrance || 0,
			saturation: adjustment.saturation || 0,
		});
	}
	if (type == 'channel mixer') {
		data = get_default_data('channel_mixer');
		for (let name of ['red', 'green', 'blue', 'gray']) {
			if (adjustment[name]) {
				let { red, green, blue, constant } = adjustment[name];
				data[name] = { red, green, blue, constant };
			}
		}
		data.monochrome = adjustment.monochrome === true;
		return data;
	}
	if (type == 'selective color') {
		data = get_default_data('selective_color');
		for (let name of INK_RANGES) {
			for (let ink of INKS) {
				data[name][ink] = (adjustment[name] && adjustment[name][INK_KEYS[ink]]) || 0;
			}
		}
		data.absolute = adjustment.mode == 'absolute';
		return data;
	}
	if (type == 'gradient map') {
		return gradient_map_from_psd(adjustment, warn);
	}
	if (type == 'color lookup' && adjustment.lut3DFileData && adjustment.lutFormat == 'cube') {
		try {
			data = Object.assign(get_default_data('color_lookup'), parse_cube(new TextDecoder().decode(adjustment.lut3DFileData)));
			data.name = String(adjustment.name || adjustment.lut3DFileName || data.name).replace(/\.cube$/i, '');
			return data;
		}
		catch {
			//skipped, with warning
		}
	}
	warn('some adjustment layers (skipped)');
	return null;
}

function gradient_map_from_psd(adjustment, warn) {
	var data = get_default_data('gradient_map');
	data.reverse = adjustment.reverse === true;
	var stops = (adjustment.colorStops || []).slice().sort((a, b) => a.location - b.location);
	if (adjustment.gradientType == 'noise' || stops.length == 0) {
		warn('noise gradients');
		return data;
	}
	if ((adjustment.opacityStops || []).some((stop) => stop.opacity < 1)) {
		warn('transparent colors of Gradient Map');
	}
	data.stops = [];
	stops.forEach((stop, i) => {
		var color = color_from_psd(stop.color);
		data.stops.push([Math.round(stop.location * 255), color]);
		//middle color is not in the middle: it becomes one more stop
		var next = stops[i + 1];
		var midpoint = stop.midpoint == null ? 0.5 : stop.midpoint;
		if (next && Math.abs(midpoint - 0.5) > 0.01) {
			var from = parse_color(color);
			var to = parse_color(color_from_psd(next.color));
			data.stops.push([
				Math.round((stop.location + (next.location - stop.location) * midpoint) * 255),
				color_from_psd({ r: (from.r + to.r) / 2, g: (from.g + to.g) / 2, b: (from.b + to.b) / 2 }),
			]);
		}
	});
	if (data.stops.length == 1) {
		data.stops.push([255, data.stops[0][1]]);
	}
	return data;
}

//values are stored as 32 bit floats
function round(value) {
	return Math.round(value * 10000) / 10000;
}

/**
 * @param {object} data layer.data of adjustment layer
 * @param {function} warn
 * @returns {object}
 */
export function adjustment_to_psd(data, warn) {
	if (data.kind == 'levels') {
		return {
			type: 'levels',
			channels: CHANNELS.map((name) => {
				var channel = Object.assign({}, get_default_data('levels')[name], data[name]);
				return {
					shadowInput: Math.round(channel.in_black),
					midtoneInput: Number(channel.gamma),
					highlightInput: Math.round(channel.in_white),
					shadowOutput: Math.round(channel.out_black),
					highlightOutput: Math.round(channel.out_white),
				};
			}),
		};
	}
	if (data.kind == 'curves') {
		return {
			type: 'curves',
			channels: CHANNELS.map((name) => (data[name] || [[0, 0], [255, 255]])
				.map((point) => ({ input: Math.round(point[0]), output: Math.round(point[1]) }))),
		};
	}
	if (data.kind == 'hue_saturation') {
		var values = { hue: data.hue || 0, saturation: data.saturation || 0, lightness: data.lightness || 0 };
		if (data.colorize !== true) {
			var result = { type: 'hue/saturation', colorize: false, master: values };
			HUE_RANGES.forEach((name, i) => {
				var range = data[name] || {};
				var [a, b, c, d] = PSD_HUE_RANGES[i];
				result[name] = { a: a, b: b, c: c, d: d, hue: range.hue || 0, saturation: range.saturation || 0,
					lightness: range.lightness || 0 };
			});
			return result;
		}
		return {
			type: 'hue/saturation',
			colorize: true,
			colorization: {
				hue: values.hue < 0 ? values.hue + 360 : values.hue,
				saturation: (values.saturation + 100) / 2,
				lightness: values.lightness,
			},
		};
	}
	if (data.kind == 'exposure') {
		return {
			type: 'exposure',
			exposure: Number(data.exposure) || 0,
			offset: Number(data.offset) || 0,
			gamma: Number(data.gamma) || 1,
		};
	}
	if (data.kind == 'color_balance') {
		var result = { type: 'color balance', preserveLuminosity: data.preserve_luminosity === true };
		for (let tone of TONES) {
			result[tone] = {};
			for (let channel in BALANCE_KEYS) {
				result[tone][BALANCE_KEYS[channel]] = Math.round(data[tone + '_' + channel] || 0);
			}
		}
		return result;
	}
	var get_integer = (value) => Math.round(Number(value) || 0);
	if (data.kind == 'brightness_contrast') {
		var contrast = get_integer(data.contrast);
		if (data.legacy !== true && contrast < -50) {
			//limit of Photoshop
			warn('low contrast of Brightness / Contrast');
			contrast = -50;
		}
		return { type: 'brightness/contrast', brightness: get_integer(data.brightness), contrast: contrast,
			useLegacy: data.legacy === true };
	}
	if (data.kind == 'vibrance') {
		return { type: 'vibrance', vibrance: get_integer(data.vibrance), saturation: get_integer(data.saturation) };
	}
	if (data.kind == 'black_white') {
		var result = { type: 'black & white', useTint: data.tint === true, tintColor: color_to_psd(data.tint_color) };
		for (let name of HUE_RANGES) {
			result[name] = get_integer(data[name]);
		}
		return result;
	}
	if (data.kind == 'channel_mixer') {
		var result = { type: 'channel mixer', monochrome: data.monochrome === true };
		for (let name of ['red', 'green', 'blue', 'gray']) {
			var output = data[name] || {};
			result[name] = { red: get_integer(output.red), green: get_integer(output.green), blue: get_integer(output.blue),
				constant: get_integer(output.constant) };
		}
		return result;
	}
	if (data.kind == 'selective_color') {
		var result = { type: 'selective color', mode: data.absolute === true ? 'absolute' : 'relative' };
		for (let name of INK_RANGES) {
			result[name] = {};
			for (let ink of INKS) {
				result[name][INK_KEYS[ink]] = get_integer(data[name] && data[name][ink]);
			}
		}
		return result;
	}
	if (data.kind == 'gradient_map') {
		return {
			type: 'gradient map',
			name: 'Custom',
			gradientType: 'solid',
			reverse: data.reverse === true,
			dither: false,
			smoothness: 0, //linear
			colorStops: get_valid_stops(data.stops).map(([position, color]) => ({ color: color_to_psd(color), location: position / 255, midpoint: 0.5 })),
			opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }],
		};
	}
	if (data.kind == 'color_lookup') {
		var name = String(data.name || 'LUT');
		return {
			type: 'color lookup',
			lookupType: '3dlut',
			name: name,
			dither: false,
			lutFormat: 'cube',
			lut3DFileData: new TextEncoder().encode(create_cube(data)),
			lut3DFileName: name + '.cube',
		};
	}
	throw new Error('Unknown adjustment: ' + data.kind);
}

//gradient fill layers

//scale that Photoshop can use
const MIN_GRADIENT_SCALE = 0.01;
const MAX_GRADIENT_SCALE = 10;

/**
 * adds stops in places where middle value is not in the middle
 *
 * @param {object[]} stops of PSD, with location and midpoint
 * @param {function} get_stop function(stop) returns gradient stop
 * @param {function} get_middle function(a, b) returns gradient stop with average value
 */
function get_stops_with_midpoints(stops, get_stop, get_middle) {
	stops = stops.slice().sort((a, b) => a.location - b.location);
	return stops.flatMap((stop, i) => {
		var next = stops[i + 1];
		var midpoint = stop.midpoint == null ? 0.5 : stop.midpoint;
		if (!next || Math.abs(midpoint - 0.5) <= 0.01) {
			return [get_stop(stop)];
		}
		var middle = get_middle(get_stop(stop), get_stop(next));
		middle[0] = round(stop.location + (next.location - stop.location) * midpoint);
		return [get_stop(stop), middle];
	});
}

/**
 * @param {object} fill vectorFill of PSD layer, type is solid or noise
 * @param {{x, y, width, height}} bounds area that gradient is aligned to
 * @param {function} warn
 * @returns {object} settings of gradient layer
 */
export function gradient_from_psd(fill, bounds, warn) {
	var colors = [];
	var opacity = [];
	if (fill.type == 'solid') {
		colors = get_stops_with_midpoints(fill.colorStops || [], (stop) => [round(stop.location), color_from_psd(stop.color), 100],
			(a, b) => {
				var from = parse_color(a[1]);
				var to = parse_color(b[1]);
				return [0, color_from_psd({ r: (from.r + to.r) / 2, g: (from.g + to.g) / 2, b: (from.b + to.b) / 2 }), 100];
			});
		opacity = get_stops_with_midpoints(fill.opacityStops || [], (stop) => [round(stop.location), '#000000', to_percent(stop.opacity)],
			(a, b) => [0, '#000000', (a[2] + b[2]) / 2]);
	}
	if (colors.length == 0) {
		//random colors: only their range is used
		warn('noise gradients');
		var is_rgb = fill.type == 'noise' && (fill.colorModel == null || fill.colorModel == 'rgb') && fill.min && fill.max;
		colors = [is_rgb ? fill.min : [0, 0, 0], is_rgb ? fill.max : [1, 1, 1]]
			.map(([r, g, b], i) => [i, color_from_psd({ r: r * 255, g: g * 255, b: b * 255 }), 100]);
	}
	if (opacity.length == 0) {
		opacity = [[0, '#000000', 100]];
	}
	if (['perceptual', 'linear'].includes(fill.interpolationMethod) || (fill.aspectRatio != null && fill.aspectRatio != 1)) {
		warn('some settings of gradient fill layers');
	}
	var style = GRADIENT_STYLES.includes(fill.style) ? fill.style : 'linear';
	var offset = fill.offset || { x: 0, y: 0 };
	var line = get_bounds_line(style, bounds, fill.angle == null ? 90 : fill.angle, fill.scale > 0 ? fill.scale : 1,
		{ x: offset.x || 0, y: offset.y || 0 });
	return {
		type: 'gradient',
		render_function: ['gradient', 'render'],
		is_vector: true,
		color: null,
		rotate: null,
		params: { stops: merge_stops(colors, opacity), style: style, reverse: fill.reverse === true, radial_power: 0 },
		data: { center_x: line.from.x, center_y: line.from.y },
		...get_layer_box(style, line.from, line.to),
	};
}

/**
 * @param {object} layer gradient layer
 * @param {{x, y, width, height}} bounds document
 * @returns {object|null} vectorFill of PSD layer, null if Photoshop can not have such gradient
 */
export function gradient_to_psd(layer, bounds) {
	var params = get_valid_params(layer.params);
	var line = get_layer_line({ ...layer, params });
	var settings = get_bounds_settings(params.style, bounds, line);
	if (settings == null || !(settings.scale >= MIN_GRADIENT_SCALE && settings.scale <= MAX_GRADIENT_SCALE)) {
		return null;
	}
	var { stops, reverse } = params;
	if (line.inner > 0) {
		//solid center becomes part of gradient
		var get_position = (position) => reverse ? position * (1 - line.inner) : line.inner + position * (1 - line.inner);
		stops = stops.map(([position, ...color]) => [get_position(position), ...color]);
	}
	return {
		type: 'solid',
		name: 'Custom',
		smoothness: 0, //linear
		style: params.style,
		angle: settings.angle,
		scale: settings.scale,
		offset: settings.offset,
		reverse: reverse,
		dither: false,
		align: false,
		colorStops: stops.map(([position, color]) => ({ color: color_to_psd(color), location: position, midpoint: 0.5 })),
		opacityStops: stops.map(([position, , opacity]) => ({ opacity: opacity / 100, location: position, midpoint: 0.5 })),
	};
}

//layer styles

function pixels(value) {
	return { units: 'Pixels', value: value };
}

function get_size(value) {
	return value ? round(value.value) : 0;
}

function to_percent(value) {
	return Math.round((value == null ? 1 : value) * 100);
}

/**
 * @param {object|null} effects
 * @param {{angle: number|null, altitude: number|null}} global_light angle of light of document
 * @param {function} warn
 * @returns {{styles: object|null, filters: object[]}} for layer
 */
export function effects_from_psd(effects, global_light, warn) {
	var result = { styles: null, filters: [] };
	if (effects == null || effects.disabled) {
		return result;
	}
	//stroke, fill, gradient and shadows can be added many times
	var get_enabled = (list) => {
		list = [].concat(list || []).filter((effect) => effect.enabled);
		if (list.length > 1) {
			warn('several layer effects of the same type');
		}
		return list[0];
	};
	var get_angle = (effect) => effect.useGlobalLight && global_light.angle != null ? global_light.angle : (effect.angle || 0);
	var styles = {};

	var shadow = get_enabled(effects.dropShadow);
	if (shadow) {
		//it is drawn in normal mode, multiply is the same for black
		if (shadow.blendMode && !['normal', 'multiply'].includes(shadow.blendMode)) {
			warn('drop shadow settings');
		}
		styles.drop_shadow = {
			color: color_from_psd(shadow.color),
			opacity: to_percent(shadow.opacity),
			angle: round(get_angle(shadow)),
			distance: get_size(shadow.distance),
			spread: get_size(shadow.choke),
			size: get_size(shadow.size),
		};
	}
	var inner_shadow = get_enabled(effects.innerShadow);
	if (inner_shadow) {
		styles.inner_shadow = {
			color: color_from_psd(inner_shadow.color),
			composition: composition_from_psd(inner_shadow.blendMode, warn),
			opacity: to_percent(inner_shadow.opacity),
			angle: round(get_angle(inner_shadow)),
			distance: get_size(inner_shadow.distance),
			choke: get_size(inner_shadow.choke),
			size: get_size(inner_shadow.size),
		};
	}
	var glow = get_enabled(effects.outerGlow);
	if (glow) {
		//screen is default, it looks like normal mode on dark background
		if (glow.gradient || !['normal', 'screen', undefined].includes(glow.blendMode)) {
			warn('outer glow settings');
		}
		styles.outer_glow = {
			size: get_size(glow.size),
			spread: get_size(glow.choke),
			color: color_from_psd(glow.color),
			opacity: to_percent(glow.opacity),
		};
	}
	var inner_glow = get_enabled(effects.innerGlow);
	if (inner_glow) {
		if (inner_glow.gradient) {
			warn('inner glow settings');
		}
		styles.inner_glow = {
			color: color_from_psd(inner_glow.color),
			composition: composition_from_psd(inner_glow.blendMode, warn),
			opacity: to_percent(inner_glow.opacity),
			source: inner_glow.source == 'center' ? 'center' : 'edge',
			choke: get_size(inner_glow.choke),
			size: get_size(inner_glow.size),
		};
	}
	var bevel = get_enabled(effects.bevel);
	if (bevel) {
		var bevel_style = { 'inner bevel': 'inner', 'outer bevel': 'outer', 'emboss': 'emboss', 'pillow emboss': 'pillow' }[bevel.style || 'inner bevel'];
		if (bevel_style == null || (bevel.technique && bevel.technique != 'smooth') || bevel.useTexture) {
			warn('bevel and emboss settings');
		}
		styles.bevel = {
			style: bevel_style || 'inner',
			depth: Math.round((bevel.strength == null ? 1 : bevel.strength) * 100),
			direction: bevel.direction == 'down' ? 'down' : 'up',
			size: get_size(bevel.size),
			soften: get_size(bevel.soften),
			angle: round(get_angle(bevel)),
			altitude: round(bevel.useGlobalLight && global_light.altitude != null ? global_light.altitude
				: (bevel.altitude == null ? 30 : bevel.altitude)),
			highlight_color: color_from_psd(bevel.highlightColor),
			highlight_composition: composition_from_psd(bevel.highlightBlendMode || 'screen', warn),
			highlight_opacity: to_percent(bevel.highlightOpacity),
			shadow_color: color_from_psd(bevel.shadowColor),
			shadow_composition: composition_from_psd(bevel.shadowBlendMode || 'multiply', warn),
			shadow_opacity: to_percent(bevel.shadowOpacity),
		};
	}
	var stroke = get_enabled(effects.stroke);
	if (stroke) {
		if ((stroke.fillType && stroke.fillType != 'color') || (stroke.blendMode && stroke.blendMode != 'normal')) {
			warn('stroke settings');
		}
		styles.stroke = {
			size: get_size(stroke.size),
			position: stroke.position || 'outside',
			color: color_from_psd(stroke.color),
			opacity: to_percent(stroke.opacity),
		};
	}
	var overlay = get_enabled(effects.solidFill);
	if (overlay) {
		styles.color_overlay = {
			color: color_from_psd(overlay.color),
			opacity: to_percent(overlay.opacity),
			composition: composition_from_psd(overlay.blendMode, warn),
		};
	}
	var gradient_overlay = get_enabled(effects.gradientOverlay);
	if (gradient_overlay) {
		var gradient = gradient_overlay.gradient || {};
		var stops = (gradient.colorStops || []).slice().sort((a, b) => a.location - b.location);
		if (gradient.type != 'solid' || stops.length != 2 || stops.some((stop) => stop.midpoint != null && Math.abs(stop.midpoint - 0.5) > 0.01)
			|| (gradient.opacityStops || []).some((stop) => stop.opacity < 1)
			|| gradient_overlay.align === false
			|| (gradient_overlay.offset && (gradient_overlay.offset.x || gradient_overlay.offset.y))) {
			warn('gradient overlay settings');
		}
		styles.gradient_overlay = {
			color_1: color_from_psd(stops.length > 0 ? stops[0].color : { r: 0, g: 0, b: 0 }),
			color_2: color_from_psd(stops.length > 0 ? stops[stops.length - 1].color : { r: 255, g: 255, b: 255 }),
			reverse: gradient_overlay.reverse === true,
			composition: composition_from_psd(gradient_overlay.blendMode, warn),
			opacity: to_percent(gradient_overlay.opacity),
			style: gradient_overlay.type || 'linear',
			angle: round(gradient_overlay.angle == null ? 90 : gradient_overlay.angle),
			scale: Math.round((gradient_overlay.scale == null ? 1 : gradient_overlay.scale) * 100),
		};
	}
	if (Object.keys(styles).length > 0) {
		result.styles = styles;
	}

	for (var name of ['satin', 'patternOverlay']) {
		if ([].concat(effects[name] || []).some((effect) => effect.enabled)) {
			warn('some layer effects');
		}
	}
	return result;
}

/**
 * @param {object|null} styles layer.styles, valid values
 * @param {object[]} shadows layer filters "shadow"
 * @returns {object|undefined}
 */
export function effects_to_psd(styles, shadows) {
	var effects = {};
	styles = styles || {};
	var get_defaults = (blend_mode) => ({ enabled: true, present: true, showInDialog: true, blendMode: blend_mode });
	var get_mode = (composition) => composition_to_psd(composition, () => {});

	if (styles.stroke) {
		effects.stroke = [Object.assign(get_defaults('normal'), {
			size: pixels(styles.stroke.size),
			position: styles.stroke.position,
			fillType: 'color',
			color: color_to_psd(styles.stroke.color),
			opacity: styles.stroke.opacity / 100,
		})];
	}
	if (styles.outer_glow) {
		effects.outerGlow = Object.assign(get_defaults('normal'), {
			size: pixels(styles.outer_glow.size),
			choke: pixels(styles.outer_glow.spread),
			color: color_to_psd(styles.outer_glow.color),
			opacity: styles.outer_glow.opacity / 100,
			technique: 'softer',
			source: 'edge',
			antialiased: false,
			noise: 0,
			range: 50,
			jitter: 0,
		});
	}
	if (styles.inner_glow) {
		effects.innerGlow = Object.assign(get_defaults(get_mode(styles.inner_glow.composition)), {
			size: pixels(styles.inner_glow.size),
			choke: pixels(styles.inner_glow.choke),
			color: color_to_psd(styles.inner_glow.color),
			opacity: styles.inner_glow.opacity / 100,
			technique: 'softer',
			source: styles.inner_glow.source,
			antialiased: false,
			noise: 0,
			range: 50,
			jitter: 0,
		});
	}
	if (styles.color_overlay) {
		effects.solidFill = [Object.assign(get_defaults(get_mode(styles.color_overlay.composition)), {
			color: color_to_psd(styles.color_overlay.color),
			opacity: styles.color_overlay.opacity / 100,
		})];
	}
	if (styles.gradient_overlay) {
		var gradient = styles.gradient_overlay;
		effects.gradientOverlay = [Object.assign(get_defaults(get_mode(gradient.composition)), {
			opacity: gradient.opacity / 100,
			align: true,
			scale: gradient.scale / 100,
			reverse: gradient.reverse,
			dither: false,
			type: gradient.style,
			angle: gradient.angle,
			offset: { x: 0, y: 0 },
			gradient: {
				name: 'Custom',
				type: 'solid',
				smoothness: 1,
				colorStops: [
					{ color: color_to_psd(gradient.color_1), location: 0, midpoint: 0.5 },
					{ color: color_to_psd(gradient.color_2), location: 1, midpoint: 0.5 },
				],
				opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }],
			},
		})];
	}
	if (styles.bevel) {
		var bevel = styles.bevel;
		effects.bevel = Object.assign(get_defaults('normal'), {
			style: { inner: 'inner bevel', outer: 'outer bevel', emboss: 'emboss', pillow: 'pillow emboss' }[bevel.style],
			technique: 'smooth',
			strength: bevel.depth / 100,
			direction: bevel.direction,
			size: pixels(bevel.size),
			soften: pixels(bevel.soften),
			angle: Math.round(bevel.angle),
			altitude: Math.round(bevel.altitude),
			useGlobalLight: false,
			highlightColor: color_to_psd(bevel.highlight_color),
			highlightBlendMode: get_mode(bevel.highlight_composition),
			highlightOpacity: bevel.highlight_opacity / 100,
			shadowColor: color_to_psd(bevel.shadow_color),
			shadowBlendMode: get_mode(bevel.shadow_composition),
			shadowOpacity: bevel.shadow_opacity / 100,
			useTexture: false,
			useShape: false,
			antialiasGloss: false,
			antialiased: false,
		});
		delete effects.bevel.blendMode;
	}
	var get_shadow = (style, blend_mode) => Object.assign(get_defaults(blend_mode), {
		size: pixels(style.size),
		distance: pixels(style.distance),
		angle: Math.round(style.angle),
		useGlobalLight: false,
		color: color_to_psd(style.color),
		opacity: style.opacity / 100,
		choke: pixels(style.choke == null ? style.spread : style.choke),
		antialiased: false,
	});
	if (styles.inner_shadow) {
		effects.innerShadow = [get_shadow(styles.inner_shadow, get_mode(styles.inner_shadow.composition))];
	}
	var drop_shadows = [];
	if (styles.drop_shadow) {
		drop_shadows.push(Object.assign(get_shadow(styles.drop_shadow, 'normal'), { layerConceals: true }));
	}
	//old layer filter
	for (var { params } of shadows) {
		var x = Number(params.x) || 0;
		var y = Number(params.y) || 0;
		drop_shadows.push(Object.assign(get_defaults('normal'), {
			size: pixels((Number(params.value) || 0) * 2),
			distance: pixels(Math.round(Math.hypot(x, y))),
			angle: Math.round(Math.atan2(y, -x) * 180 / Math.PI),
			useGlobalLight: false,
			color: color_to_psd(params.color),
			opacity: parse_color(params.color).alpha,
			choke: pixels(0),
			antialiased: false,
			layerConceals: false,
		}));
	}
	if (drop_shadows.length > 0) {
		effects.dropShadow = drop_shadows;
	}
	return Object.keys(effects).length > 0 ? effects : undefined;
}
