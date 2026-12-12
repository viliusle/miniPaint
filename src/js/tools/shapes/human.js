import Base_shape_class from './../../core/base-shape.js';

class Human_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'human', 0.35);
		this.demo_fit = true;
	}

	set_styles(ctx, params) {
		super.set_styles(ctx, params);
		ctx.strokeStyle = params.border_color; //body is only lines, so they are always visible
	}

	draw(ctx, x, y, width, height) {
		ctx.lineJoin = "round";

		ctx.beginPath();

		ctx.translate(-width / 2, -height / 2);

		var radius = Math.sqrt(width * height) * 0.28;
		var neck_height = height * 0.07;
		var leg_height = height * 0.3;
		if(radius * 2 + neck_height + leg_height > height){
			radius = (height - leg_height - neck_height) / 2;
		}

		ctx.arc(width / 2, radius, radius, 0, 2 * Math.PI);
		//body
		ctx.moveTo(width / 2, radius * 2);
		ctx.lineTo(width / 2, height - leg_height);
		//arm
		ctx.moveTo(0, radius*2 + neck_height);
		ctx.lineTo(width, radius*2 + neck_height);
		//left leg
		ctx.moveTo(width / 2, height - leg_height);
		ctx.lineTo(0, height);
		//right leg
		ctx.moveTo(width / 2, height - leg_height);
		ctx.lineTo(width, height);

		ctx.fill();
		ctx.stroke();
	}

}

export default Human_class;
