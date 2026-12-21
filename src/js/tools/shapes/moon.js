import Base_shape_class from './../../core/base-shape.js';

class Moon_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'moon', 0.8);
		this.demo_fit = true;
	}

	draw(ctx, x, y, width, height) {
		var left = parseInt(x);
		var top = parseInt(y);

		ctx.beginPath();
		ctx.moveTo(left + width * 0.512, top + height / 2);
		ctx.bezierCurveTo(
			left + width * 51.2 / 100, top + height * 28.4 / 100,
			left + width * 71.5 / 100, top + height * 10.1 / 100,
			left + width * 100 / 100, top + height * 3.1 / 100
		);
		ctx.bezierCurveTo(
			left + width * 92 / 100, top + height * 1.1 / 100,
			left + width * 83.4 / 100, top + height * 0 / 100,
			left + width * 74.4 / 100, top + height * 0 / 100
		);
		ctx.bezierCurveTo(
			left + width * 33.3 / 100, top + height * 0 / 100,
			left + width * 0 / 100, top + height * 22.4 / 100,
			left + width * 0 / 100, top + height * 50 / 100
		);
		ctx.bezierCurveTo(
			left + width * 0 / 100, top + height * 77.6 / 100,
			left + width * 33.3 / 100, top + height * 100 / 100,
			left + width * 74.4 / 100, top + height * 100 / 100
		);
		ctx.bezierCurveTo(
			left + width * 83.4 / 100, top + height * 100 / 100,
			left + width * 92 / 100, top + height * 98.9 / 100,
			left + width * 100 / 100, top + height * 96.9 / 100
		);
		ctx.bezierCurveTo(
			left + width * 71.5 / 100, top + height * 89.9 / 100,
			left + width * 51.2 / 100, top + height * 71.6 / 100,
			left + width * 51.2 / 100, top + height * 50 / 100
		);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}

}

export default Moon_class;
