import app from './../app.js';
import config from './../config.js';
import Base_point_shape_class from './../core/base-point-shape.js';
import { fit_line, fit_outline, fit_corners } from './../libs/line-style.js';
import { trace_path, get_segments, get_path_bounds, get_path_length, find_on_path, split_path, reverse_path, replace_point,
	remove_point, move_anchor, pull_handles, move_handle, convert_point } from './../libs/path.js';

//screen pixels, shorter drag is a click
const MIN_DISTANCE = 3;

//screen pixels, distance from line where point can be added
const LINE_DISTANCE = 6;
const LINE_DISTANCE_TOUCH = 14;

/**
 * Pen: path is vector layer, its data is described in libs/path.js.
 *
 * Drawing: click adds corner, drag adds smooth point (Alt - only next curve is changed, Shift - 45 degrees). Click on first
 * point closes path. Click on last point, Enter or Escape finishes open path, Backspace removes last point.
 *
 * Editing of selected path: points and handles are dragged (also with Select tool). Alt + drag of handle moves only this
 * one, Alt + drag of point pulls new handles, Alt + click changes corner to smooth point and back. Click on line adds
 * point, click on point removes it, click on end of open path continues it.
 *
 * Each point is separate history step. State of drawing is not saved in layer: it is only id of layer, so undo can go
 * through all steps.
 */
class Pen_class extends Base_point_shape_class {

	constructor(ctx) {
		super(ctx, 'pen');
		this.title = 'Path';
		this.adding_id = null; //layer that gets next point, see is_adding()
		this.pending = null; //{layer, index, start, data, title, is_new} point that is added now, until mouse is released
	}

	load() {
		super.load();

		//capture: these keys have other meaning while path is drawn
		document.addEventListener('keydown', (event) => {
			if (this.is_adding() && !this.Helper.is_input(event.target) && this.POP.get_active_instances() == 0
				&& !event.ctrlKey && !event.metaKey && !event.altKey && this.on_key(event.key)) {
				event.preventDefault();
				event.stopPropagation();
			}
		}, true);
	}

	/**
	 * @returns {boolean} true if key was used
	 */
	on_key(key) {
		if (key != 'Enter' && key != 'Escape' && key != 'Backspace') {
			return false;
		}
		if (this.pending != null || this.point_drag != null) {
			//mouse is pressed
			return true;
		}
		if (key == 'Backspace') {
			this.remove_last_point();
		}
		else {
			this.finish_path();
		}
		return true;
	}

	on_leave() {
		this.cancel_pending();
		var layer = this.get_unfinished_layer();
		this.adding_id = null;
		return layer != null ? [new app.Actions.Delete_layer_action(layer.id)] : [];
	}

	//state

	/**
	 * true if next click adds point to selected path
	 */
	is_adding() {
		var layer = app.GUI.GUI_object.get_target();
		return config.TOOL.name == this.name && layer != null && layer.type == this.name && layer.id === this.adding_id
			&& !layer.data.closed;
	}

	/**
	 * @returns {object|null} layer that has only one point, it is not visible
	 */
	get_unfinished_layer() {
		var layer = this.adding_id != null ? app.Layers.get_layer(this.adding_id) : null;
		return layer != null && layer.type == this.name && layer.data.points.length < 2 ? layer : null;
	}

	/**
	 * selected path that can be changed
	 */
	get_edited_layer() {
		var layer = app.GUI.GUI_object.get_target();
		return layer != null && layer.type == this.name && !this.Base_layers.is_locked(layer) ? layer : null;
	}

	/**
	 * changes path, one history step
	 */
	change_path(layer, data, title) {
		return app.State.do_action(
			new app.Actions.Bundle_action('change_path', title, [
				new app.Actions.Update_layer_action(layer.id, { data })
			])
		);
	}

	finish_path() {
		var layer = this.get_unfinished_layer();
		this.adding_id = null;
		config.need_render = true;
		if (layer == null) {
			return;
		}
		var last = app.State.action_history[app.State.action_history_index - 1];
		if (last != null && last.action_id == 'new_' + this.name + '_layer') {
			return app.State.scrap_last_action();
		}
		return app.State.do_action(new app.Actions.Delete_layer_action(layer.id));
	}

	remove_last_point() {
		var layer = config.layer;
		var { points } = layer.data;
		if (points.length < 2) {
			return this.finish_path();
		}
		return this.change_path(layer, remove_point(layer.data, points.length - 1), 'Remove Point');
	}

	//drawing of layer

	draw(ctx, x, y, width, height, params, layer) {
		var { data } = layer;
		if (data.points.length < 2) {
			return;
		}
		ctx.lineJoin = 'round';
		if (ctx.getLineDash().length == 0) {
			ctx.lineCap = 'round';
		}
		else if (!data.closed) {
			fit_line(ctx, get_path_length(data));
		}
		else if (get_segments(data).every((segment) => segment.is_line)) {
			fit_corners(ctx, data.points);
		}
		else {
			fit_outline(ctx, get_path_length(data));
		}
		ctx.beginPath();
		trace_path(ctx, data, x, y);
		ctx.fill();
		ctx.stroke();
	}

	//points: keys are "<index>:<point, cp1 or cp2>"

	get_points(layer) {
		var points = {};
		var add = (index, key, point) => {
			points[index + ':' + key] = { x: layer.x + point.x, y: layer.y + point.y };
		};
		//first ones are preferred when several are at the same place
		layer.data.points.forEach((point, index) => add(index, 'point', point));
		layer.data.points.forEach((point, index) => {
			for (var key of ['cp1', 'cp2']) {
				if (point[key] != null) {
					add(index, key, point[key]);
				}
			}
		});
		return points;
	}

	/**
	 * true if this is the first point of path that is drawn now
	 */
	is_closing(layer, index, key) {
		return this.is_adding() && layer === config.layer && index == 0 && key == 'point' && layer.data.points.length > 1;
	}

	start_point_drag(layer, name, e) {
		super.start_point_drag(layer, name);
		var [index, key] = name.split(':');
		index = parseInt(index);
		Object.assign(this.point_drag, {
			index: index,
			part: key,
			moved: false,
			is_alt: e.altKey === true,
			is_closing: this.is_closing(layer, index, key),
		});
	}

	drag_point(e) {
		var mouse = this.get_mouse_info(e);
		if (!this.point_drag.moved) {
			if (Math.hypot(mouse.x - mouse.click_x, mouse.y - mouse.click_y) * config.ZOOM < MIN_DISTANCE) {
				return;
			}
			this.point_drag.moved = true;
		}
		super.drag_point(e);
	}

	move_point(start, name, position, e) {
		var { index, part, is_alt, is_closing } = this.point_drag;
		var point = start.data.points[index];
		position = { x: position.x - start.x, y: position.y - start.y };
		if (e.shiftKey) {
			position = this.keep_direction(position, point);
		}
		if (part != 'point') {
			point = move_handle(point, part, position, e.altKey);
		}
		else if (is_closing || is_alt) {
			var pulled = pull_handles(point, position);
			//Alt: next curve is already drawn, it is not changed
			point = is_closing && e.altKey ? { ...point, cp1: pulled.cp1, smooth: false } : pulled;
		}
		else {
			point = move_anchor(point, position.x, position.y);
		}
		return { data: { ...replace_point(start.data, index, point), closed: start.data.closed || is_closing } };
	}

	finish_point_drag() {
		var { layer, start, changes, index, part, moved, is_alt, is_closing } = this.point_drag;
		this.point_drag = null;
		this.snap_line_info = {x: null, y: null};
		config.need_render = true;
		if (!moved) {
			this.click_point(layer, index, part, is_alt);
			return;
		}
		//action must see state before drag
		layer.data = start.data;
		if (changes.data == undefined || JSON.stringify(changes.data) === JSON.stringify(start.data)) {
			return;
		}
		if (is_closing) {
			this.adding_id = null;
		}
		this.change_path(layer, changes.data, is_closing ? 'Close Path' : 'Move Point');
	}

	click_point(layer, index, part, is_alt) {
		var { data } = layer;
		if (part != 'point') {
			return;
		}
		if (is_alt) {
			var converted = convert_point(data, index);
			if (converted !== data) {
				this.change_path(layer, converted, 'Convert Point');
			}
			return;
		}
		if (config.TOOL.name != this.name) {
			//Select tool
			return;
		}
		var last = data.points.length - 1;
		if (this.is_adding()) {
			if (last > 0 && index == 0) {
				this.adding_id = null;
				this.change_path(layer, { ...data, closed: true }, 'Close Path');
			}
			else if (last > 0 && index == last) {
				this.finish_path();
			}
			return;
		}
		if (!data.closed && (index == 0 || index == last)) {
			this.adding_id = layer.id;
			if (index == 0 && last > 0) {
				//new points are always added to the end
				this.change_path(layer, reverse_path(data), 'Continue Path');
			}
			return;
		}
		if (last >= 2) {
			this.change_path(layer, remove_point(data, index), 'Remove Point');
		}
	}

	//mouse

	/**
	 * @returns {{index: number, t: number}|null} place of selected path that is under mouse
	 */
	find_line(layer, mouse) {
		var place = find_on_path(layer.data, { x: mouse.x - layer.x, y: mouse.y - layer.y });
		var distance = (config.mouse.is_touch ? LINE_DISTANCE_TOUCH : LINE_DISTANCE) / config.ZOOM;
		return place != null && place.distance <= distance ? place : null;
	}

	/**
	 * position of new point in layer
	 */
	get_new_position(e, mouse, layer) {
		var position = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		var { x, y } = layer || { x: 0, y: 0 };
		if (layer != null && e.shiftKey) {
			var last = layer.data.points[layer.data.points.length - 1];
			position = this.keep_direction(position, { x: x + last.x, y: y + last.y });
		}
		else {
			position = this.get_snapped_position(e, position.x, position.y, layer?.id);
		}
		return { x: position.x - x, y: position.y - y };
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		this.drag = null;
		this.cancel_pending();
		if (mouse.click_valid == false) {
			return;
		}
		var layer = this.get_edited_layer();
		if (!this.is_adding()) {
			var place = layer != null ? this.find_line(layer, mouse) : null;
			if (place != null) {
				this.set_pending({
					layer, index: place.index + 1, start: layer.data, title: 'Add Point', is_new: false,
				}, split_path(layer.data, place.index, place.t));
				return;
			}
			if (this.start_edit(mouse)) {
				return;
			}
			//new path
			app.GUI.GUI_object.deselect();
			layer = null;
		}
		else if (layer == null) {
			//locked while it was drawn
			this.Base_layers.warn_if_locked([config.layer]);
			return;
		}
		var start = layer != null ? layer.data : { closed: false, points: [] };
		var point = { ...this.get_new_position(e, mouse, layer), cp1: null, cp2: null, smooth: false };
		this.set_pending({
			layer, index: start.points.length, start, title: 'Add Point', is_new: true,
		}, { ...start, points: [...start.points, point] });
	}

	/**
	 * shows new data until mouse is released
	 */
	set_pending(pending, data) {
		this.pending = pending;
		pending.data = data;
		if (pending.layer != null) {
			pending.layer.data = data;
		}
		config.need_render = true;
	}

	/**
	 * mouse was not released, e.g. touch was canceled
	 */
	cancel_pending() {
		if (this.pending != null && this.pending.layer != null) {
			this.pending.layer.data = this.pending.start;
		}
		this.pending = null;
		config.need_render = true;
	}

	mousemove(e) {
		if (this.pending == null) {
			super.mousemove(e);
			if (this.is_adding()) {
				//line to the mouse
				config.need_render = true;
			}
			return;
		}
		var mouse = this.get_mouse_info(e);
		var { layer, index, data, is_new } = this.pending;
		if (!this.pending.moved) {
			if (Math.hypot(mouse.x - mouse.click_x, mouse.y - mouse.click_y) * config.ZOOM < MIN_DISTANCE) {
				return;
			}
			this.pending.moved = true;
		}
		var point = data.points[index];
		var position = { x: Math.round(mouse.x) - (layer?.x ?? 0), y: Math.round(mouse.y) - (layer?.y ?? 0) };
		if (!is_new) {
			position = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), layer.id);
			point = move_anchor(point, position.x - layer.x, position.y - layer.y);
		}
		else {
			if (e.shiftKey) {
				position = this.keep_direction(position, point);
			}
			point = e.altKey ? { ...point, cp2: position, smooth: false } : pull_handles(point, position);
		}
		this.set_pending(this.pending, replace_point(data, index, point));
	}

	mouseup(e) {
		if (this.pending == null) {
			super.mouseup(e);
			return;
		}
		this.mousemove(e);
		var { layer, start, data, title } = this.pending;
		this.pending = null;
		this.snap_line_info = {x: null, y: null};
		config.need_render = true;
		if (layer == null) {
			this.insert_path(data);
			return;
		}
		//action must see old state
		layer.data = start;
		this.change_path(layer, data, title);
	}

	async insert_path(data) {
		await this.insert_shape_layer({ x: 0, y: 0 }, {
			data: data,
			width: null,
			height: null,
			hide_selection_if_active: true,
			rotate: null,
			status: null,
		});
		if (config.TOOL.name == this.name && config.layer.type == this.name) {
			this.adding_id = config.layer.id;
			app.GUI.GUI_object.select(config.layer.id);
		}
	}

	/**
	 * click on place where nothing can be started
	 */
	async click(mouse, on_selected) {
		if (on_selected) {
			await super.click(mouse, on_selected);
		}
	}

	update_cursor(mouse) {
		var layer = this.get_edited_layer();
		var cursor = null;
		if (layer != null && !app.GUI.GUI_object.is_over_point) {
			cursor = this.is_adding() ? 'crosshair' : this.find_line(layer, mouse) != null ? 'copy' : null;
		}
		if (cursor == null) {
			super.update_cursor(mouse);
			return;
		}
		document.getElementById('main_wrapper').style.cursor = cursor;
	}

	//helpers on canvas

	render_overlay() {
		super.render_overlay();
		if (this.pending != null && this.pending.layer == null) {
			this.render_points({ x: 0, y: 0, data: this.pending.data });
		}
		else if (this.pending == null && this.point_drag == null && this.is_adding() && config.mouse.valid && !config.mouse.is_touch) {
			this.render_next_line(config.layer);
		}
	}

	/**
	 * how path would look after click
	 */
	render_next_line(layer) {
		var last = layer.data.points[layer.data.points.length - 1];
		var { x, y } = config.mouse;
		this.render_outline(layer, { closed: false, points: [last, { x: x - layer.x, y: y - layer.y, cp1: null, cp2: null }] });
	}

	render_outline(layer, data) {
		var { ctx } = this;
		ctx.save();
		ctx.setLineDash([]);
		for (var [size, color] of [[3, '#ffffff'], [1, '#000000']]) {
			ctx.lineWidth = size / config.ZOOM;
			ctx.strokeStyle = color;
			ctx.beginPath();
			trace_path(ctx, data, layer.x, layer.y);
			ctx.stroke();
		}
		ctx.restore();
	}

	render_points(layer) {
		if (this.Base_layers.is_locked(layer)) {
			return;
		}
		var { ctx } = this;
		var { points } = layer.data;
		var pixel = 1 / config.ZOOM;
		this.render_outline(layer, layer.data);
		for (var { x, y, cp1, cp2 } of points) {
			for (var control of [cp1, cp2]) {
				if (control != null) {
					this.Helper.draw_special_line(ctx, layer.x + x, layer.y + y, layer.x + control.x, layer.y + control.y);
				}
			}
		}
		ctx.save();
		ctx.setLineDash([]);
		ctx.lineWidth = 1.5 * pixel;
		ctx.strokeStyle = '#000000';
		var is_adding = this.is_adding();
		points.forEach((point, index) => {
			for (var control of [point.cp1, point.cp2]) {
				if (control != null) {
					ctx.fillStyle = '#ffffff';
					ctx.beginPath();
					ctx.arc(layer.x + control.x, layer.y + control.y, 4 * pixel, 0, 2 * Math.PI);
					ctx.fill();
					ctx.stroke();
				}
			}
			//path continues from the black one
			ctx.fillStyle = is_adding && index == points.length - 1 ? '#000000' : '#ffffff';
			ctx.beginPath();
			ctx.rect(layer.x + point.x - 4 * pixel, layer.y + point.y - 4 * pixel, 8 * pixel, 8 * pixel);
			ctx.fill();
			ctx.stroke();
		});
		ctx.restore();
	}

	//other tools

	/**
	 * @param {object} layer
	 * @returns {{path: Path2D, bounds: object}|null} area inside of path in document coordinates, open path is closed
	 *     with straight line. Null if there is no area.
	 */
	get_area(layer) {
		var bounds = get_path_bounds(layer.data);
		if (bounds == null || !bounds.width || !bounds.height) {
			return null;
		}
		var path = new Path2D();
		trace_path(path, layer.data, layer.x, layer.y);
		return { path, bounds: { ...bounds, x: bounds.x + layer.x, y: bounds.y + layer.y } };
	}

}

export default Pen_class;
