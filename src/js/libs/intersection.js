/**
 * These functions were adapted from another library called Intersection.js
 * Pulling only what we need instead of the entire library.
 * @website https://github.com/rawify/Intersection.js/
 * @license MIT https://github.com/rawify/Intersection.js/blob/main/LICENSE
 */

const TAU = 2 * Math.PI;
const COEFF_EPS = 1e-14;
const EPS = 1e-12;
const PARAM_EPS = 1e-9;

function between01(t, eps = EPS) {
	return -eps <= t && t <= 1 + eps;
}

function clamp(value, lo, hi) {
	return value < lo ? lo : value > hi ? hi : value;
}

export function clamp01(t) {
	return clamp(t, 0, 1);
}

function normalize_angle(angle) {
	const wrapped = angle % TAU;
	if (wrapped >= 0) return wrapped;
	const shifted = wrapped + TAU;
	return shifted >= TAU ? 0 : shifted;
}

function bounds_of_segment(a_x, a_y, b_x, b_y) {
	return {
		min_x: Math.min(a_x, b_x),
		min_y: Math.min(a_y, b_y),
		max_x: Math.max(a_x, b_x),
		max_y: Math.max(a_y, b_y),
	};
}

function bounds_of_circle(x, y, r) {
	return {
		min_x: x - r,
		min_y: y - r,
		max_x: x + r,
		max_y: y + r,
	};
}

function rel_eps(scale, eps = EPS) {
	return eps * Math.max(1, Math.abs(scale));
}

function bounds_overlap(a, b, eps) {
	const tolerance = eps ?? rel_eps(Math.max(
		Math.abs(a.min_x),
		Math.abs(a.max_x),
		Math.abs(a.min_y),
		Math.abs(a.max_y),
		Math.abs(b.min_x),
		Math.abs(b.max_x),
		Math.abs(b.min_y),
		Math.abs(b.max_y),
	));

	return a.min_x <= b.max_x + tolerance
		&& b.min_x <= a.max_x + tolerance
		&& a.min_y <= b.max_y + tolerance
		&& b.min_y <= a.max_y + tolerance;
}

function poly_trim(coeffs) {
	let max_abs = 0;
	for (const c of coeffs) {
		const abs = Math.abs(c);
		if (abs > max_abs) max_abs = abs;
	}
	if (max_abs === 0) return [0];

	let start = 0;
	const limit = COEFF_EPS * max_abs;
	while (start < coeffs.length - 1 && Math.abs(coeffs[start]) <= limit) start++;
	return coeffs.slice(start);
}

function linear_or_constant_roots(trimmed) {
	return trimmed.length === 2 ? [-trimmed[1] / trimmed[0]] : [];
}

export function quadratic_roots(a, b, c) {
	const trimmed = poly_trim([a, b, c]);
	if (trimmed.length < 3) return linear_or_constant_roots(trimmed);

	const [qa, qb, qc] = trimmed;
	const discriminant = qb * qb - 4 * qa * qc;
	const scale = qb * qb + Math.abs(4 * qa * qc);

	if (discriminant < -COEFF_EPS * scale) return [];

	if (Math.abs(discriminant) <= COEFF_EPS * scale) return [-qb / (2 * qa)];

	const root = Math.sqrt(discriminant);
	const q = qb >= 0 ? -0.5 * (qb + root) : -0.5 * (qb - root);
	const x1 = q / qa;
	const x2 = qc / q;
	return x1 <= x2 ? [x1, x2] : [x2, x1];
}

function unit_circle_segment_params(a_x, a_y, b_x, b_y) {
	const vx = b_x - a_x;
	const vy = b_y - a_y;

	return quadratic_roots(
		vx * vx + vy * vy,
		2 * (a_x * vx + a_y * vy),
		a_x * a_x + a_y * a_y - 1,
	);
}

export function point_distance(a_x, a_y, b_x, b_y) {
	const a = b_x - a_x;
	const b = b_y - a_y;
	return Math.sqrt(a * a + b * b);
}

export function point_in_bounds(a_x, a_y, min_x, max_x, min_y, max_y) {
	return (
		a_x >= min_x
		&& a_x <= max_x
		&& a_y >= min_y
		&& a_y <= max_y
	);
}

export function segment_intersects_segment(
	a1_x, a1_y, b1_x, b1_y, a2_x, a2_y, b2_x, b2_y
) {
	if (
		!Number.isFinite(a1_x) || !Number.isFinite(a1_y)
		|| !Number.isFinite(b1_x) || !Number.isFinite(b1_y)
		|| !Number.isFinite(a2_x) || !Number.isFinite(a2_y)
		|| !Number.isFinite(b2_x) || !Number.isFinite(b2_y)
	) {
		return [];
	}
	if (!bounds_overlap(bounds_of_segment(a1_x, a1_y, b1_x, b1_y),bounds_of_segment(a2_x, a2_y, b2_x, b2_y))) return [];

	const ux = b1_x - a1_x;
	const uy = b1_y - a1_y;
	const vx = b2_x - a2_x;
	const vy = b2_y - a2_y;
	const wx = a2_x - a1_x;
	const wy = a2_y - a1_y;

	const denominator = ux * vy - uy * vx;

	// Relative test: `denominator` is a product of two lengths, so comparing it
	// against a fixed epsilon would call long segments parallel and short ones
	// crossing at the same angle.
	const magnitude = Math.hypot(ux, uy) * Math.hypot(vx, vy);
	if (Math.abs(denominator) <= EPS * magnitude) return [];

	const t = (wx * vy - wy * vx) / denominator;
	if (!between01(t, PARAM_EPS)) return [];

	const s = (wx * uy - wy * ux) / denominator;
	if (!between01(s, PARAM_EPS)) return [];

	const t1 = clamp01(t);
	return [{ x: a1_x + t1 * ux, y: a1_y + t1 * uy , t1, t2: clamp01(s) }];
}

export function segment_intersects_circle(
	a_x, a_y,
	b_x, b_y,
	circle_x, circle_y, circle_r
) {
	if (
		!Number.isFinite(a_x) || !Number.isFinite(a_y)
		|| !Number.isFinite(b_x) || !Number.isFinite(b_y)
		|| !Number.isFinite(circle_x) || !Number.isFinite(circle_y) || !Number.isFinite(circle_r)
		|| circle_r <= 0
	) return [];
	if (!bounds_overlap(bounds_of_segment(a_x, a_y, b_x, b_y), bounds_of_circle(circle_x, circle_y, circle_r))) return [];

	const ua_x = (a_x - circle_x) / circle_r;
	const ua_y = (a_y - circle_y) / circle_r;
	const ub_x = (b_x - circle_x) / circle_r;
	const ub_y = (b_y - circle_y) / circle_r;

	const results = [];
	for (const root of unit_circle_segment_params(ua_x, ua_y, ub_x, ub_y)) {
		if (!between01(root, PARAM_EPS)) continue;
		const t = clamp01(root);
		const ux = ua_x + t * (ub_x - ua_x);
		const uy = ua_y + t * (ub_y - ua_y);
		results.push({
			x: a_x + t * (b_x - a_x),
			y: a_y + t * (b_y - a_y),
			t1: t,
			t2: normalize_angle(Math.atan2(uy, ux)),
		});
	}
	return results;
}

export function segment_intersects_rectangle(
	a_x, a_y,
	b_x, b_y,
	rect_min_x, rect_max_x, rect_min_y, rect_max_y
) {
	const intersections = [];
	for (const intersection of segment_intersects_segment(a_x, a_y, b_x, b_y, rect_min_x, rect_min_y, rect_max_x, rect_min_y)) {
		intersections.push(intersection);
	}
	for (const intersection of segment_intersects_segment(a_x, a_y, b_x, b_y, rect_min_x, rect_max_y, rect_max_x, rect_max_y)) {
		intersections.push(intersection);
	}
	for (const intersection of segment_intersects_segment(a_x, a_y, b_x, b_y, rect_min_x, rect_min_y, rect_min_x, rect_max_y)) {
		intersections.push(intersection);
	}
	for (const intersection of segment_intersects_segment(a_x, a_y, b_x, b_y, rect_max_x, rect_min_y, rect_max_x, rect_max_y)) {
		intersections.push(intersection);
	}
	return intersections;
}