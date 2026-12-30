/*
 * Editable path of Pen tool, without app state and DOM. Functions do not change given data, they return new one.
 *
 * Path: {closed: bool, points: [point]}
 * Point: {x, y, cp1, cp2, smooth}
 * - cp1, cp2: {x, y} or null - control points of curve before and after this point, same coordinates as point
 * - smooth: both control points are kept on one line
 */

//parts of curve that are checked to find the closest place, or length
const STEPS = 24;

function round(value) {
	return Math.round(value * 100) / 100;
}

function round_point(point) {
	return { x: round(point.x), y: round(point.y) };
}

function mix(a, b, t) {
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * @param {object} data anything
 * @returns {boolean}
 */
export function is_path(data) {
	return data != null && Array.isArray(data.points);
}

/**
 * @returns {{index: number, next: number, is_line: boolean, curve: object[]}[]} parts between points, curve is
 *     [start, control, control, end]
 */
export function get_segments(data) {
	var { points, closed } = data;
	var result = [];
	for (var index = 0; index < points.length; index++) {
		var next = (index + 1) % points.length;
		if (points.length < 2 || (next == 0 && !closed)) {
			break;
		}
		var start = points[index];
		var end = points[next];
		result.push({
			index, next,
			is_line: start.cp2 == null && end.cp1 == null,
			curve: [start, start.cp2 || start, end.cp1 || end, end],
		});
	}
	return result;
}

/**
 * adds path to canvas context or Path2D
 *
 * @param {CanvasRenderingContext2D|Path2D} target
 * @param {object} data
 * @param {number} x position of layer
 * @param {number} y
 */
export function trace_path(target, data, x, y) {
	if (data.points.length == 0) {
		return;
	}
	target.moveTo(x + data.points[0].x, y + data.points[0].y);
	for (var { is_line, curve: [, a, b, end] } of get_segments(data)) {
		if (is_line) {
			target.lineTo(x + end.x, y + end.y);
		}
		else {
			target.bezierCurveTo(x + a.x, y + a.y, x + b.x, y + b.y, x + end.x, y + end.y);
		}
	}
	if (data.closed && data.points.length > 1) {
		target.closePath();
	}
}

function get_curve_point([a, b, c, d], t) {
	var s = 1 - t;
	var get = (key) => s * s * s * a[key] + 3 * s * s * t * b[key] + 3 * s * t * t * c[key] + t * t * t * d[key];
	return { x: get('x'), y: get('y') };
}

/**
 * @returns {{x: number, y: number, width: number, height: number}|null} exact box of curves, without width of border
 */
export function get_path_bounds(data) {
	var xs = data.points.map((point) => point.x);
	var ys = data.points.map((point) => point.y);
	if (xs.length == 0) {
		return null;
	}
	for (var { is_line, curve } of get_segments(data)) {
		if (is_line) {
			continue;
		}
		for (var key of ['x', 'y']) {
			//where derivative is 0
			var [p0, p1, p2, p3] = curve.map((point) => point[key]);
			var a = p3 - 3 * p2 + 3 * p1 - p0;
			var b = 2 * (p2 - 2 * p1 + p0);
			var c = p1 - p0;
			var root = Math.sqrt(b * b - 4 * a * c);
			var places = Math.abs(a) < 1e-9 ? [-c / b] : [(-b + root) / (2 * a), (-b - root) / (2 * a)];
			for (var t of places) {
				if (t > 0 && t < 1) {
					(key == 'x' ? xs : ys).push(get_curve_point(curve, t)[key]);
				}
			}
		}
	}
	var x = Math.min(...xs);
	var y = Math.min(...ys);
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export function get_path_length(data) {
	var length = 0;
	for (var { is_line, curve } of get_segments(data)) {
		var steps = is_line ? 1 : STEPS;
		var last = curve[0];
		for (var i = 1; i <= steps; i++) {
			var point = get_curve_point(curve, i / steps);
			length += Math.hypot(point.x - last.x, point.y - last.y);
			last = point;
		}
	}
	return length;
}

/**
 * finds place of path that is the closest to position
 *
 * @param {object} data
 * @param {{x: number, y: number}} position same coordinates as points
 * @returns {{index: number, t: number, distance: number}|null} segment after point index, t - place in it (0-1)
 */
export function find_on_path(data, position) {
	var best = null;
	for (let { index, curve } of get_segments(data)) {
		let check = (t) => {
			var point = get_curve_point(curve, t);
			var distance = Math.hypot(point.x - position.x, point.y - position.y);
			if (best == null || distance < best.distance) {
				best = { index, t, distance };
			}
		};
		for (let i = 0; i <= STEPS; i++) {
			check(i / STEPS);
		}
		if (best.index == index) {
			//more exact
			for (let step = 0.5 / STEPS; step > 1e-4; step /= 2) {
				let { t } = best;
				check(Math.max(0, t - step));
				check(Math.min(1, t + step));
			}
		}
	}
	return best;
}

/**
 * adds point to segment, shape of path does not change
 *
 * @param {object} data
 * @param {number} index segment, see find_on_path(). New point is after this one.
 * @param {number} t
 * @returns {object} new data
 */
export function split_path(data, index, t) {
	var { next, is_line, curve: [a, b, c, d] } = get_segments(data)[index];
	var points = [...data.points];
	if (is_line) {
		points.splice(index + 1, 0, { ...round_point(mix(a, d, t)), cp1: null, cp2: null, smooth: false });
		return { ...data, points };
	}
	var ab = mix(a, b, t);
	var bc = mix(b, c, t);
	var cd = mix(c, d, t);
	var abc = mix(ab, bc, t);
	var bcd = mix(bc, cd, t);
	points[index] = { ...points[index], cp2: points[index].cp2 && round_point(ab) };
	points[next] = { ...points[next], cp1: points[next].cp1 && round_point(cd) };
	points.splice(index + 1, 0, {
		...round_point(mix(abc, bcd, t)), cp1: round_point(abc), cp2: round_point(bcd), smooth: true,
	});
	return { ...data, points };
}

/**
 * @returns {object} the same shape, drawn from other end
 */
export function reverse_path(data) {
	return { ...data, points: data.points.map((point) => ({ ...point, cp1: point.cp2, cp2: point.cp1 })).reverse() };
}

/**
 * @returns {object} new data with one point replaced
 */
export function replace_point(data, index, point) {
	var points = [...data.points];
	points[index] = point;
	return { ...data, points };
}

export function remove_point(data, index) {
	return { ...data, points: data.points.filter((point, i) => i != index) };
}

/**
 * moves point together with its control points
 */
export function move_anchor(point, x, y) {
	var move = (item) => item && { x: round(item.x + x - point.x), y: round(item.y + y - point.y) };
	return { ...point, x, y, cp1: move(point.cp1), cp2: move(point.cp2) };
}

/**
 * smooth point with control points of the same length
 *
 * @param {object} point
 * @param {{x: number, y: number}} position of cp2
 */
export function pull_handles(point, position) {
	return {
		...point,
		cp1: { x: 2 * point.x - position.x, y: 2 * point.y - position.y },
		cp2: { x: position.x, y: position.y },
		smooth: true,
	};
}

/**
 * moves one control point, the other one of smooth point stays on the same line and keeps its length
 *
 * @param {object} point
 * @param {string} key cp1 or cp2
 * @param {{x: number, y: number}} position
 * @param {boolean} is_separate the other one is not changed, point becomes corner
 */
export function move_handle(point, key, position, is_separate) {
	var other_key = key == 'cp1' ? 'cp2' : 'cp1';
	var other = point[other_key];
	var result = { ...point, [key]: { x: position.x, y: position.y }, smooth: point.smooth && !is_separate };
	var length = Math.hypot(position.x - point.x, position.y - point.y);
	if (result.smooth && other != null && length > 0) {
		var scale = Math.hypot(other.x - point.x, other.y - point.y) / length;
		result[other_key] = round_point({
			x: point.x - (position.x - point.x) * scale,
			y: point.y - (position.y - point.y) * scale,
		});
	}
	return result;
}

/**
 * corner becomes smooth, other point becomes corner
 *
 * @param {object} data
 * @param {number} index
 * @returns {object} new data
 */
export function convert_point(data, index) {
	var { points, closed } = data;
	var point = points[index];
	if (point.cp1 != null || point.cp2 != null) {
		return replace_point(data, index, { ...point, cp1: null, cp2: null, smooth: false });
	}
	var count = points.length;
	var before = index > 0 || closed ? points[(index - 1 + count) % count] : point;
	var after = index < count - 1 || closed ? points[(index + 1) % count] : point;
	//direction from previous point to next one, each side has third of distance to its neighbour
	var length = Math.hypot(after.x - before.x, after.y - before.y);
	if (length == 0) {
		return data;
	}
	var get_control = (neighbour, sign) => {
		var size = Math.hypot(neighbour.x - point.x, neighbour.y - point.y) / 3 / length * sign;
		return neighbour === point ? null
			: round_point({ x: point.x + (after.x - before.x) * size, y: point.y + (after.y - before.y) * size });
	};
	return replace_point(data, index, { ...point, cp1: get_control(before, -1), cp2: get_control(after, 1), smooth: true });
}
