/*
 * Free transform of vector layers: new layer properties that give the same result as transformation of document
 * positions, so layer stays editable. Without app state and DOM.
 *
 * Matrix is 3 x 3 by rows, normalized (see get_document_matrix() in transform-mesh.js): document -> document.
 *
 * Kinds of vector layers (chosen by tools/transform.js):
 * - rect: shape in box x, y, width, height, rotated around its center (rectangle, ellipse...): rotation, scale along
 *   its own sides, move
 * - text: like rect, but scale must be the same in both directions, sizes of letters are changed
 * - line: from (x, y) to (x + width, y + height): any change without warp, also perspective
 * - points: layer.data is list of {x, y} (polygon): any change without warp
 * - curve: layer.data is {start, cp1, cp2, end} (Bezier curve): no perspective
 * - path: layer.data is path of Pen tool, see path.js: no perspective, if it has curves
 * - strokes: layer.data is list of strokes, each list of [x, y, size, alpha?] (brush): rotation, same scale in both directions,
 *   mirror, move
 * - other kinds: only move by whole pixels
 */

const PRECISION = 1e-6;

function apply(m, x, y) {
	var w = m[6] * x + m[7] * y + m[8];
	return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/**
 * @returns {{dx: number, dy: number}|null} move, if matrix only moves
 */
export function get_translation(m) {
	if (Math.abs(m[0] - 1) < PRECISION && Math.abs(m[1]) < PRECISION && Math.abs(m[3]) < PRECISION
		&& Math.abs(m[4] - 1) < PRECISION && Math.abs(m[6]) < 1e-9 && Math.abs(m[7]) < 1e-9) {
		return { dx: m[2], dy: m[5] };
	}
	return null;
}

/**
 * @returns {{scale: number, mirror: boolean}|null} if matrix is rotation and the same scale in both directions (with
 *     mirror or not), and move
 */
function get_similarity(m) {
	if (Math.abs(m[6]) > 1e-9 || Math.abs(m[7]) > 1e-9) {
		return null;
	}
	var scale_x = Math.hypot(m[0], m[3]);
	var scale_y = Math.hypot(m[1], m[4]);
	var dot = m[0] * m[1] + m[3] * m[4];
	if (Math.abs(scale_x - scale_y) > scale_x * 0.001 || Math.abs(dot) > scale_x * scale_y * 0.001 || scale_x < PRECISION) {
		return null;
	}
	return { scale: (scale_x + scale_y) / 2, mirror: m[0] * m[4] - m[1] * m[3] < 0 };
}

/**
 * returns box (x, y, width, height, rotate) of rotated box after change, or null if it would not be rotated box
 * (skewed, mirrored, perspective)
 */
export function get_box_change(layer, m) {
	if (Math.abs(m[6]) > 1e-9 || Math.abs(m[7]) > 1e-9) {
		return null;
	}
	var angle = (layer.rotate || 0) * Math.PI / 180;
	var cos = Math.cos(angle);
	var sin = Math.sin(angle);
	//directions of box sides after change
	var a = [m[0] * cos + m[1] * sin, m[3] * cos + m[4] * sin];
	var b = [-m[0] * sin + m[1] * cos, -m[3] * sin + m[4] * cos];
	var scale_a = Math.hypot(a[0], a[1]);
	var scale_b = Math.hypot(b[0], b[1]);
	if (scale_a < PRECISION || scale_b < PRECISION || Math.abs(a[0] * b[0] + a[1] * b[1]) > scale_a * scale_b * 0.0001
		|| a[0] * b[1] - a[1] * b[0] <= 0) {
		return null;
	}
	var center = apply(m, layer.x + layer.width / 2, layer.y + layer.height / 2);
	var width = layer.width * scale_a;
	var height = layer.height * scale_b;
	var rotate = Math.atan2(a[1], a[0]) * 180 / Math.PI;
	rotate = Math.round((rotate < 0 ? rotate + 360 : rotate) * 100) / 100 % 360;
	return {
		x: center[0] - width / 2,
		y: center[1] - height / 2,
		width: width,
		height: height,
		rotate: rotate,
		scale_a: scale_a,
		scale_b: scale_b,
	};
}

/**
 * changes sizes of text: letters, space between letters and lines, stroke
 *
 * @param {Array} lines layer.data of text layer: lines, each list of spans {text, meta}
 * @param {number} scale
 * @param {number} default_size size of letters if span has no size
 * @returns {Array|null} null if format is unknown
 */
export function scale_text_data(lines, scale, default_size) {
	if (!Array.isArray(lines) || !lines.every((line) => Array.isArray(line))) {
		return null;
	}
	return lines.map((line) => line.map((span) => {
		var meta = Object.assign({}, span.meta);
		meta.size = (meta.size || default_size) * scale;
		for (var key of ['kerning', 'leading', 'stroke_size']) {
			if (typeof meta[key] == 'number') {
				meta[key] *= scale;
			}
		}
		return Object.assign({}, span, { meta: meta });
	}));
}

/**
 * Returns new properties of vector layer, or null if layer can not keep this change (it must become pixels).
 *
 * @param {object} layer
 * @param {string|null} kind see top of file
 * @param {number[]} m document matrix, see top of file
 * @param {object} [options]
 * @param {number} [options.text_size] default size of letters of text layer
 * @returns {object|null} properties for Update_layer_action
 */
export function get_vector_changes(layer, kind, m, options = {}) {
	var move = get_translation(m);
	if (move != null && kind != 'line' && kind != 'rect' && kind != 'text') {
		if (!Number.isInteger(Math.round(move.dx * 1e6) / 1e6) || !Number.isInteger(Math.round(move.dy * 1e6) / 1e6)) {
			//pixels of strokes would change
			if (kind != 'points' && kind != 'curve' && kind != 'path' && kind != 'strokes') {
				return null;
			}
		}
		else {
			return { x: layer.x + Math.round(move.dx), y: layer.y + Math.round(move.dy) };
		}
	}
	var is_affine = Math.abs(m[6]) < 1e-9 && Math.abs(m[7]) < 1e-9;

	if (kind == 'rect' || kind == 'text') {
		if (!(layer.width > 0 && layer.height > 0)) {
			return null;
		}
		var box = get_box_change(layer, m);
		if (box == null) {
			return null;
		}
		var changes = {
			x: Math.round(box.x * 100) / 100,
			y: Math.round(box.y * 100) / 100,
			width: Math.round(box.width * 100) / 100,
			height: Math.round(box.height * 100) / 100,
			rotate: box.rotate,
		};
		if (kind == 'text') {
			if (Math.abs(box.scale_a - box.scale_b) > box.scale_a * 0.002) {
				return null;
			}
			var scale = (box.scale_a + box.scale_b) / 2;
			if (Math.abs(scale - 1) > 1e-4) {
				var data = scale_text_data(layer.data, scale, options.text_size || 40);
				if (data == null) {
					return null;
				}
				changes.data = data;
			}
		}
		return changes;
	}

	if (kind == 'line') {
		var start = apply(m, layer.x, layer.y);
		var end = apply(m, layer.x + layer.width, layer.y + layer.height);
		var round = (value) => Math.round(value * 100) / 100;
		return { x: round(start[0]), y: round(start[1]), width: round(end[0] - start[0]), height: round(end[1] - start[1]) };
	}

	var map_point = (point) => {
		if (point == null || point.x == null || point.y == null) {
			return point;
		}
		var [x, y] = apply(m, layer.x + point.x, layer.y + point.y);
		return Object.assign({}, point, { x: Math.round((x - layer.x) * 100) / 100, y: Math.round((y - layer.y) * 100) / 100 });
	};
	if (kind == 'points' && Array.isArray(layer.data)) {
		return { data: layer.data.map(map_point) };
	}
	if (kind == 'curve' && is_affine && layer.data != null && typeof layer.data == 'object') {
		var curve = {};
		for (var key in layer.data) {
			curve[key] = map_point(layer.data[key]);
		}
		return { data: curve };
	}
	if (kind == 'path' && (is_affine || layer.data.points.every((point) => point.cp1 == null && point.cp2 == null))) {
		return {
			data: {
				...layer.data,
				points: layer.data.points.map((point) => ({ ...map_point(point), cp1: map_point(point.cp1), cp2: map_point(point.cp2) })),
			},
		};
	}
	if (kind == 'strokes' && Array.isArray(layer.data)) {
		var similarity = get_similarity(m);
		if (similarity == null) {
			return null;
		}
		var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
		var strokes = layer.data.map((stroke) => stroke.map(([x, y, size, ...rest]) => {
			var point = apply(m, layer.x + x, layer.y + y);
			left = Math.min(left, point[0]);
			top = Math.min(top, point[1]);
			right = Math.max(right, point[0]);
			bottom = Math.max(bottom, point[1]);
			return [point[0], point[1], size * similarity.scale, ...rest];
		}));
		if (left == Infinity) {
			return null;
		}
		//whole pixels, so position of layer stays integer
		left = Math.floor(left);
		top = Math.floor(top);
		var round2 = (value) => Math.round(value * 100) / 100;
		return {
			x: left,
			y: top,
			width: Math.ceil(right) - left,
			height: Math.ceil(bottom) - top,
			data: strokes.map((stroke) => stroke.map(([x, y, size, ...rest]) => [round2(x - left), round2(y - top), round2(size), ...rest])),
		};
	}
	return null;
}
