import Base_shape_class from './../../core/base-shape.js';

class Pie_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'pie', 1);
		this.demo_fit = true;
		this.demo_params = { angle: 270 };
	}

	draw(ctx, x, y, width, height, params) {
		var angle = parseInt(params.angle);
		if(isNaN(angle))
			angle = 270;
		angle = Math.min(Math.max(angle, 1), 360);

		//gap is centered on the right side
		var start = (360 - angle) / 2 * Math.PI / 180;
		var end = start + angle * Math.PI / 180;
		var cx = x + width / 2;
		var cy = y + height / 2;

		ctx.lineJoin = "round";
		ctx.beginPath();
		if(angle < 360)
			ctx.moveTo(cx, cy);
		//ellipse() throws on negative radius
		ctx.ellipse(cx, cy, Math.abs(width / 2), Math.abs(height / 2), 0, start, end);
		ctx.closePath();

		ctx.fill();
		ctx.stroke();
	}

}

export default Pie_class;
