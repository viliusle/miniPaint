import config from './../../config.js';
import Base_point_shape_class from './../../core/base-point-shape.js';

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

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		var point = this.get_snapped_position(e, mouse.x, mouse.y);

		if (config.layer.type != this.name || this.get_params_hash() != this.params_hash || config.layer.data.cp2.x !== null) {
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

	mousemove(e) {
		if (this.get_mouse_info(e).is_drag) {
			this.move_control_point(e);
		}
	}

	mouseup(e) {
		this.move_control_point(e);
		this.snap_line_info = {x: null, y: null};
		if (this.get_mouse_info(e).click_valid && config.layer.data.end.x !== null) {
			config.layer.status = null;
		}
	}

	/**
	 * moves control point of the end that is added now
	 */
	move_control_point(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		var position = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		if (e.ctrlKey == true || e.metaKey) {
			this.keep_direction(position, { x: Math.round(mouse.click_x), y: Math.round(mouse.click_y) });
		}
		var data = config.layer.data;
		data[data.end.x === null ? 'cp1' : 'cp2'] = this.get_snapped_position(e, position.x, position.y, config.layer.id);
		this.Base_layers.render();
	}

	/**
	 * moves position so that its line to the other point is horizontal or vertical
	 */
	keep_direction(position, other) {
		if (Math.abs(position.x - other.x) > Math.abs(position.y - other.y)) {
			position.y = other.y;
		}
		else {
			position.x = other.x;
		}
	}

	can_edit_points(layer) {
		return layer.status != 'draft';
	}

	move_point(data, key, position, e) {
		if (e.ctrlKey == true || e.metaKey) {
			this.keep_direction(position, data[PAIRS[key]]);
		}
		data[key] = position;
	}

	render_overlay() {
		super.render_overlay();

		if (config.layer.type != this.name) {
			return;
		}
		var { x, y, data } = config.layer;
		this.control_points = {};
		for (var key of ['start', 'end']) {
			var point = data[key];
			var control = data[PAIRS[key]];
			if (point.x === null || control.x === null) {
				continue;
			}
			this.Helper.draw_special_line(this.ctx, x + point.x, y + point.y, x + control.x, y + control.y);
			if (config.TOOL.name == 'select') {
				this.draw_control_point(key);
				this.draw_control_point(PAIRS[key]);
			}
		}
	}

	demo(ctx, x, y, width, height) {
		this.draw_bezier(ctx, 0, 0, {
			start: {x: x, y: y},
			cp1: {x: x + width, y: y},
			cp2: {x: x, y: y + height},
			end: {x: x + width, y: y + height},
		}, 2, '#555');
	}

	render(ctx, layer) {
		this.draw_bezier(ctx, layer.x, layer.y, layer.data, layer.params.size, layer.color);
	}

	draw_bezier(ctx, x, y, data, size, color) {
		if (data.end.x == null || data.cp2.x == null) {
			return;
		}
		ctx.fillStyle = color;
		ctx.strokeStyle = color;
		ctx.lineWidth = size;
		ctx.lineCap = 'round';
		ctx.beginPath();
		ctx.moveTo(x + data.start.x, y + data.start.y);
		ctx.bezierCurveTo(
			x + data.cp1.x, y + data.cp1.y,
			x + data.cp2.x, y + data.cp2.y,
			x + data.end.x, y + data.end.y
		);
		ctx.stroke();
	}

}

export default Bezier_Curve_class;
