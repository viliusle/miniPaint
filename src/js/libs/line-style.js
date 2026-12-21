/*
 * Dashed and dotted lines of shapes. First set_line_style(), then, when path is known, one of the other functions can change
 * length of dashes a little, so that they end where the line ends.
 */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {string|undefined} style Solid, Dashed, Dotted. Layers of older versions do not have it.
 * @param {number} size line width
 */
export function set_line_style(ctx, style, size) {
	if (style == 'Dashed') {
		ctx.lineCap = 'butt';
		ctx.setLineDash([Math.max(4, size * 3), Math.max(3, size * 2)]);
	}
	else if (style == 'Dotted') {
		//dash without length is a circle
		ctx.lineCap = 'round';
		ctx.setLineDash([0, Math.max(size + 2, size * 2)]);
	}
	else {
		ctx.setLineDash([]);
	}
}

/**
 * @returns {number[]|null} dash and gap, null if line is solid
 */
function get_dash(ctx) {
	var dash = ctx.getLineDash();
	return dash.length > 0 ? dash : null;
}

/**
 * open line starts and ends with full dash
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} length
 */
export function fit_line(ctx, length) {
	var dash = get_dash(ctx);
	if (dash == null || length <= 0) {
		return;
	}
	var [size, gap] = dash;
	var count = Math.max(1, Math.round((length - size) / (size + gap)));
	var scale = length / (count * (size + gap) + size);
	ctx.setLineDash([size * scale, gap * scale]);
}

/**
 * closed smooth line has no visible start
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} length
 */
export function fit_outline(ctx, length) {
	var dash = get_dash(ctx);
	if (dash == null || length <= 0) {
		return;
	}
	var [size, gap] = dash;
	var scale = length / (Math.max(1, Math.round(length / (size + gap))) * (size + gap));
	ctx.setLineDash([size * scale, gap * scale]);
}

/**
 * closed line with corners: every corner is in the middle of a dash
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number}[]} points
 */
export function fit_corners(ctx, points) {
	var dash = get_dash(ctx);
	if (dash == null) {
		return;
	}
	var [size, gap] = dash;
	var result = [0];
	points.forEach((point, index) => {
		var next = points[(index + 1) % points.length];
		var length = Math.hypot(next.x - point.x, next.y - point.y);
		if (length == 0) {
			return;
		}
		var count = Math.max(1, Math.round(length / (size + gap)));
		var scale = length / (count * (size + gap));
		result[result.length - 1] += size / 2 * scale;
		for (var i = 1; i <= count; i++) {
			result.push(gap * scale, (i < count ? size : size / 2) * scale);
		}
	});
	if (result.length > 1) {
		//even count: dash, gap, dash, gap...
		ctx.setLineDash([...result, 0]);
	}
}
