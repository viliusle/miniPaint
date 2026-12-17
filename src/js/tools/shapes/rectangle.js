import app from './../../app.js';
import config from './../../config.js';
import Base_shape_class from './../../core/base-shape.js';
import { fit_corners, fit_outline } from './../../libs/line-style.js';

//screen pixels: distance of radius point from sides if radius is smaller, and smallest side that has the point
const RADIUS_DISTANCE = 20;
const RADIUS_MIN_SIZE = 70;

class Rectangle_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'rectangle', 1);
		this.demo_params = { radius: 0, fill: true, border: true };
	}

	is_fixed_ratio(e, params) {
		return params.square == true || super.is_fixed_ratio(e, params);
	}

	/**
	 * point that changes radius of corners
	 */
	get_points(layer) {
		var side = Math.min(layer.width, layer.height);
		if (side * config.ZOOM < RADIUS_MIN_SIZE) {
			return {};
		}
		var offset = Math.min(side / 2, Math.max(layer.params.radius || 0, RADIUS_DISTANCE / config.ZOOM));
		var point = app.Selection.get_box_matrix(layer)
			.transformPoint(new DOMPoint(offset / layer.width, offset / layer.height));
		return { radius: { x: point.x, y: point.y } };
	}

	move_point(start, key, position, e) {
		//distance along diagonal of corner, snapping is not used
		var { x, y, click_x, click_y } = config.mouse;
		var angle = (start.rotate || 0) * Math.PI / 180;
		var dx = (x - click_x) * Math.cos(angle) + (y - click_y) * Math.sin(angle);
		var dy = (y - click_y) * Math.cos(angle) - (x - click_x) * Math.sin(angle);
		var limit = Math.floor(Math.min(start.width, start.height) / 2);
		var radius = Math.round((start.params.radius || 0) + (dx + dy) / 2);
		return { params: Object.assign({}, start.params, { radius: Math.max(0, Math.min(limit, radius)) }) };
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
			var side_x = width - stroke_offset * 2;
			var side_y = height - stroke_offset * 2;
			if (radius.tl == 0) {
				fit_corners(ctx, [{ x: 0, y: 0 }, { x: side_x, y: 0 }, { x: side_x, y: side_y }, { x: 0, y: side_y }]);
			}
			else {
				//length of quadratic curve is 1.623 of radius
				fit_outline(ctx, 2 * (side_x + side_y) - 4 * (2 - 1.623) * radius.tl);
			}
			ctx.stroke();
		}
	}

}

export default Rectangle_class;
