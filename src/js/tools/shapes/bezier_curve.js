import config from './../../config.js';
import Base_point_shape_class from './../../core/base-point-shape.js';
import { set_line_style } from './../../libs/line-style.js';

//other end of control line
const PAIRS = { start: 'cp1', cp1: 'start', end: 'cp2', cp2: 'end' };

/**
 * First drag sets start and its control point, second drag sets end and its control point.
 */
class Bezier_Curve_class extends Base_point_shape_class {

	constructor(ctx) {
		super(ctx, 'bezier_curve');
		this.title = 'Bezier';
	}

	add_point(e, mouse) {
		var point = this.get_snapped_position(e, mouse.x, mouse.y);

		if (!this.is_adding() || this.get_params_hash() != this.params_hash) {
			//current layer is not ours, is finished, or params changed
			this.insert_point_layer({
				start: point,
				cp1: {x: null, y: null},
				cp2: {x: null, y: null},
				end: {x: null, y: null},
			}, { color: config.COLOR });
		}
		else {
			config.layer.data.end = point;
		}
		this.Base_layers.render();
	}

	/**
	 * moves control point of the end that is added now
	 */
	move_added_point(e, mouse) {
		var position = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		if (e.shiftKey) {
			position = this.keep_direction(position, { x: Math.round(mouse.click_x), y: Math.round(mouse.click_y) });
		}
		var data = config.layer.data;
		data[data.end.x === null ? 'cp1' : 'cp2'] = this.get_snapped_position(e, position.x, position.y, config.layer.id);
		this.Base_layers.render();
	}

	finish_point() {
		if (config.layer.data.end.x !== null) {
			this.finish_point_layer();
		}
	}

	move_point(start, key, position, e) {
		if (e.shiftKey) {
			var other = start.data[PAIRS[key]];
			position = this.keep_direction(position, { x: start.x + other.x, y: start.y + other.y });
		}
		return super.move_point(start, key, position, e);
	}

	render_overlay() {
		super.render_overlay();
		if (this.is_adding()) {
			this.render_control_lines(config.layer);
		}
	}

	render_points(layer) {
		this.render_control_lines(layer);
		super.render_points(layer);
	}

	render_control_lines(layer) {
		var { x, y, data } = layer;
		for (var key of ['start', 'end']) {
			var point = data[key];
			var control = data[PAIRS[key]];
			if (point.x !== null && control.x !== null) {
				this.Helper.draw_special_line(this.ctx, x + point.x, y + point.y, x + control.x, y + control.y);
			}
		}
	}

	demo(ctx, x, y, width, height) {
		this.draw_bezier(ctx, 0, 0, {
			start: {x: x, y: y},
			cp1: {x: x + width, y: y},
			cp2: {x: x, y: y + height},
			end: {x: x + width, y: y + height},
		}, 1.5, '#000');
	}

	render(ctx, layer) {
		this.draw_bezier(ctx, layer.x, layer.y, layer.data, layer.params.size, layer.color, layer.params.line_style);
	}

	draw_bezier(ctx, x, y, data, size, color, line_style) {
		if (data.end.x == null || data.cp2.x == null) {
			return;
		}
		ctx.save();
		ctx.fillStyle = color;
		ctx.strokeStyle = color;
		ctx.lineWidth = size;
		ctx.lineCap = 'round';
		set_line_style(ctx, line_style, size);
		ctx.beginPath();
		ctx.moveTo(x + data.start.x, y + data.start.y);
		ctx.bezierCurveTo(
			x + data.cp1.x, y + data.cp1.y,
			x + data.cp2.x, y + data.cp2.y,
			x + data.end.x, y + data.end.y
		);
		ctx.stroke();
		ctx.restore();
	}

}

export default Bezier_Curve_class;
