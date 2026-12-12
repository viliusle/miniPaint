import app from './../app.js';
import config from './../config.js';
import Base_shape_class from './base-shape.js';

//mouse and touch events are handled the same way
const EVENT_TYPES = {
	mousedown: 'start', mousemove: 'move', mouseup: 'end',
	touchstart: 'start', touchmove: 'move', touchend: 'end',
};

/**
 * Base class of shapes made of separate points, kept in layer.data as {key: {x, y}} or [{x, y}]. When Select tool is
 * active, points of the active layer can be dragged.
 */
class Base_point_shape_class extends Base_shape_class {

	constructor(ctx, name) {
		super(ctx, name);
		this.params_hash = false;
		//areas of visible control points: {key of layer.data: Path2D}
		this.control_points = {};
		this.dragged_point = null;
		this.old_data = null;

		for (let type in EVENT_TYPES) {
			document.addEventListener(type, (e) => this.edit_points(e, EVENT_TYPES[type]));
		}
	}

	/**
	 * adds new layer without own size
	 */
	insert_point_layer(data, settings) {
		this.insert_shape_layer({ x: 0, y: 0 }, {
			data: data,
			width: null,
			height: null,
			hide_selection_if_active: true,
			rotate: null,
			...settings,
		});
		this.params_hash = this.get_params_hash();
	}

	/**
	 * draws control point and remembers its area
	 */
	draw_control_point(key) {
		var layer = config.layer;
		var point = layer.data[key];
		this.control_points[key] = this.Helper.draw_control_point(this.ctx, layer.x + point.x, layer.y + point.y);
	}

	//called by Select tool
	select() {
		this.render_overlay();
	}

	/**
	 * @param {object} layer
	 * @returns {boolean} false if points can not be dragged now
	 */
	can_edit_points(layer) {
		return true;
	}

	/**
	 * changes position of dragged point
	 *
	 * @param {object} data layer.data, changed in place
	 * @param {string} key
	 * @param {object} position {x, y}
	 * @param {Event} e
	 */
	move_point(data, key, position, e) {
		data[key] = position;
	}

	/**
	 * drags points of active layer
	 *
	 * @param {Event} e
	 * @param {string} type start, move, end
	 */
	edit_points(e, type) {
		var layer = config.layer;
		if (config.TOOL.name != 'select' || layer.type != this.name || !this.can_edit_points(layer)) {
			return;
		}
		var mouse = this.get_mouse_info(e);
		var main_wrapper = document.getElementById('main_wrapper');
		var is_pressed = e.buttons == 1 || e.buttons === undefined; //touch events have no buttons

		if (type == 'end') {
			config.mouse_lock = null;
			main_wrapper.style.cursor = 'default';
			if (this.dragged_point != null) {
				this.dragged_point = null;
				this.save_points(layer);
			}
			return;
		}

		if (type == 'move' && this.dragged_point != null && mouse.is_drag) {
			main_wrapper.style.cursor = 'move';
			if (is_pressed) {
				this.move_point(layer.data, this.dragged_point, {
					x: mouse.click_x + Math.round(mouse.x - mouse.click_x) - layer.x,
					y: mouse.click_y + Math.round(mouse.y - mouse.click_y) - layer.y,
				}, e);
				config.need_render = true;
			}
			return;
		}

		if (this.dragged_point != null || (type == 'start' && (mouse.valid == false || !mouse.is_drag))) {
			return;
		}
		var key = Object.keys(this.control_points).filter(
			(key) => this.ctx.isPointInPath(this.control_points[key], mouse.x, mouse.y)).pop();
		if (key === undefined) {
			return;
		}
		if (type == 'move') {
			main_wrapper.style.cursor = 'move';
			return;
		}
		if (is_pressed) {
			this.dragged_point = key;
		}
		config.mouse_lock = true;
		this.old_data = this.clone(layer.data);
	}

	save_points(layer) {
		var data = layer.data;
		layer.data = this.old_data; //action must see state before drag
		app.State.do_action(
			new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details', [
				new app.Actions.Update_layer_action(layer.id, { data: data })
			])
		);
		config.need_render = true;
	}

}

export default Base_point_shape_class;
