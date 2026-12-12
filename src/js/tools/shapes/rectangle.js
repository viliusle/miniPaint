import config from './../../config.js';
import Base_shape_class from './../../core/base-shape.js';

class Rectangle_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'rectangle', 1);
		this.demo_params = { radius: 0, fill: true, border: true };
	}

	is_fixed_ratio(e, params) {
		return params.square == true || super.is_fixed_ratio(e, params);
	}

	draw(ctx, x, y, width, height, params) {
		this.roundRect(ctx, x, y, width, height, params.radius || 0, params.fill, params.border);
	}

	/**
	 * Draws a rounded rectangle on canvas.
	 * 
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {Number} x
	 * @param {Number} y
	 * @param {Number} width
	 * @param {Number} height
	 * @param {Number} radius
	 * @param {Boolean} fill
	 */
	roundRect(ctx, x, y, width, height, radius, fill, stroke) {
		x = parseInt(x);
		y = parseInt(y);
		width = parseInt(width);
		height = parseInt(height);
		if(width < 0){
			width = Math.abs(width);
			x = x - width;
		}
		if(height < 0){
			height = Math.abs(height);
			y = y - height;
		}
		var smaller_dimension = Math.min(width, height);

		radius = parseInt(radius);
		if (typeof fill == 'undefined') {
			fill = false;
		}
		if (typeof radius === 'undefined') {
			radius = 0;
		}
		radius = Math.min(radius, width / 2, height / 2);
		radius = Math.floor(radius);
		
		// Odd dimensions must draw offset half a pixel
		if (width % 2 == 1 && config.layer.status != 'draft') {
			x -= 0.5;
		}
		if (height % 2 == 1 && config.layer.status != 'draft') {
			y -= 0.5;
		}

		var stroke_offset = !fill && ctx.lineWidth % 2 == 1 && width > 1 && height > 1 ? 0.5 : 0;

		if (smaller_dimension < 2) fill = true;

		radius = {tl: radius, tr: radius, br: radius, bl: radius};
		ctx.beginPath();
		ctx.moveTo(x + radius.tl + stroke_offset, y + stroke_offset);
		ctx.lineTo(x + width - radius.tr - stroke_offset, y + stroke_offset);
		ctx.quadraticCurveTo(x + width - stroke_offset, y + stroke_offset, x + width - stroke_offset, y + radius.tr + stroke_offset);
		ctx.lineTo(x + width - stroke_offset, y + height - radius.br - stroke_offset);
		ctx.quadraticCurveTo(x + width - stroke_offset, y + height - stroke_offset, x + width - radius.br - stroke_offset, y + height - stroke_offset);
		ctx.lineTo(x + radius.bl + stroke_offset, y + height - stroke_offset);
		ctx.quadraticCurveTo(x + stroke_offset, y + height - stroke_offset, x + stroke_offset, y + height - radius.bl - stroke_offset);
		ctx.lineTo(x + stroke_offset, y + radius.tl + stroke_offset);
		ctx.quadraticCurveTo(x + stroke_offset, y + stroke_offset, x + radius.tl + stroke_offset, y + stroke_offset);
		ctx.closePath();
		if (fill) {
			ctx.fill();
		}
		if (stroke) {
			ctx.stroke();
		}
	}

}

export default Rectangle_class;
