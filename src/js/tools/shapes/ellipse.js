import Base_shape_class from './../../core/base-shape.js';

class Ellipse_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'ellipse', 1);
	}

	is_fixed_ratio(e, params) {
		return params.circle == true || super.is_fixed_ratio(e, params);
	}

	get_layer_settings(params) {
		//circle can not be rotated
		return params.circle == true ? { rotate: null } : {};
	}

	set_demo_styles(ctx) {
		super.set_demo_styles(ctx);
		ctx.lineWidth = 3;
	}

	draw(ctx, x, y, width, height) {
		var kappa = .5522848,
			ox = (width / 2) * kappa, // control point offset horizontal
			oy = (height / 2) * kappa, // control point offset vertical
			xe = x + width, // x-end
			ye = y + height, // y-end
			xm = x + width / 2, // x-middle
			ym = y + height / 2; // y-middle

		ctx.beginPath();
		ctx.moveTo(x, ym);
		ctx.bezierCurveTo(x, ym - oy, xm - ox, y, xm, y);
		ctx.bezierCurveTo(xm + ox, y, xe, ym - oy, xe, ym);
		ctx.bezierCurveTo(xe, ym + oy, xm + ox, ye, xm, ye);
		ctx.bezierCurveTo(xm - ox, ye, x, ym + oy, x, ym);
		ctx.closePath();

		//fill covers inner half of border
		ctx.stroke();
		ctx.fill();
	}

}

export default Ellipse_class;
