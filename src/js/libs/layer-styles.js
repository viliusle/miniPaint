/*
 * Layer styles: stroke, outer glow and color overlay, drawn from the shape (alpha) of layer, see Base_layers_class.
 * layer.styles is null or object {stroke: {...}, outer_glow: {...}, color_overlay: {...}}, any of them can be missing.
 * It is immutable: assign new object to change it. Sizes are in document pixels.
 */

import { draw_bands } from './distance-field.js';
import { fill_color } from './adjustments-gl.js';
import { BLEND_MODES } from './adjustments.js';

export const STYLE_TITLES = {
	stroke: 'Stroke',
	outer_glow: 'Outer Glow',
	color_overlay: 'Color Overlay',
};
export const STROKE_POSITIONS = ['outside', 'center', 'inside'];

const DEFAULTS = {
	stroke: { size: 5, position: 'outside', color: '#000000', opacity: 100 },
	outer_glow: { size: 20, spread: 0, color: '#ffff80', opacity: 75 },
	color_overlay: { color: '#ff0000', opacity: 100, composition: 'source-over' },
};
const MAX_SIZE = 1000;

/**
 * @param {string} type key of STYLE_TITLES
 * @returns {object}
 */
export function get_default_style(type) {
	return Object.assign({}, DEFAULTS[type]);
}

/**
 * returns styles with valid values, also if they are from edited file
 *
 * @param {object|null} styles layer.styles
 * @returns {object|null} null if there is nothing to draw. Colors are [r, g, b]
 */
export function normalize_styles(styles) {
	if (styles == null || typeof styles != 'object') {
		return null;
	}
	var number = (value, max, default_value) => {
		value = parseFloat(value);
		return isNaN(value) ? default_value : Math.min(max, Math.max(0, value));
	};
	var result = null;
	for (var type in DEFAULTS) {
		if (styles[type] == null || typeof styles[type] != 'object') {
			continue;
		}
		var style = Object.assign({}, DEFAULTS[type], styles[type]);
		style.opacity = number(style.opacity, 100, DEFAULTS[type].opacity);
		style.color = parse_color(style.color) || parse_color(DEFAULTS[type].color);
		if (type != 'color_overlay') {
			style.size = number(style.size, MAX_SIZE, DEFAULTS[type].size);
		}
		if (type == 'outer_glow') {
			style.spread = number(style.spread, 100, 0);
		}
		if (type == 'stroke' && !STROKE_POSITIONS.includes(style.position)) {
			style.position = DEFAULTS.stroke.position;
		}
		if (type == 'color_overlay' && !BLEND_MODES.includes(style.composition)) {
			style.composition = 'source-over';
		}
		if (style.opacity > 0 && style.size !== 0) {
			result = result || {};
			result[type] = style;
		}
	}
	return result;
}

/**
 * @param {string} color #rgb, #rrggbb or #rrggbbaa (alpha is ignored)
 * @returns {int[]|null} [r, g, b]
 */
function parse_color(color) {
	var match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
	if (match == null) {
		return null;
	}
	var hex = match[1].length == 3 ? match[1].replace(/./g, '$&$&') : match[1];
	return [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16));
}

/**
 * returns styles with changed sizes, for document resize
 *
 * @param {object} styles
 * @param {number} ratio
 * @returns {object}
 */
export function scale_styles(styles, ratio) {
	var result = {};
	for (var type in styles) {
		result[type] = Object.assign({}, styles[type]);
		if (result[type].size > 0) {
			result[type].size = Math.min(MAX_SIZE, Math.max(0.1, Math.round(result[type].size * ratio * 10) / 10));
		}
	}
	return result;
}

/**
 * glow: shape is expanded by "spread" and then blurred, so it fades out about "size" px from the edge
 */
function get_glow_sizes(style, scale) {
	var spread = style.size * style.spread / 100;
	return { spread: spread * scale, blur: (style.size - spread) / 2 * scale };
}

/**
 * returns how far from layer pixels styles can be visible, or can depend on pixels
 *
 * @param {object} styles from normalize_styles()
 * @param {number} scale
 * @returns {int}
 */
export function get_styles_margin(styles, scale) {
	var margin = 0;
	if (styles.stroke) {
		margin = styles.stroke.size * scale;
	}
	if (styles.outer_glow) {
		var glow = get_glow_sizes(styles.outer_glow, scale);
		margin = Math.max(margin, glow.spread + glow.blur * 3);
	}
	return Math.ceil(margin) + 3;
}

/**
 * Draws layer with styles. Order from bottom: glow, outside stroke, layer with color overlay, inside or center stroke.
 *
 * @param {HTMLCanvasElement} source layer without opacity and styles, will be changed. Must have empty border of
 *     get_styles_margin() px, except where layer continues outside of visible part.
 * @param {object} styles from normalize_styles()
 * @param {number} scale size of document pixel in source
 * @param {function} get_canvas function(name) returns empty canvas, same size as source
 * @returns {HTMLCanvasElement} source or other canvas
 */
export function render_styles(source, styles, scale, get_canvas) {
	var { stroke, outer_glow, color_overlay } = styles;
	var stroke_canvas = null;
	var glow_canvas = null;
	var inside_canvas = null;
	var glow = null;

	//areas of stroke and glow, all from original shape
	var bands = [];
	var radius = 0;
	if (stroke) {
		var size = radius = stroke.size * scale;
		//outside stroke is under the layer, so it also starts under its half transparent edge
		var [from, to] = { outside: [-1, size], center: [-size / 2, size / 2], inside: [-size, Infinity] }[stroke.position];
		stroke_canvas = get_canvas('stroke');
		bands.push({ ctx: stroke_canvas.getContext('2d'), from: from, to: to, color: stroke.color });
	}
	if (outer_glow) {
		glow = get_glow_sizes(outer_glow, scale);
		glow_canvas = get_canvas('glow');
		if (glow.spread > 0) {
			radius = Math.max(radius, glow.spread);
			bands.push({ ctx: glow_canvas.getContext('2d'), from: -Infinity, to: glow.spread, color: outer_glow.color });
		}
		//glow is removed under the layer, so half transparent layer does not get its color
		inside_canvas = get_canvas('inside');
		bands.push({ ctx: inside_canvas.getContext('2d'), from: -Infinity, to: -1, color: [0, 0, 0], use_alpha: true });
	}
	if (bands.length > 0) {
		draw_bands(source, radius, bands);
	}
	if (outer_glow) {
		var glow_ctx = glow_canvas.getContext('2d');
		glow_ctx.drawImage(source, 0, 0);
		glow_ctx.globalCompositeOperation = 'source-in';
		glow_ctx.fillStyle = to_css(outer_glow.color);
		glow_ctx.fillRect(0, 0, source.width, source.height);
	}

	//layer itself, its alpha does not change
	var source_ctx = source.getContext('2d');
	source_ctx.save();
	source_ctx.setTransform(1, 0, 0, 1, 0, 0);
	source_ctx.globalCompositeOperation = 'source-atop';
	if (color_overlay) {
		if (color_overlay.composition == 'source-over') {
			source_ctx.globalAlpha = color_overlay.opacity / 100;
			source_ctx.fillStyle = to_css(color_overlay.color);
			source_ctx.fillRect(0, 0, source.width, source.height);
		}
		else {
			fill_color(source_ctx, color_overlay.color, {
				opacity: color_overlay.opacity / 100,
				mode: color_overlay.composition,
			});
		}
	}
	if (stroke && stroke.position == 'inside') {
		source_ctx.globalAlpha = stroke.opacity / 100;
		source_ctx.drawImage(stroke_canvas, 0, 0);
	}
	source_ctx.restore();
	if (!outer_glow && (!stroke || stroke.position == 'inside')) {
		return source;
	}

	var result = get_canvas('result');
	var ctx = result.getContext('2d');
	if (outer_glow) {
		ctx.globalAlpha = outer_glow.opacity / 100;
		ctx.filter = glow.blur > 0 ? 'blur(' + glow.blur + 'px)' : 'none';
		ctx.drawImage(glow_canvas, 0, 0);
		ctx.filter = 'none';
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = 'destination-out';
		ctx.drawImage(inside_canvas, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
	}
	var draw_stroke = function () {
		ctx.globalAlpha = stroke.opacity / 100;
		ctx.drawImage(stroke_canvas, 0, 0);
		ctx.globalAlpha = 1;
	};
	if (stroke && stroke.position == 'outside') {
		draw_stroke();
	}
	ctx.drawImage(source, 0, 0);
	if (stroke && stroke.position == 'center') {
		draw_stroke();
	}
	return result;
}

function to_css(color) {
	return 'rgb(' + color.join(',') + ')';
}
