import Base_shape_class from './../../core/base-shape.js';

class Tear_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'tear', 0.7);
		this.demo_fit = true;
	}

	draw(ctx, x, y, width, height) {
		var left = parseInt(x);
		var top = parseInt(y);

		//settings
		var curve_height = 29 / 100;
		var curve_start_x = 28 / 100;
		var curve_end_x = 1 - curve_start_x;
		var curve_cdx = 70;
		var curve_cdy = 58;

		ctx.beginPath();
		ctx.moveTo(left + width * 0.5, top);
		ctx.quadraticCurveTo(
			left + width * 0.5, top + height * 13 / 100,
			left + width * curve_end_x, top + height * curve_height
		);
		ctx.bezierCurveTo(
			left + width * (50 + curve_cdx) / 100, top + height * curve_cdy / 100,
			left + width * 100 / 100, top + height * 100 / 100,
			left + width * 0.5, top + height
		);
		ctx.bezierCurveTo(
			left + width * 0 / 100, top + height * 100 / 100,
			left + width * (50 - curve_cdx) / 100, top + height * curve_cdy / 100,
			left + width * curve_start_x, top + height * curve_height
		);
		ctx.quadraticCurveTo(
			left + width * 0.5, top + height * 13 / 100,
			left + width * 0.5, top
		);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}

}

export default Tear_class;
