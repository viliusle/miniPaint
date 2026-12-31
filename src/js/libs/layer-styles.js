/*
 * Layer styles, drawn from the shape (alpha) of layer, see render_styled() in core/layers/layer-style-renderer.js.
 * layer.styles is null or object {drop_shadow: {...}, stroke: {...}, ...}, any of them can be missing, see STYLES.
 * It is immutable: assign new object to change it. Sizes are in document pixels, angles in degrees (counterclockwise,
 * direction to light), percents 0-100.
 */

import { draw_bands } from './distance-field.js';
import { fill_color, blend_image } from './adjustments-gl.js';
import { BLEND_MODES } from './adjustments.js';

export const STROKE_POSITIONS = ['outside', 'center', 'inside'];
export const GLOW_SOURCES = ['edge', 'center'];
export const BEVEL_STYLES = ['inner', 'outer', 'emboss', 'pillow'];
export const BEVEL_DIRECTIONS = ['up', 'down'];
export const GRADIENT_STYLES = ['linear', 'radial', 'angle', 'reflected', 'diamond'];
const MAX_SIZE = 1000;

/*
 * field types: size (px, changes with document size), percent, angle, altitude, color, composition, boolean,
 * [min, max] number, or array of allowed strings
 */
const STYLES = {
	drop_shadow: {
		title: 'Drop Shadow',
		fields: {
			color: ['color', '#000000'], opacity: ['percent', 75], angle: ['angle', 120], distance: ['size', 5],
			spread: ['percent', 0], size: ['size', 5],
		},
	},
	inner_shadow: {
		title: 'Inner Shadow',
		fields: {
			color: ['color', '#000000'], composition: ['composition', 'multiply'], opacity: ['percent', 75],
			angle: ['angle', 120], distance: ['size', 5], choke: ['percent', 0], size: ['size', 5],
		},
	},
	outer_glow: {
		title: 'Outer Glow',
		fields: { size: ['size', 20], spread: ['percent', 0], color: ['color', '#ffff80'], opacity: ['percent', 75] },
	},
	inner_glow: {
		title: 'Inner Glow',
		fields: {
			color: ['color', '#ffffbe'], composition: ['composition', 'screen'], opacity: ['percent', 75],
			source: [GLOW_SOURCES, 'edge'], choke: ['percent', 0], size: ['size', 5],
		},
	},
	bevel: {
		title: 'Bevel and Emboss',
		fields: {
			style: [BEVEL_STYLES, 'inner'], depth: [[1, 1000], 100], direction: [BEVEL_DIRECTIONS, 'up'], size: ['size', 5],
			soften: ['size', 0], angle: ['angle', 120], altitude: ['altitude', 30],
			highlight_color: ['color', '#ffffff'], highlight_composition: ['composition', 'screen'],
			highlight_opacity: ['percent', 75],
			shadow_color: ['color', '#000000'], shadow_composition: ['composition', 'multiply'],
			shadow_opacity: ['percent', 75],
		},
	},
	stroke: {
		title: 'Stroke',
		fields: { size: ['size', 5], position: [STROKE_POSITIONS, 'outside'], color: ['color', '#000000'], opacity: ['percent', 100] },
	},
	color_overlay: {
		title: 'Color Overlay',
		fields: { color: ['color', '#ff0000'], opacity: ['percent', 100], composition: ['composition', 'source-over'] },
	},
	gradient_overlay: {
		title: 'Gradient Overlay',
		fields: {
			color_1: ['color', '#000000'], color_2: ['color', '#ffffff'], reverse: ['boolean', false],
			composition: ['composition', 'source-over'], opacity: ['percent', 100], style: [GRADIENT_STYLES, 'linear'],
			angle: ['angle', 90], scale: [[10, 1000], 100],
		},
	},
};

//in order of layers panel and menu
export const STYLE_TITLES = Object.fromEntries(Object.entries(STYLES).map(([type, item]) => [type, item.title]));

/**
 * @param {string} type key of STYLE_TITLES
 * @returns {object}
 */
export function get_default_style(type) {
	var result = {};
	for (var name in STYLES[type].fields) {
		result[name] = STYLES[type].fields[name][1];
	}
	return result;
}

/**
 * @param {string} type key of STYLE_TITLES
 * @param {string} name number field of style
 * @returns {int[]} [min, max]
 */
export function get_value_limits(type, name) {
	var kind = STYLES[type].fields[name][0];
	return { size: [0, MAX_SIZE], percent: [0, 100], angle: [-360, 360], altitude: [0, 90] }[kind] || kind;
}

/**
 * returns style with valid values, colors are [r, g, b]
 */
function normalize_style(type, value) {
	var result = {};
	var fields = STYLES[type].fields;
	for (var name in fields) {
		var [kind, default_value] = fields[name];
		var item = value[name];
		if (kind == 'color') {
			item = parse_color(item) || parse_color(default_value);
		}
		else if (kind == 'composition') {
			item = BLEND_MODES.includes(item) ? item : default_value;
		}
		else if (kind == 'boolean') {
			item = typeof item == 'boolean' ? item : default_value;
		}
		else if (Array.isArray(kind) && typeof kind[0] == 'string') {
			item = kind.includes(item) ? item : default_value;
		}
		else {
			var [min, max] = get_value_limits(type, name);
			item = parseFloat(item);
			item = isNaN(item) ? default_value : Math.min(max, Math.max(min, item));
		}
		result[name] = item;
	}
	return result;
}

function is_visible(type, style) {
	if (type == 'bevel') {
		return style.size > 0 && (style.highlight_opacity > 0 || style.shadow_opacity > 0);
	}
	if (style.opacity <= 0) {
		return false;
	}
	if (type == 'stroke' || type == 'outer_glow' || type == 'inner_glow') {
		return style.size > 0;
	}
	if (type == 'inner_shadow') {
		return style.size > 0 || style.distance > 0;
	}
	return true;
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
	var result = null;
	for (var type in STYLES) {
		if (styles[type] == null || typeof styles[type] != 'object') {
			continue;
		}
		var style = normalize_style(type, styles[type]);
		if (is_visible(type, style)) {
			result = result || {};
			result[type] = style;
		}
	}
	return result;
}

/**
 * returns styles with valid values, in the same format as layer.styles (colors are strings), or null
 *
 * @param {object|null} styles layer.styles
 * @returns {object|null}
 */
export function get_valid_styles(styles) {
	var result = normalize_styles(styles);
	for (var type in result) {
		for (var name in result[type]) {
			if (STYLES[type].fields[name][0] == 'color') {
				result[type][name] = to_hex(result[type][name]);
			}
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

function to_hex(color) {
	return '#' + color.map((value) => value.toString(16).padStart(2, '0')).join('');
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
		var fields = STYLES[type] ? STYLES[type].fields : { size: ['size'] };
		for (var name in fields) {
			if (fields[name][0] == 'size' && result[type][name] > 0) {
				result[type][name] = Math.min(MAX_SIZE, Math.max(0.1, Math.round(result[type][name] * ratio * 10) / 10));
			}
		}
	}
	return result;
}

/**
 * shadow or glow: shape is expanded by "spread" percent of size and then blurred, so it fades out about "size" px
 * from the edge
 */
function get_blur_sizes(size, spread, scale) {
	var spread_size = size * spread / 100;
	return { spread: spread_size * scale, blur: (size - spread_size) / 2 * scale };
}

/**
 * returns offset of shadow, px, y goes down
 */
function get_offset(style, scale) {
	var angle = style.angle * Math.PI / 180;
	return { x: -Math.cos(angle) * style.distance * scale, y: Math.sin(angle) * style.distance * scale };
}

/**
 * returns how far outside of layer stroke is
 */
function get_stroke_extent(stroke, scale) {
	if (stroke == null) {
		return 0;
	}
	return { outside: stroke.size, center: stroke.size / 2, inside: 0 }[stroke.position] * scale;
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
	var { stroke, outer_glow, drop_shadow, inner_shadow, inner_glow, bevel } = styles;
	if (stroke) {
		margin = stroke.size * scale;
	}
	if (outer_glow) {
		var glow = get_blur_sizes(outer_glow.size, outer_glow.spread, scale);
		margin = Math.max(margin, glow.spread + glow.blur * 3);
	}
	if (drop_shadow) {
		var shadow = get_blur_sizes(drop_shadow.size, drop_shadow.spread, scale);
		margin = Math.max(margin, get_stroke_extent(stroke, scale) + drop_shadow.distance * scale + shadow.spread
			+ shadow.blur * 3);
	}
	if (inner_shadow) {
		var inner = get_blur_sizes(inner_shadow.size, inner_shadow.choke, scale);
		margin = Math.max(margin, inner_shadow.distance * scale + inner.spread + inner.blur * 3);
	}
	if (inner_glow) {
		margin = Math.max(margin, inner_glow.size * scale * 1.5);
	}
	if (bevel) {
		margin = Math.max(margin, (bevel.size + bevel.soften * 3) * scale);
	}
	return Math.ceil(margin) + 3;
}

/**
 * returns [x, y, z] unit vector to light, y goes down
 */
function get_light(angle, altitude) {
	angle = angle * Math.PI / 180;
	altitude = altitude * Math.PI / 180;
	return [Math.cos(angle) * Math.cos(altitude), -Math.sin(angle) * Math.cos(altitude), Math.sin(altitude)];
}

/**
 * Draws layer with styles. Order from bottom: drop shadow, outer glow, outside part of bevel, outside stroke, layer
 * with gradient overlay, color overlay, inner glow, inner shadow, inside stroke and bevel, center stroke.
 *
 * @param {HTMLCanvasElement} source layer without opacity and styles, will be changed. Must have empty border of
 *     get_styles_margin() px, except where layer continues outside of visible part.
 * @param {object} styles from normalize_styles()
 * @param {number} scale size of document pixel in source
 * @param {function} get_canvas function(name) returns empty canvas, same size as source
 * @param {object} [area] needed for gradient overlay
 * @param {DOMMatrix} area.matrix document coordinates to pixels of source
 * @param {{x: number, y: number, width: number, height: number}} area.bounds of layer in document
 * @returns {HTMLCanvasElement} source or other canvas
 */
export function render_styles(source, styles, scale, get_canvas, area = null) {
	var { stroke, outer_glow, color_overlay, drop_shadow, inner_shadow, inner_glow, bevel, gradient_overlay } = styles;
	var width = source.width;
	var height = source.height;
	var stroke_canvas = null;
	var glow_canvas = null;
	var inside_canvas = null;
	var shadow_canvas = null;
	var glow = null;
	var shadow = null;
	var inner_shadow_canvas = null;
	var inner_glow_canvas = null;
	var bevel_canvases = null;
	var stroke_extent = get_stroke_extent(stroke, scale);
	var has_outer_bevel = bevel != null && bevel.style != 'inner';

	//areas of styles, all from original shape
	var bands = [];
	var radius = 0;
	var add_band = (name, band) => {
		var canvas = get_canvas(name);
		bands.push(Object.assign({ ctx: canvas.getContext('2d'), color: [0, 0, 0] }, band));
		return canvas;
	};
	if (stroke) {
		var size = radius = stroke.size * scale;
		//outside stroke is under the layer, so it also starts under its half transparent edge
		var [from, to] = { outside: [-1, size], center: [-size / 2, size / 2], inside: [-size, Infinity] }[stroke.position];
		stroke_canvas = add_band('stroke', { from: from, to: to, color: stroke.color });
	}
	if (outer_glow) {
		glow = get_blur_sizes(outer_glow.size, outer_glow.spread, scale);
		if (glow.spread > 0) {
			radius = Math.max(radius, glow.spread);
			glow_canvas = add_band('glow', { from: -Infinity, to: glow.spread });
		}
		else {
			glow_canvas = get_canvas('glow');
		}
	}
	if (drop_shadow) {
		//from layer with stroke
		shadow = get_blur_sizes(drop_shadow.size, drop_shadow.spread, scale);
		if (shadow.spread > 0) {
			radius = Math.max(radius, stroke_extent + shadow.spread);
			shadow_canvas = add_band('shadow', { from: -Infinity, to: stroke_extent + shadow.spread });
		}
		else {
			shadow_canvas = get_canvas('shadow');
		}
	}
	if (outer_glow || drop_shadow || has_outer_bevel) {
		//they are removed under the layer, so half transparent layer does not get their color
		inside_canvas = add_band('inside', { from: -Infinity, to: -1, use_alpha: true });
	}
	//inner effects: area outside of shape, expanded by choke, then blurred
	var get_outside = (name, size, choke) => {
		var sizes = get_blur_sizes(size, choke, scale);
		if (sizes.spread > 0) {
			radius = Math.max(radius, sizes.spread);
			return add_band(name, { from: -sizes.spread, to: Infinity });
		}
		var canvas = get_canvas(name);
		var ctx = canvas.getContext('2d');
		ctx.fillRect(0, 0, width, height);
		ctx.globalCompositeOperation = 'destination-out';
		ctx.drawImage(source, 0, 0);
		return canvas;
	};
	if (inner_shadow) {
		inner_shadow_canvas = get_outside('inner_shadow', inner_shadow.size, inner_shadow.choke);
	}
	if (inner_glow) {
		inner_glow_canvas = get_outside('inner_glow', inner_glow.size, inner_glow.choke);
	}
	if (bevel) {
		radius = Math.max(radius, bevel.size * scale);
		var bevel_settings = {
			profile: bevel.style,
			size: bevel.size * scale,
			depth: bevel.depth / 100 * (bevel.direction == 'down' ? -1 : 1),
			light: get_light(bevel.angle, bevel.altitude),
		};
		bevel_canvases = {};
		for (var part of ['highlight', 'shadow']) {
			if (bevel[part + '_opacity'] > 0) {
				bevel_canvases[part] = add_band('bevel_' + part, {
					color: bevel[part + '_color'],
					bevel: Object.assign({ part: part }, bevel_settings),
				});
			}
		}
	}
	if (bands.length > 0) {
		draw_bands(source, radius, bands);
	}
	var blur = (name, canvas, value, offset = { x: 0, y: 0 }) => {
		if (value <= 0 && offset.x == 0 && offset.y == 0) {
			return canvas;
		}
		var result = get_canvas(name);
		var ctx = result.getContext('2d');
		if (value > 0) {
			ctx.filter = 'blur(' + value + 'px)';
		}
		ctx.drawImage(canvas, offset.x, offset.y);
		return result;
	};
	var colorize = (canvas, color) => {
		var ctx = canvas.getContext('2d');
		ctx.globalCompositeOperation = 'source-in';
		ctx.fillStyle = to_css(color);
		ctx.fillRect(0, 0, width, height);
	};
	var mask = (canvas) => ({ canvas: canvas, x: 0, y: 0, width: width, height: height });

	if (outer_glow) {
		if (glow.spread <= 0) {
			glow_canvas.getContext('2d').drawImage(source, 0, 0);
		}
		colorize(glow_canvas, outer_glow.color);
	}
	if (drop_shadow) {
		if (shadow.spread <= 0) {
			var shadow_ctx = shadow_canvas.getContext('2d');
			shadow_ctx.drawImage(source, 0, 0);
			if (stroke && stroke.position != 'inside') {
				shadow_ctx.globalAlpha = stroke.opacity / 100;
				shadow_ctx.drawImage(stroke_canvas, 0, 0);
				shadow_ctx.globalAlpha = 1;
			}
		}
		colorize(shadow_canvas, drop_shadow.color);
	}

	//layer itself, its alpha does not change
	var source_ctx = source.getContext('2d');
	source_ctx.save();
	source_ctx.setTransform(1, 0, 0, 1, 0, 0);
	if (gradient_overlay && area != null) {
		var gradient = get_canvas('gradient');
		draw_gradient(gradient.getContext('2d'), gradient_overlay, area);
		blend(source_ctx, gradient, gradient_overlay.opacity / 100, gradient_overlay.composition);
	}
	if (color_overlay) {
		if (color_overlay.composition == 'source-over') {
			source_ctx.globalCompositeOperation = 'source-atop';
			source_ctx.globalAlpha = color_overlay.opacity / 100;
			source_ctx.fillStyle = to_css(color_overlay.color);
			source_ctx.fillRect(0, 0, width, height);
			source_ctx.globalCompositeOperation = 'source-over';
			source_ctx.globalAlpha = 1;
		}
		else {
			fill_color(source_ctx, color_overlay.color, {
				opacity: color_overlay.opacity / 100,
				mode: color_overlay.composition,
			});
		}
	}
	if (inner_glow) {
		var inner_glow_mask = blur('inner_glow_blur', inner_glow_canvas,
			get_blur_sizes(inner_glow.size, inner_glow.choke, scale).blur);
		if (inner_glow.source == 'center') {
			//glow is where edge glow is not
			var inverted = get_canvas('inner_glow_center');
			var inverted_ctx = inverted.getContext('2d');
			inverted_ctx.fillRect(0, 0, width, height);
			inverted_ctx.globalCompositeOperation = 'destination-out';
			inverted_ctx.drawImage(inner_glow_mask, 0, 0);
			inner_glow_mask = inverted;
		}
		fill_color(source_ctx, inner_glow.color, {
			opacity: inner_glow.opacity / 100, mode: inner_glow.composition, mask: mask(inner_glow_mask),
		});
	}
	if (inner_shadow) {
		var inner_shadow_mask = blur('inner_shadow_blur', inner_shadow_canvas,
			get_blur_sizes(inner_shadow.size, inner_shadow.choke, scale).blur, get_offset(inner_shadow, scale));
		fill_color(source_ctx, inner_shadow.color, {
			opacity: inner_shadow.opacity / 100, mode: inner_shadow.composition, mask: mask(inner_shadow_mask),
		});
	}
	if (stroke && stroke.position == 'inside') {
		source_ctx.globalCompositeOperation = 'source-atop';
		source_ctx.globalAlpha = stroke.opacity / 100;
		source_ctx.drawImage(stroke_canvas, 0, 0);
		source_ctx.globalCompositeOperation = 'source-over';
		source_ctx.globalAlpha = 1;
	}
	if (bevel) {
		for (var part in bevel_canvases) {
			bevel_canvases[part] = blur('bevel_' + part + '_soft', bevel_canvases[part], bevel.soften * scale);
			fill_color(source_ctx, bevel[part + '_color'], {
				opacity: bevel[part + '_opacity'] / 100,
				mode: bevel[part + '_composition'],
				mask: mask(bevel_canvases[part]),
			});
		}
	}
	source_ctx.restore();
	if (!outer_glow && !drop_shadow && !has_outer_bevel && (!stroke || stroke.position == 'inside')) {
		return source;
	}

	var result = get_canvas('result');
	var ctx = result.getContext('2d');
	if (drop_shadow) {
		var offset = get_offset(drop_shadow, scale);
		ctx.globalAlpha = drop_shadow.opacity / 100;
		ctx.filter = shadow.blur > 0 ? 'blur(' + shadow.blur + 'px)' : 'none';
		ctx.drawImage(shadow_canvas, offset.x, offset.y);
	}
	if (outer_glow) {
		ctx.globalAlpha = outer_glow.opacity / 100;
		ctx.filter = glow.blur > 0 ? 'blur(' + glow.blur + 'px)' : 'none';
		ctx.drawImage(glow_canvas, 0, 0);
	}
	ctx.filter = 'none';
	if (has_outer_bevel) {
		for (var part in bevel_canvases) {
			ctx.globalAlpha = bevel[part + '_opacity'] / 100;
			ctx.drawImage(bevel_canvases[part], 0, 0);
		}
	}
	ctx.globalAlpha = 1;
	if (inside_canvas) {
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

/**
 * blends image over canvas, alpha of canvas does not change
 */
function blend(ctx, image, opacity, composition) {
	if (composition == 'source-over') {
		ctx.globalCompositeOperation = 'source-atop';
		ctx.globalAlpha = opacity;
		ctx.drawImage(image, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
		ctx.globalAlpha = 1;
	}
	else {
		blend_image(ctx, image, { opacity: opacity, mode: composition });
	}
}

/**
 * fills whole canvas with gradient of gradient overlay. Its size is from bounds of layer, like in Photoshop: length of
 * linear gradient is length of bounds in its direction.
 *
 * @param {CanvasRenderingContext2D} ctx empty
 * @param {object} style
 * @param {object} area see render_styles()
 */
export function draw_gradient(ctx, style, area) {
	var { bounds, matrix } = area;
	var colors = [to_css(style.color_1), to_css(style.color_2)];
	if (style.reverse) {
		colors.reverse();
	}
	var angle = style.angle * Math.PI / 180;
	var direction = { x: Math.cos(angle), y: -Math.sin(angle) };
	var normal = { x: -direction.y, y: direction.x };
	var center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
	var length = (Math.abs(bounds.width * direction.x) + Math.abs(bounds.height * direction.y)) * style.scale / 100;
	var half = Math.max(length / 2, 1e-3);
	var at = (point, vector, distance) => [point.x + vector.x * distance, point.y + vector.y * distance];

	ctx.setTransform(matrix);
	//whole canvas in document coordinates
	var inverse = matrix.inverse();
	var corners = [[0, 0], [ctx.canvas.width, 0], [0, ctx.canvas.height], [ctx.canvas.width, ctx.canvas.height]]
		.map(([x, y]) => inverse.transformPoint(new DOMPoint(x, y)));
	var left = Math.min(...corners.map((point) => point.x)) - 1;
	var top = Math.min(...corners.map((point) => point.y)) - 1;
	var right = Math.max(...corners.map((point) => point.x)) + 1;
	var bottom = Math.max(...corners.map((point) => point.y)) + 1;
	var fill = (gradient, stops) => {
		stops.forEach((color, i) => gradient.addColorStop(i / (stops.length - 1), color));
		ctx.fillStyle = gradient;
		ctx.fillRect(left, top, right - left, bottom - top);
	};

	if (style.style == 'linear') {
		fill(ctx.createLinearGradient(...at(center, direction, -half), ...at(center, direction, half)), colors);
	}
	else if (style.style == 'reflected') {
		//start color in center
		fill(ctx.createLinearGradient(...at(center, direction, -half), ...at(center, direction, half)),
			[colors[1], colors[0], colors[1]]);
	}
	else if (style.style == 'radial') {
		fill(ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, half), colors);
	}
	else if (style.style == 'angle') {
		//counterclockwise from direction of angle
		fill(ctx.createConicGradient(-angle, center.x, center.y), [colors[1], colors[0]]);
	}
	else {
		//diamond: each quarter is linear gradient
		var far = Math.hypot(right - left, bottom - top) * 2;
		for (var sign_x of [-1, 1]) {
			for (var sign_y of [-1, 1]) {
				var u = { x: direction.x * sign_x, y: direction.y * sign_x };
				var v = { x: normal.x * sign_y, y: normal.y * sign_y };
				ctx.save();
				ctx.beginPath();
				//1 px over the border, so there is no gap between quarters
				var start = { x: center.x - (u.x + v.x), y: center.y - (u.y + v.y) };
				ctx.moveTo(start.x, start.y);
				ctx.lineTo(...at(start, u, far));
				ctx.lineTo(...at({ x: start.x + u.x * far, y: start.y + u.y * far }, v, far));
				ctx.lineTo(...at(start, v, far));
				ctx.closePath();
				ctx.clip();
				var w = { x: (u.x + v.x) * half / 2, y: (u.y + v.y) * half / 2 };
				fill(ctx.createLinearGradient(center.x, center.y, center.x + w.x, center.y + w.y), colors);
				ctx.restore();
			}
		}
	}
	ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function to_css(color) {
	return 'rgb(' + color.join(',') + ')';
}
