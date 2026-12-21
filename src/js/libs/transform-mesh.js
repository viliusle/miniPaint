/*
 * Free transform (scale, rotate, skew, distort, perspective, warp): math without app state and DOM.
 *
 * Shape of transformed image is {quad, warp}, immutable:
 * - quad: 4 corners [x, y] in document, clockwise from top left corner of image
 * - warp: null, or 16 control points [u, v] of bicubic Bezier surface, 4 rows of 4. They are in "unit space": whole image
 *   is square 0-1, so points of not warped image are 0, 1/3, 2/3, 1.
 * - source: optional, only when one shape transforms several images (layers, selected pixels): affine matrix
 *   [a, b, c, d, e, f] (like DOMMatrix) from unit space of this image to unit space of the shape. Use get_item_shape().
 * Point of image is moved by source matrix and warp first, then perspective transformation puts unit square on quad.
 *
 * create_mesh() divides result into triangles. They are drawn by WebGL (transform-gl.js), or by draw_mesh() here (fallback
 * and reference), so sampling in these 2 files must match.
 */

const WARP_CELLS = 40; //divisions of warped image

/**
 * @returns {number[][]} control points that change nothing
 */
export function get_default_warp() {
	var points = [];
	for (var y = 0; y < 4; y++) {
		for (var x = 0; x < 4; x++) {
			points.push([x / 3, y / 3]);
		}
	}
	return points;
}

/**
 * returns perspective matrix (3 x 3, by rows) that puts unit square on quad
 *
 * @param {number[][]} quad
 * @returns {number[]}
 */
export function get_quad_matrix(quad) {
	var [p0, p1, p2, p3] = quad;
	var dx1 = p1[0] - p2[0];
	var dx2 = p3[0] - p2[0];
	var dy1 = p1[1] - p2[1];
	var dy2 = p3[1] - p2[1];
	var sx = p0[0] - p1[0] + p2[0] - p3[0];
	var sy = p0[1] - p1[1] + p2[1] - p3[1];
	var determinant = dx1 * dy2 - dx2 * dy1;
	var g = (sx * dy2 - dx2 * sy) / determinant;
	var h = (dx1 * sy - sx * dy1) / determinant;
	return [
		p1[0] - p0[0] + g * p1[0], p3[0] - p0[0] + h * p3[0], p0[0],
		p1[1] - p0[1] + g * p1[1], p3[1] - p0[1] + h * p3[1], p0[1],
		g, h, 1,
	];
}

/**
 * returns inverse matrix, not normalized (only ratios of results matter)
 */
export function invert_matrix(m) {
	return [
		m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
		m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
		m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3],
	];
}

export function apply_matrix(m, point) {
	var w = m[6] * point[0] + m[7] * point[1] + m[8];
	return [
		(m[0] * point[0] + m[1] * point[1] + m[2]) / w,
		(m[3] * point[0] + m[4] * point[1] + m[5]) / w,
	];
}

function bernstein(t) {
	var s = 1 - t;
	return [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
}

/**
 * returns how much each of 16 control points moves the point of image
 */
export function get_warp_weights(u, v) {
	var a = bernstein(u);
	var b = bernstein(v);
	var weights = [];
	for (var y = 0; y < 4; y++) {
		for (var x = 0; x < 4; x++) {
			weights.push(a[x] * b[y]);
		}
	}
	return weights;
}

/**
 * @returns {number[]} warped position of image point, in unit space
 */
export function get_warped_point(warp, u, v) {
	if (warp == null) {
		return [u, v];
	}
	var result = [0, 0];
	get_warp_weights(u, v).forEach((weight, i) => {
		result[0] += warp[i][0] * weight;
		result[1] += warp[i][1] * weight;
	});
	return result;
}

/**
 * Returns control points changed so that image point (u, v) moves by given distance. Points that are near it change most.
 *
 * @param {number[][]} warp
 * @param {number} u
 * @param {number} v
 * @param {number} dx in unit space
 * @param {number} dy
 * @returns {number[][]}
 */
export function drag_warp_surface(warp, u, v, dx, dy) {
	var weights = get_warp_weights(u, v);
	var total = weights.reduce((sum, weight) => sum + weight * weight, 0);
	return warp.map((point, i) => [point[0] + dx * weights[i] / total, point[1] + dy * weights[i] / total]);
}

/**
 * @returns {number[]} position of image point in unit space of shape quad: after source matrix and warp
 */
export function get_shape_point(shape, u, v) {
	var m = shape.source;
	if (m != null) {
		[u, v] = [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
	}
	return get_warped_point(shape.warp, u, v);
}

/**
 * Returns shape of one image that is transformed together with others: shape of all of them, and position of this image
 * in it. Without warp, result is simple quad (perspective of a part is also perspective).
 *
 * @param {{quad: number[][], warp: number[][]|null}} shape
 * @param {number[]|null} source affine matrix [a, b, c, d, e, f]: unit space of image -> unit space of shape
 * @returns {{quad: number[][], warp: number[][]|null, source: number[]|undefined}}
 */
export function get_item_shape(shape, source) {
	if (source == null || is_identity(source)) {
		return { quad: shape.quad, warp: shape.warp };
	}
	if (shape.warp == null) {
		var matrix = get_quad_matrix(shape.quad);
		var item = { quad: shape.quad, warp: null, source: source };
		return { quad: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => apply_matrix(matrix, get_shape_point(item, u, v))), warp: null };
	}
	return { quad: shape.quad, warp: shape.warp, source: source };
}

function is_identity(m) {
	return [1, 0, 0, 1, 0, 0].every((value, i) => Math.abs(m[i] - value) < 1e-9);
}

/**
 * returns matrix of document positions: where each point goes when original quad becomes new one (no warp)
 *
 * @param {number[][]} original quad
 * @param {number[][]} quad
 * @returns {number[]} 3 x 3, by rows, normalized (last value 1)
 */
export function get_document_matrix(original, quad) {
	var m = multiply_matrix(get_quad_matrix(quad), invert_matrix(get_quad_matrix(original)));
	return m.map((value) => value / m[8]);
}

export function multiply_matrix(a, b) {
	var result = [];
	for (var row = 0; row < 3; row++) {
		for (var column = 0; column < 3; column++) {
			result.push(a[row * 3] * b[column] + a[row * 3 + 1] * b[3 + column] + a[row * 3 + 2] * b[6 + column]);
		}
	}
	return result;
}

/**
 * true if matrix (normalized) has no perspective
 */
export function is_affine_matrix(m) {
	return Math.abs(m[6]) < 1e-9 && Math.abs(m[7]) < 1e-9;
}

/**
 * Returns position, size and rotation of quad, as in fields of free transform: average sides of quad are its width and
 * height, (x, y) is top left corner before rotation around center.
 *
 * @param {number[][]} quad
 * @returns {{x: number, y: number, width: number, height: number, angle: number, center: number[], a: number[], b: number[]}}
 *     a, b: directions of top and left sides
 */
export function get_quad_frame(quad) {
	var [p0, p1, p2, p3] = quad;
	var a = [(p1[0] - p0[0] + p2[0] - p3[0]) / 2, (p1[1] - p0[1] + p2[1] - p3[1]) / 2];
	var b = [(p3[0] - p0[0] + p2[0] - p1[0]) / 2, (p3[1] - p0[1] + p2[1] - p1[1]) / 2];
	var center = [0, 1].map((i) => (p0[i] + p1[i] + p2[i] + p3[i]) / 4);
	var width = Math.hypot(a[0], a[1]);
	var height = Math.hypot(b[0], b[1]);
	var angle = Math.atan2(a[1], a[0]) * 180 / Math.PI;
	return {
		x: center[0] - width / 2,
		y: center[1] - height / 2,
		width: width,
		height: height,
		angle: angle,
		center: center,
		a: a,
		b: b,
	};
}

/**
 * returns quad with other position, size or rotation (fields of get_quad_frame()), shape of quad is kept
 *
 * @param {number[][]} quad
 * @param {object} values some of x, y, width, height, angle
 * @returns {number[][]}
 */
export function set_quad_frame(quad, values) {
	var frame = get_quad_frame(quad);
	var target = Object.assign({}, frame, values);
	var { a, b } = frame;
	var determinant = a[0] * b[1] - a[1] * b[0];
	if (Math.abs(determinant) < 1e-9 || !(target.width > 0) || !(target.height > 0)) {
		return quad;
	}
	var scale_a = target.width / frame.width;
	var scale_b = target.height / frame.height;
	var turn = (target.angle - frame.angle) * Math.PI / 180;
	var cos = Math.cos(turn);
	var sin = Math.sin(turn);
	var center = [target.x + target.width / 2, target.y + target.height / 2];
	return quad.map(([x, y]) => {
		x -= frame.center[0];
		y -= frame.center[1];
		//as parts of a and b
		var part_a = (x * b[1] - y * b[0]) / determinant * scale_a;
		var part_b = (y * a[0] - x * a[1]) / determinant * scale_b;
		var dx = part_a * a[0] + part_b * b[0];
		var dy = part_a * a[1] + part_b * b[1];
		return [center[0] + dx * cos - dy * sin, center[1] + dx * sin + dy * cos];
	});
}

/**
 * true if all corners turn to the same side: perspective of such quad is possible
 */
export function is_convex(quad) {
	var sign = 0;
	for (var i = 0; i < 4; i++) {
		var a = quad[i];
		var b = quad[(i + 1) % 4];
		var c = quad[(i + 2) % 4];
		var ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
		var bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
		var cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
		if (ab < 0.5 || bc < 0.5 || Math.abs(cross) / (ab * bc) < 0.005) {
			return false;
		}
		if (sign != 0 && Math.sign(cross) != sign) {
			return false;
		}
		sign = Math.sign(cross);
	}
	return true;
}

/**
 * true if opposite sides are parallel: no perspective
 */
export function is_parallelogram(quad) {
	return Math.abs(quad[0][0] - quad[1][0] + quad[2][0] - quad[3][0]) < 0.001
		&& Math.abs(quad[0][1] - quad[1][1] + quad[2][1] - quad[3][1]) < 0.001;
}

/**
 * returns size, position and rotation of layer that looks like the shape, or null if it is not possible (skewed, mirrored,
 * distorted)
 *
 * @param {{quad: number[][], warp: number[][]|null}} shape
 * @returns {{x: number, y: number, width: number, height: number, rotate: number}|null}
 */
export function get_layer_geometry(shape) {
	var [p0, p1, p2, p3] = shape.quad;
	if (shape.warp != null || !is_parallelogram(shape.quad)) {
		return null;
	}
	var a = [p1[0] - p0[0], p1[1] - p0[1]];
	var b = [p3[0] - p0[0], p3[1] - p0[1]];
	var width = Math.hypot(a[0], a[1]);
	var height = Math.hypot(b[0], b[1]);
	if (Math.abs(a[0] * b[0] + a[1] * b[1]) / (width * height) > 0.0001 || a[0] * b[1] - a[1] * b[0] <= 0) {
		return null;
	}
	var rotate = Math.atan2(a[1], a[0]) * 180 / Math.PI;
	return {
		x: (p0[0] + p2[0]) / 2 - width / 2,
		y: (p0[1] + p2[1]) / 2 - height / 2,
		width: width,
		height: height,
		rotate: rotate < 0 ? rotate + 360 : rotate,
	};
}

/**
 * divides transformed image into triangles
 *
 * @param {{quad: number[][], warp: number[][]|null}} shape
 * @param {number} [margin] area around the image that is also included, in pixels of document, for soft edges
 * @returns {{vertices: Float32Array, indexes: Uint16Array, columns: int}|null} vertices: 5 values each - x * w, y * w, w
 *     (document, w = perspective), u, v (image, 0-1). null if perspective is not possible
 */
export function create_mesh(shape, margin = 0) {
	var matrix = get_quad_matrix(shape.quad);
	var cells = shape.warp != null ? WARP_CELLS : 1;
	//margin as part of image
	var [p0, p1, p2, p3] = shape.source == null ? shape.quad
		: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => apply_matrix(matrix, get_shape_point(shape, u, v)));
	var distance = (a, b) => Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
	var margin_u = Math.min(0.25, margin / Math.min(distance(p0, p1), distance(p2, p3)));
	var margin_v = Math.min(0.25, margin / Math.min(distance(p0, p3), distance(p1, p2)));

	var get_positions = (part) => {
		var list = [];
		for (var i = 0; i <= cells; i++) {
			list.push(i / cells);
		}
		return part > 0 ? [-part, ...list, 1 + part] : list;
	};
	var us = get_positions(margin_u);
	var vs = get_positions(margin_v);
	var columns = us.length;
	var vertices = new Float32Array(columns * vs.length * 5);
	var k = 0;
	for (var v of vs) {
		for (var u of us) {
			var [x, y] = get_shape_point(shape, u, v);
			var w = matrix[6] * x + matrix[7] * y + 1;
			if (!(w > 0.001)) {
				return null;
			}
			vertices[k++] = matrix[0] * x + matrix[1] * y + matrix[2];
			vertices[k++] = matrix[3] * x + matrix[4] * y + matrix[5];
			vertices[k++] = w;
			vertices[k++] = u;
			vertices[k++] = v;
		}
	}
	var indexes = new Uint16Array((columns - 1) * (vs.length - 1) * 6);
	k = 0;
	for (var row = 0; row < vs.length - 1; row++) {
		for (var column = 0; column < columns - 1; column++) {
			var i = row * columns + column;
			indexes.set([i, i + 1, i + columns, i + 1, i + columns + 1, i + columns], k);
			k += 6;
		}
	}
	return { vertices: vertices, indexes: indexes, columns: columns };
}

/**
 * returns rectangle that contains transformed image, or null if shape is not possible
 *
 * @param {{quad: number[][], warp: number[][]|null}} shape
 * @returns {{x: int, y: int, width: int, height: int}|null}
 */
export function get_bounds(shape) {
	if (!is_convex(shape.quad)) {
		return null;
	}
	var mesh = create_mesh(shape);
	if (mesh == null) {
		return null;
	}
	var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
	var vertices = mesh.vertices;
	for (var i = 0; i < vertices.length; i += 5) {
		var x = vertices[i] / vertices[i + 2];
		var y = vertices[i + 1] / vertices[i + 2];
		left = Math.min(left, x);
		right = Math.max(right, x);
		top = Math.min(top, y);
		bottom = Math.max(bottom, y);
	}
	//precision errors must not add a row of empty pixels
	left = Math.floor(left + 0.01);
	top = Math.floor(top + 0.01);
	return {
		x: left,
		y: top,
		width: Math.max(1, Math.ceil(right - 0.01) - left),
		height: Math.max(1, Math.ceil(bottom - 0.01) - top),
	};
}

/**
 * returns image point that is at given document position, or null if position is outside of image
 *
 * @param {object} mesh from create_mesh()
 * @param {number} x
 * @param {number} y
 * @returns {number[]|null} [u, v]
 */
export function find_image_point(mesh, x, y) {
	var result = null;
	for_each_triangle(mesh, { x: 0, y: 0 }, 1, (triangle) => {
		var weights = triangle.get_weights(x, y);
		if (weights.every((weight) => weight >= -0.000001)) {
			//later triangles are above
			var w = triangle.get_value(2, weights);
			result = [triangle.get_value(0, weights) / w, triangle.get_value(1, weights) / w];
		}
	});
	return result;
}

/**
 * Calls function for each triangle, with functions for interpolation inside of it. Values: 0 = u / w, 1 = v / w, 2 = 1 / w,
 * they change linearly on screen.
 */
function for_each_triangle(mesh, offset, scale, callback) {
	var { vertices, indexes } = mesh;
	for (var t = 0; t < indexes.length; t += 3) {
		let p = [0, 1, 2].map((n) => {
			var i = indexes[t + n] * 5;
			var w = vertices[i + 2];
			return {
				x: (vertices[i] / w - offset.x) * scale,
				y: (vertices[i + 1] / w - offset.y) * scale,
				values: [vertices[i + 3] / w, vertices[i + 4] / w, 1 / w],
			};
		});
		let area = (p[1].x - p[0].x) * (p[2].y - p[0].y) - (p[1].y - p[0].y) * (p[2].x - p[0].x);
		if (Math.abs(area) < 1e-9) {
			continue;
		}
		let edge = (a, b, x, y) => ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / area;
		callback({
			points: p,
			area: area,
			get_weights: (x, y) => [edge(p[1], p[2], x, y), edge(p[2], p[0], x, y), edge(p[0], p[1], x, y)],
			get_value: (n, weights) => p[0].values[n] * weights[0] + p[1].values[n] * weights[1] + p[2].values[n] * weights[2],
		});
	}
}

/**
 * Draws transformed image on CPU. Same result as WebGL version, only smaller images are sampled differently.
 *
 * @param {{width: int, height: int, data: Uint8ClampedArray}} image
 * @param {object} mesh from create_mesh(), with margin
 * @param {{x: number, y: number, width: int, height: int}} area part of document to draw: position in document, size in
 *     result pixels
 * @param {number} scale result pixels in 1 document pixel
 * @param {boolean} soft_edges false: image is not cut at its edges, edge pixels are repeated in margin
 * @returns {Uint8ClampedArray} RGBA, area size
 */
export function draw_mesh(image, mesh, area, scale, soft_edges) {
	var { width, height } = area;
	var result = new Float32Array(width * height * 4); //premultiplied, 0-255
	var color = [0, 0, 0, 0];
	var clamp = (value, min, max) => value < min ? min : (value > max ? max : value);

	var sample = function (u, v) {
		//bilinear, premultiplied
		var x = clamp(u * image.width - 0.5, 0, image.width - 1);
		var y = clamp(v * image.height - 0.5, 0, image.height - 1);
		var x0 = Math.floor(x);
		var y0 = Math.floor(y);
		var fx = x - x0;
		var fy = y - y0;
		color.fill(0);
		for (var n = 0; n < 4; n++) {
			var weight = (n & 1 ? fx : 1 - fx) * (n & 2 ? fy : 1 - fy);
			if (weight == 0) {
				continue;
			}
			var i = ((y0 + (n >> 1)) * image.width + x0 + (n & 1)) * 4;
			var alpha = image.data[i + 3] * weight;
			color[0] += image.data[i] * alpha / 255;
			color[1] += image.data[i + 1] * alpha / 255;
			color[2] += image.data[i + 2] * alpha / 255;
			color[3] += alpha;
		}
	};

	for_each_triangle(mesh, area, scale, (triangle) => {
		var p = triangle.points;
		var left = Math.max(0, Math.floor(Math.min(p[0].x, p[1].x, p[2].x)));
		var right = Math.min(width - 1, Math.ceil(Math.max(p[0].x, p[1].x, p[2].x)));
		var top = Math.max(0, Math.floor(Math.min(p[0].y, p[1].y, p[2].y)));
		var bottom = Math.min(height - 1, Math.ceil(Math.max(p[0].y, p[1].y, p[2].y)));
		if (right < left || bottom < top) {
			return;
		}
		//pixel exactly on the edge belongs only to one of 2 triangles
		var sign = Math.sign(triangle.area);
		var is_owner = [[1, 2], [2, 0], [0, 1]].map(([a, b]) => {
			var dx = (p[b].x - p[a].x) * sign;
			var dy = (p[b].y - p[a].y) * sign;
			return dy < 0 || (dy == 0 && dx > 0);
		});
		//values change by the same step in each pixel
		var start = triangle.get_weights(0, 0);
		var step_x = triangle.get_weights(1, 0).map((value, i) => value - start[i]);
		var step_y = triangle.get_weights(0, 1).map((value, i) => value - start[i]);
		var get_plane = (n) => [triangle.get_value(n, step_x), triangle.get_value(n, step_y)];
		var [pu, pv, pw] = [get_plane(0), get_plane(1), get_plane(2)];

		for (var y = top; y <= bottom; y++) {
			for (var x = left; x <= right; x++) {
				var weights = triangle.get_weights(x + 0.5, y + 0.5);
				if (weights.some((weight, i) => weight < 0 || (weight == 0 && !is_owner[i]))) {
					continue;
				}
				var w = triangle.get_value(2, weights);
				var u = triangle.get_value(0, weights) / w;
				var v = triangle.get_value(1, weights) / w;
				var coverage = 1;
				if (soft_edges) {
					//how much u and v change in one pixel
					var du = Math.hypot((pu[0] - u * pw[0]) / w, (pu[1] - u * pw[1]) / w);
					var dv = Math.hypot((pv[0] - v * pw[0]) / w, (pv[1] - v * pw[1]) / w);
					coverage = clamp(Math.min(u, 1 - u) / du + 0.5, 0, 1) * clamp(Math.min(v, 1 - v) / dv + 0.5, 0, 1);
					if (coverage == 0) {
						continue;
					}
				}
				sample(u, v);
				var k = (y * width + x) * 4;
				var rest = 1 - color[3] * coverage / 255;
				for (var c = 0; c < 4; c++) {
					result[k + c] = color[c] * coverage + result[k + c] * rest;
				}
			}
		}
	});

	var pixels = new Uint8ClampedArray(width * height * 4);
	for (var i = 0; i < pixels.length; i += 4) {
		var alpha = result[i + 3];
		if (alpha > 0) {
			pixels[i] = result[i] * 255 / alpha;
			pixels[i + 1] = result[i + 1] * 255 / alpha;
			pixels[i + 2] = result[i + 2] * 255 / alpha;
			pixels[i + 3] = alpha;
		}
	}
	return pixels;
}
