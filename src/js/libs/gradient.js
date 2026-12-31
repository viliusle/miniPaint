/*
 * Gradients with many colors: gradient tool, gradient overlay style and gradient fill layers of PSD. Without app state.
 *
 * Stops: array of [position 0-1, '#rrggbb', opacity 0-100], sorted. Two stops in the same position make a hard edge.
 * Arrays are immutable: assign new one to change gradient.
 *
 * Parameters of gradient layer (layer.params): {stops, style, reverse, radial_power}. Geometry is in layer box, sizes can
 * be negative: linear gradient goes from its first corner to the last one, other styles start in center of the box and go
 * to its last corner. Radial gradient is 2 times longer, and radial_power is size of its solid center in percent.
 */

export const GRADIENT_STYLES = ['linear', 'radial', 'angle', 'reflected', 'diamond'];

const DEFAULT_STOPS = [[0, '#008000', 100], [1, '#ffffff', 0]];
const MAX_POWER = 99;

function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}

function get_number(value, default_value) {
	value = value === null || value === '' ? NaN : Number(value);
	return isFinite(value) ? value : default_value;
}

function parse_hex(color) {
	return [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16));
}

function to_hex(color) {
	return '#' + color.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
}

function to_css([, color, opacity]) {
	return 'rgba(' + parse_hex(color).join(', ') + ', ' + opacity / 100 + ')';
}

/**
 * @param {Array} stops can be from any file
 * @returns {Array} new array of valid stops, default ones if there are less than 2
 */
export function get_valid_stops(stops) {
	var list = (Array.isArray(stops) ? stops : [])
		.filter((stop) => Array.isArray(stop) && /^#[0-9a-f]{6}$/i.test(stop[1]))
		.map((stop) => [clamp(get_number(stop[0], 0), 0, 1), stop[1], clamp(get_number(stop[2], 100), 0, 100)])
		.sort((a, b) => a[0] - b[0]);
	return list.length >= 2 ? list : DEFAULT_STOPS.map((stop) => [...stop]);
}

/**
 * color of older version, #rgb, #rrggbb or #rrggbbaa
 */
function get_old_color(color, default_color) {
	var match = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color);
	if (match == null) {
		return { color: default_color, opacity: 100 };
	}
	var hex = match[1].length == 3 ? match[1].replace(/./g, '$&$&') : match[1];
	return {
		color: '#' + hex.slice(0, 6),
		opacity: hex.length == 8 ? parseInt(hex.slice(6), 16) / 255 * 100 : 100,
	};
}

/**
 * @param {object} params layer.params, from any file. Older versions had 2 colors: color_1, color_2, alpha of the second one
 *     and radial.
 * @returns {{stops: Array, style: string, reverse: boolean, radial_power: number}}
 */
export function get_valid_params(params) {
	params = params || {};
	var stops = params.stops;
	var style = params.style;
	if (stops === undefined && params.color_1 !== undefined) {
		var first = get_old_color(params.color_1, DEFAULT_STOPS[0][1]);
		stops = [
			[0, first.color, first.opacity],
			[1, get_old_color(params.color_2, DEFAULT_STOPS[1][1]).color, get_number(params.alpha, 0)],
		];
		style = params.radial == true ? 'radial' : 'linear';
	}
	return {
		stops: get_valid_stops(stops),
		style: GRADIENT_STYLES.includes(style) ? style : 'linear',
		reverse: params.reverse === true,
		radial_power: clamp(get_number(params.radial_power, 0), 0, MAX_POWER),
	};
}

/**
 * color between stops, both parts of hard edge can be read
 *
 * @param {Array} stops valid
 * @param {number} position 0-1
 * @param {boolean} [is_before] color just before this position, if there is hard edge
 * @returns {number[]} [r, g, b, opacity], not rounded
 */
export function get_color_at(stops, position, is_before = false) {
	var after = stops.findIndex((stop) => is_before ? stop[0] >= position : stop[0] > position);
	if (after == -1) {
		after = stops.length;
	}
	var from = stops[Math.max(0, after - 1)];
	var to = stops[Math.min(stops.length - 1, after)];
	var from_color = [...parse_hex(from[1]), from[2]];
	var to_color = [...parse_hex(to[1]), to[2]];
	var t = to[0] > from[0] ? clamp((position - from[0]) / (to[0] - from[0]), 0, 1) : 0;
	return from_color.map((value, i) => value + (to_color[i] - value) * t);
}

/**
 * @param {Array} stops valid
 * @param {number} position 0-1
 * @returns {Array} new stop that does not change the gradient
 */
export function create_stop(stops, position) {
	var color = get_color_at(stops, position);
	return [position, to_hex(color.slice(0, 3)), Math.round(color[3])];
}

/**
 * Joins colors and opacity that have own positions.
 *
 * @param {Array} colors stops, opacity is ignored
 * @param {Array} opacity stops, color is ignored
 * @returns {Array} stops
 */
export function merge_stops(colors, opacity) {
	var positions = [...new Set([0, 1, ...colors.map((stop) => stop[0]), ...opacity.map((stop) => stop[0])])].sort((a, b) => a - b);
	var result = [];
	for (var position of positions) {
		var [before, after] = [true, false].map((is_before) => [
			position,
			to_hex(get_color_at(colors, position, is_before).slice(0, 3)),
			Math.round(get_color_at(opacity, position, is_before)[3] * 100) / 100,
		]);
		result.push(before);
		if (before[1] != after[1] || before[2] != after[2]) {
			result.push(after);
		}
	}
	//ends that were added are not needed if the color next to them is the same
	var is_same = (a, b) => a[1] == b[1] && a[2] == b[2];
	if (result.length > 2 && !has_position(colors, opacity, 0) && is_same(result[0], result[1])) {
		result.shift();
	}
	if (result.length > 2 && !has_position(colors, opacity, 1) && is_same(result[result.length - 1], result[result.length - 2])) {
		result.pop();
	}
	return result;
}

function has_position(colors, opacity, position) {
	return colors.concat(opacity).some((stop) => stop[0] == position);
}

export function reverse_stops(stops) {
	return stops.map(([position, ...color]) => [1 - position, ...color]).reverse();
}

/**
 * @param {Array} stops valid
 * @returns {string} css background, from left to right
 */
export function get_css_gradient(stops) {
	return 'linear-gradient(to right, ' + stops.map((stop) => to_css(stop) + ' ' + stop[0] * 100 + '%').join(', ') + ')';
}

/**
 * @param {object} layer box and valid params of gradient layer
 * @returns {{from: {x, y}, to: {x, y}, inner: number}} inner: part of radial gradient that is solid, 0-1
 */
export function get_layer_line(layer) {
	var { style, radial_power } = layer.params;
	var { x, y, width, height } = layer;
	if (style == 'linear') {
		return { from: { x, y }, to: { x: x + width - 1, y: y + height - 1 }, inner: 0 };
	}
	if (style == 'radial') {
		var from = { x: x + Math.round(width / 2), y: y + Math.round(height / 2) };
		return { from, to: { x: from.x + width, y: from.y + height }, inner: radial_power / 100 };
	}
	return { from: { x: x + width / 2, y: y + height / 2 }, to: { x: x + width, y: y + height }, inner: 0 };
}

/**
 * opposite of get_layer_line(), without solid center
 *
 * @returns {{x: number, y: number, width: number, height: number}}
 */
export function get_layer_box(style, from, to) {
	var width = to.x - from.x;
	var height = to.y - from.y;
	if (style == 'linear') {
		return { x: from.x, y: from.y, width: width + 1, height: height + 1 };
	}
	if (style == 'radial') {
		return { x: from.x - Math.round(width / 2), y: from.y - Math.round(height / 2), width, height };
	}
	return { x: from.x - width, y: from.y - height, width: width * 2, height: height * 2 };
}

/**
 * box of gradient that user draws
 *
 * @param {string} style
 * @param {number} x first point
 * @param {number} y
 * @param {number} dx distance to the last point
 * @param {number} dy
 * @returns {{x: number, y: number, width: number, height: number}}
 */
export function get_drawn_box(style, x, y, dx, dy) {
	return style == 'linear' ? { x, y, width: dx, height: dy } : { x: x - dx, y: y - dy, width: dx * 2, height: dy * 2 };
}

/**
 * box after style is changed: points where user started and finished the drawing stay in place
 *
 * @param {object} layer gradient layer
 * @param {string} style new one
 */
export function get_box_of_style(layer, style) {
	var { x, y, width, height } = layer;
	var old_style = get_valid_params(layer.params).style;
	return old_style == 'linear' ? get_drawn_box(style, x, y, width, height)
		: get_drawn_box(style, x + width / 2, y + height / 2, width / 2, height / 2);
}

/**
 * Line of gradient that is described like in Photoshop: length of linear gradient is length of bounds in its direction.
 *
 * @param {string} style
 * @param {{x, y, width, height}} bounds
 * @param {number} angle degrees, counterclockwise
 * @param {number} scale 1 - 100%
 * @param {{x: number, y: number}} [offset] of center, parts of bounds size
 * @returns {{from: {x, y}, to: {x, y}}}
 */
export function get_bounds_line(style, bounds, angle, scale, offset = { x: 0, y: 0 }) {
	var radians = angle * Math.PI / 180;
	var direction = { x: Math.cos(radians), y: -Math.sin(radians) };
	var center = { x: bounds.x + bounds.width / 2 + bounds.width * offset.x, y: bounds.y + bounds.height / 2 + bounds.height * offset.y };
	var half = Math.max(get_bounds_length(bounds, direction) * scale / 2, 1e-3);
	var at = (distance) => ({ x: center.x + direction.x * distance, y: center.y + direction.y * distance });
	return { from: style == 'linear' ? at(-half) : center, to: at(half) };
}

function get_bounds_length(bounds, direction) {
	return Math.abs(bounds.width * direction.x) + Math.abs(bounds.height * direction.y);
}

/**
 * opposite of get_bounds_line()
 *
 * @returns {{angle: number, scale: number, offset: {x: number, y: number}}|null} null if line has no length
 */
export function get_bounds_settings(style, bounds, { from, to }) {
	var dx = to.x - from.x;
	var dy = to.y - from.y;
	var length = Math.hypot(dx, dy);
	if (!(length > 0)) {
		return null;
	}
	var center = style == 'linear' ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : from;
	return {
		angle: Math.atan2(-dy, dx) * 180 / Math.PI,
		scale: length * (style == 'linear' ? 1 : 2) / get_bounds_length(bounds, { x: dx / length, y: dy / length }),
		offset: {
			x: (center.x - bounds.x - bounds.width / 2) / bounds.width,
			y: (center.y - bounds.y - bounds.height / 2) / bounds.height,
		},
	};
}

/**
 * Fills area with gradient.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} style
 * @param {Array} stops valid
 * @param {{from: {x, y}, to: {x, y}, inner: number}} line from: center, if gradient is not linear
 * @param {{x, y, width, height}} area
 */
export function fill_gradient(ctx, style, stops, line, area) {
	var { from, to, inner = 0 } = line;
	var fill = (gradient, list) => {
		for (var stop of list) {
			gradient.addColorStop(clamp(stop[0], 0, 1), to_css(stop));
		}
		ctx.fillStyle = gradient;
		ctx.fillRect(area.x, area.y, area.width, area.height);
	};
	var dx = to.x - from.x;
	var dy = to.y - from.y;
	var length = Math.hypot(dx, dy);

	if (style == 'linear') {
		fill(ctx.createLinearGradient(from.x, from.y, to.x, to.y), stops);
	}
	else if (style == 'reflected') {
		//first color in center
		fill(ctx.createLinearGradient(from.x - dx, from.y - dy, to.x, to.y), [
			...reverse_stops(stops).map(([position, ...color]) => [position / 2, ...color]),
			...stops.map(([position, ...color]) => [0.5 + position / 2, ...color]),
		]);
	}
	else if (style == 'radial') {
		fill(ctx.createRadialGradient(from.x, from.y, length * inner, from.x, from.y, length), stops);
	}
	else if (style == 'angle') {
		//counterclockwise from direction of line
		fill(ctx.createConicGradient(Math.atan2(dy, dx), from.x, from.y), reverse_stops(stops));
	}
	else if (length > 0) {
		fill_diamond(ctx, stops, from, { x: dx / length, y: dy / length }, length, area, fill);
	}
}

/**
 * each quarter of diamond is linear gradient
 */
function fill_diamond(ctx, stops, center, direction, length, area, fill) {
	if (stops.some((stop) => stop[2] < 100)) {
		//quarters overlap: this would be visible, so they replace each other on own canvas
		var canvas = document.createElement('canvas');
		canvas.width = ctx.canvas.width;
		canvas.height = ctx.canvas.height;
		var own_ctx = canvas.getContext('2d');
		own_ctx.setTransform(ctx.getTransform());
		draw_quarters(own_ctx, center, direction, length, area, (gradient) => {
			for (var stop of stops) {
				gradient.addColorStop(stop[0], to_css(stop));
			}
			own_ctx.clearRect(area.x, area.y, area.width, area.height);
			own_ctx.fillStyle = gradient;
			own_ctx.fillRect(area.x, area.y, area.width, area.height);
		});
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(canvas, 0, 0);
		ctx.restore();
		return;
	}
	draw_quarters(ctx, center, direction, length, area, (gradient) => fill(gradient, stops));
}

function draw_quarters(ctx, center, direction, length, area, fill) {
	var at = (point, vector, distance) => [point.x + vector.x * distance, point.y + vector.y * distance];
	var normal = { x: -direction.y, y: direction.x };
	//center can be outside of area
	var far = (Math.hypot(area.width, area.height) + Math.hypot(area.x - center.x, area.y - center.y)) * 2;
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
			var w = { x: (u.x + v.x) * length / 2, y: (u.y + v.y) * length / 2 };
			fill(ctx.createLinearGradient(center.x, center.y, center.x + w.x, center.y + w.y));
			ctx.restore();
		}
	}
}
