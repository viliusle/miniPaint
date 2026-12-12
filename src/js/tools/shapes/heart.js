import Base_shape_class from './../../core/base-shape.js';

class Heart_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'heart', 1.2);
	}

	draw(ctx, x, y, width, height) {
		ctx.lineJoin = "round";

		ctx.beginPath();

		ctx.scale(1.071, 1.1);
		ctx.translate(-width / 2, -height / 1.85);

		ctx.moveTo(width/2, height/5);
		ctx.bezierCurveTo(5 * width / 14, 0,
			0, height / 15,
			width / 28, 2 * height / 5);

		ctx.bezierCurveTo(width / 14, 2 * height / 3,
			3 * width / 7, 5 * height / 6,
			width / 2, height);

		ctx.bezierCurveTo(4 * width / 7, 5 * height / 6,
			13 * width / 14, 2 * height / 3,
			27 * width / 28, 2 * height / 5);

		ctx.bezierCurveTo(width, height / 15,
			9 * width / 14, 0,
			width / 2, height / 5);

		ctx.closePath();

		ctx.fill();
		ctx.stroke();
	}

}

export default Heart_class;
