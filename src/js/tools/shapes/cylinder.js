import Base_shape_class from './../../core/base-shape.js';

class Cylinder_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'cylinder', 0.7);
		this.demo_fit = true;
	}

	draw(ctx, x, y, width, height) {
		ctx.lineJoin = "round";

		ctx.beginPath();

		ctx.scale(1, 1.20);
		ctx.translate(-width / 2, -height / 2);

		var dh = height/3;

		ctx.moveTo(0, dh);
		ctx.bezierCurveTo(0,dh+dh, width,dh+dh, width,dh);
		ctx.bezierCurveTo(width,dh-dh, 0,dh-dh, 0,dh);
		ctx.lineTo(0, height-dh);
		ctx.bezierCurveTo(0,height-dh+dh, width,height-dh+dh, width,height-dh);
		ctx.lineTo(width, dh);

		ctx.fill();
		ctx.stroke();
	}

}

export default Cylinder_class;
