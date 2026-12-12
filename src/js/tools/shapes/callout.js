import Base_shape_class from './../../core/base-shape.js';

class Callout_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'callout', 1.3);
		this.demo_fit = true;
	}

	draw(ctx, x, y, width, height) {
		ctx.lineJoin = "round";

		ctx.beginPath();

		ctx.moveTo(x, y);
		ctx.lineTo(x + width, y);
		ctx.lineTo(x + width, y + height * 0.6);

		ctx.lineTo(x + width / 2 + width / 10, y + height * 0.6);
		ctx.lineTo(x + width / 8, y + height);
		ctx.lineTo(x + width / 2 - width / 10, y + height * 0.6);

		ctx.lineTo(x, y + height * 0.6);
		ctx.lineTo(x, y);

		ctx.closePath();

		ctx.fill();
		ctx.stroke();
	}

}

export default Callout_class;
