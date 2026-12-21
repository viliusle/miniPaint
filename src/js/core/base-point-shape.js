import app from './../app.js';
import config from './../config.js';
import Base_shape_class from './base-shape.js';

/**
 * Base class of shapes made of separate points, kept in layer.data as {key: {x, y}} or [{x, y}]. Points of finished shape
 * can be dragged while it is selected.
 *
 * Subclass adds points with add_point(), move_added_point() and finish_point().
 */
class Base_point_shape_class extends Base_shape_class {

	constructor(ctx, name) {
		super(ctx, name);
		this.params_hash = false;
	}

	/**
	 * adds new layer without own size
	 */
	insert_point_layer(data, settings) {
		app.GUI.GUI_object.deselect();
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
	 * all points are added: shape can be edited
	 */
	finish_point_layer() {
		config.layer.status = null;
		app.GUI.GUI_object.select(config.layer.id);
	}

	get_points(layer) {
		var points = {};
		for (var key in layer.data) {
			if (layer.data[key].x === null) {
				//not added yet
				continue;
			}
			points[key] = { x: layer.x + layer.data[key].x, y: layer.y + layer.data[key].y };
		}
		return points;
	}

	move_point(start, key, position, e) {
		var data = Array.isArray(start.data) ? [...start.data] : Object.assign({}, start.data);
		data[key] = { x: position.x - start.x, y: position.y - start.y };
		return { data };
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		this.drag = null;
		if (mouse.click_valid == false || this.start_edit(mouse)) {
			return;
		}
		this.add_point(e, mouse);
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag != null || !mouse.is_drag) {
			super.mousemove(e);
		}
		else if (mouse.click_valid && this.is_adding()) {
			this.move_added_point(e, mouse);
		}
	}

	mouseup(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag != null) {
			super.mouseup(e);
		}
		else if (mouse.click_valid && this.is_adding()) {
			this.move_added_point(e, mouse);
			this.snap_line_info = {x: null, y: null};
			this.finish_point();
		}
	}

	is_adding() {
		return config.layer.type == this.name && config.layer.status == 'draft';
	}

	/**
	 * mouse is pressed: new layer, or next point of draft layer
	 */
	add_point(e, mouse) {
	}

	/**
	 * mouse is dragged after add_point()
	 */
	move_added_point(e, mouse) {
	}

	finish_point() {
	}

}

export default Base_point_shape_class;
