import config from './../../config.js';
import Base_shape_class from './../../core/base-shape.js';
import { set_line_style, fit_line } from './../../libs/line-style.js';

/**
 * exact enough for angle of 0.1 degree
 */
function round(value) {
	return Math.round(value * 1000) / 1000;
}

/**
 * Line from start point: x, y of layer is start, width and height can be negative. Angle and length are
 * not saved, they are calculated from width and height.
 */
class Line_class extends Base_shape_class {

	constructor(ctx, name = 'line') {
		super(ctx, name);
		this.is_line = true;
	}

	get_layer_settings() {
		return { rotate: null, color: config.COLOR };
	}

	get_shape_box(e, mouse) {
		var { x, y } = this.layer;
		var position = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		if (e.shiftKey) {
			position = this.keep_direction(position, this.layer);
		}
		position = this.get_snapped_position(e, position.x, position.y, config.layer.id);
		var width = position.x - x;
		var height = position.y - y;
		if (e.altKey) {
			//from center
			return { x: x - width, y: y - height, width: width * 2, height: height * 2 };
		}
		return { x, y, width, height };
	}

	/**
	 * @returns {number} degrees, 0 is to the right, clockwise like rotation of other layers
	 */
	get_angle(layer) {
		return Math.round(Math.atan2(layer.height, layer.width) * 1800 / Math.PI) / 10;
	}

	/**
	 * turns line around its center
	 *
	 * @returns {object} new layer properties
	 */
	set_angle(layer, angle) {
		var size = this.get_size(Math.hypot(layer.width, layer.height), angle);
		return {
			x: round(layer.x + (layer.width - size.width) / 2),
			y: round(layer.y + (layer.height - size.height) / 2),
			...size,
		};
	}

	/**
	 * changes length, start point and angle stay
	 *
	 * @returns {object} new layer properties
	 */
	set_length(layer, length) {
		var scale = length / (Math.hypot(layer.width, layer.height) || 1);
		return { width: round(layer.width * scale), height: round(layer.height * scale) };
	}

	get_size(length, angle) {
		return {
			width: round(length * Math.cos(angle * Math.PI / 180)),
			height: round(length * Math.sin(angle * Math.PI / 180)),
		};
	}

	get_size_text(layer) {
		return Math.round(Math.hypot(layer.width, layer.height)) + ', ' + Math.round(this.get_angle(layer)) + '°';
	}

	get_size_params() {
		var size = this.last_size || { length: 100, angle: 0 };
		return [
			{ name: 'length', title: 'Length:', value: size.length },
			{ name: 'angle', title: 'Angle:', value: size.angle },
		];
	}

	get_box_from_params(params) {
		return this.get_size(params.length, params.angle);
	}

	get_points(layer) {
		return {
			start: { x: layer.x, y: layer.y },
			end: { x: layer.x + layer.width, y: layer.y + layer.height },
		};
	}

	move_point(start, key, position, e) {
		var other = this.get_points(start)[key == 'start' ? 'end' : 'start'];
		if (e.shiftKey) {
			position = this.keep_direction(position, other);
		}
		var [from, to] = key == 'start' ? [position, other] : [other, position];
		if (from.x == to.x && from.y == to.y) {
			return {};
		}
		return { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
	}

	is_inside(layer, position) {
		var length = Math.hypot(layer.width, layer.height);
		var dx = position.x - layer.x;
		var dy = position.y - layer.y;
		//closest point of line
		var part = Math.max(0, Math.min(1, (dx * layer.width + dy * layer.height) / (length * length || 1)));
		return Math.hypot(dx - part * layer.width, dy - part * layer.height) <= Math.max(layer.params.size / 2, 6 / config.ZOOM);
	}

	demo(ctx, x, y, width, height) {
		this.set_demo_styles(ctx);
		this.draw_line(ctx, x, y, x + width, y + height, 2);
	}

	render(ctx, layer) {
		if (layer.width == 0 && layer.height == 0) {
			return;
		}
		ctx.save();
		ctx.fillStyle = layer.color;
		ctx.strokeStyle = layer.color;
		ctx.lineWidth = layer.params.size;
		ctx.lineCap = 'round';
		set_line_style(ctx, layer.params.line_style, layer.params.size);
		this.draw_line(ctx, layer.x, layer.y, layer.x + layer.width, layer.y + layer.height, layer.params.size);
		ctx.restore();
	}

	draw_line(ctx, from_x, from_y, to_x, to_y, size) {
		ctx.beginPath();
		ctx.moveTo(from_x, from_y);
		ctx.lineTo(to_x, to_y);
		fit_line(ctx, Math.hypot(to_x - from_x, to_y - from_y));
		ctx.stroke();
	}

}

export default Line_class;
