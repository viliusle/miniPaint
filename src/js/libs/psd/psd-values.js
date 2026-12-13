/*
 * PSD files: conversion of values between ag-psd objects and miniPaint layers, in both directions, without app state
 * and DOM: blend modes, colors, adjustment layers, layer styles and drop shadow.
 *
 * Functions that read PSD call warn(text) when something can not be opened exactly as it was. Texts are fixed strings
 * and never contain data from file.
 */

import { PASS_THROUGH } from './../layer-groups.js';
import { CHANNELS, HUE_RANGES, get_default_data } from './../adjustments.js';

//PSD blend mode => composition. Modes without exact match are replaced with similar one.
const BLEND_MODES = {
	'pass through': PASS_THROUGH,
	'normal': 'source-over',
	'darken': 'darken',
	'multiply': 'multiply',
	'color burn': 'color-burn',
	'lighten': 'lighten',
	'screen': 'screen',
	'color dodge': 'color-dodge',
	'linear dodge': 'lighter',
	'overlay': 'overlay',
	'soft light': 'soft-light',
	'hard light': 'hard-light',
	'difference': 'difference',
	'exclusion': 'exclusion',
	'hue': 'hue',
	'saturation': 'saturation',
	'color': 'color',
	'luminosity': 'luminosity',
};
const SIMILAR_BLEND_MODES = {
	'dissolve': 'source-over',
	'linear burn': 'color-burn',
	'darker color': 'darken',
	'lighter color': 'lighten',
	'vivid light': 'hard-light',
	'linear light': 'hard-light',
	'pin light': 'hard-light',
	'hard mix': 'hard-light',
	'subtract': 'difference',
	'divide': 'color-dodge',
};
const COMPOSITIONS = Object.fromEntries(Object.entries(BLEND_MODES).map(([mode, composition]) => [composition, mode]));

const TONES = ['shadows', 'midtones', 'highlights'];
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
		warn('Black & White adjustment');
		return Object.assign(get_default_data('hue_saturation'), { saturation: -100 });
	}
	if (type == 'brightness/contrast') {
		//similar curve
		warn('Brightness / Contrast adjustment');
		var brightness = (adjustment.brightness || 0) / 2;
		var contrast = (adjustment.contrast || 0) / 4;
		data = get_default_data('curves');
		data.rgb = [[0, 0], [64, 64 + brightness * 0.75 - contrast], [128, 128 + brightness],
			[192, 192 + brightness * 0.75 + contrast], [255, 255]]
			.map(([input, output]) => [input, Math.round(clamp(output, 0, 255))]);
		return data;
	}
	warn('some adjustment layers (skipped)');
	return null;
}

//values are stored as 32 bit floats
function round(value) {
	return Math.round(value * 10000) / 10000;
}

/**
 * @param {object} data layer.data of adjustment layer
 * @returns {object}
 */
export function adjustment_to_psd(data) {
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
	throw new Error('Unknown adjustment: ' + data.kind);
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
 * @param {number|null} global_angle angle of light of document
 * @param {function} warn
 * @returns {{styles: object|null, filters: object[]}} for layer, drop shadow is a filter
 */
export function effects_from_psd(effects, global_angle, warn) {
	var result = { styles: null, filters: [] };
	if (effects == null || effects.disabled) {
		return result;
	}
	//stroke, fill and shadow can be added many times
	var get_enabled = (list, name) => {
		list = [].concat(list || []).filter((effect) => effect.enabled);
		if (list.length > 1) {
			warn('several layer effects of the same type');
		}
		return list[0];
	};
	var styles = {};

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
	var overlay = get_enabled(effects.solidFill);
	if (overlay) {
		styles.color_overlay = {
			color: color_from_psd(overlay.color),
			opacity: to_percent(overlay.opacity),
			composition: composition_from_psd(overlay.blendMode, warn),
		};
	}
	if (Object.keys(styles).length > 0) {
		result.styles = styles;
	}

	var shadow = get_enabled(effects.dropShadow);
	if (shadow) {
		var angle = shadow.useGlobalLight && global_angle != null ? global_angle : (shadow.angle || 0);
		var distance = get_size(shadow.distance);
		var spread = get_size(shadow.choke); //percent
		if (spread > 0 || (shadow.blendMode && !['normal', 'multiply'].includes(shadow.blendMode))) {
			warn('drop shadow settings');
		}
		result.filters.push({
			id: Math.floor(Math.random() * 999999999) + 1,
			name: 'shadow',
			params: {
				x: Math.round(-Math.cos(angle * Math.PI / 180) * distance),
				y: Math.round(Math.sin(angle * Math.PI / 180) * distance),
				value: Math.round(get_size(shadow.size) * (1 - spread / 100) / 2), //standard deviation
				color: color_from_psd(shadow.color, shadow.opacity),
			},
		});
	}

	for (var name of ['innerShadow', 'innerGlow', 'bevel', 'satin', 'gradientOverlay', 'patternOverlay']) {
		if ([].concat(effects[name] || []).some((effect) => effect.enabled)) {
			warn('some layer effects');
		}
	}
	return result;
}

/**
 * @param {object|null} styles layer.styles
 * @param {object[]} shadows layer filters "shadow"
 * @returns {object|undefined}
 */
export function effects_to_psd(styles, shadows) {
	var effects = {};
	styles = styles || {};
	var get_defaults = (blend_mode) => ({ enabled: true, present: true, showInDialog: true, blendMode: blend_mode });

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
	if (styles.color_overlay) {
		effects.solidFill = [Object.assign(
			get_defaults(composition_to_psd(styles.color_overlay.composition, () => {})), {
				color: color_to_psd(styles.color_overlay.color),
				opacity: styles.color_overlay.opacity / 100,
			})];
	}
	if (shadows.length > 0) {
		effects.dropShadow = shadows.map(({ params }) => {
			var x = Number(params.x) || 0;
			var y = Number(params.y) || 0;
			return Object.assign(get_defaults('normal'), {
				size: pixels((Number(params.value) || 0) * 2),
				distance: pixels(Math.round(Math.hypot(x, y))),
				angle: Math.round(Math.atan2(y, -x) * 180 / Math.PI),
				useGlobalLight: false,
				color: color_to_psd(params.color),
				opacity: parse_color(params.color).alpha,
				choke: pixels(0),
				antialiased: false,
				layerConceals: true,
			});
		});
	}
	return Object.keys(effects).length > 0 ? effects : undefined;
}
