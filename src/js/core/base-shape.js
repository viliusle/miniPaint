import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './base-tools.js';
import Base_selection_class from './base-selection.js';
import Dialog_class from './../libs/popup.js';
import { set_line_style, fit_corners } from './../libs/line-style.js';

//screen pixels, shorter drag is a click
const MIN_DISTANCE = 3;

//screen pixels, distance from center of point where it can be grabbed
const POINT_DISTANCE = 8;
const POINT_DISTANCE_TOUCH = 16;

//browser sends mouse events after touch, ms
const TOUCH_DELAY = 700;

/**
 * Base class of shape tools: one drag creates one vector layer.
 *
 * Drawn shape stays selected (GUI_object_class.get_target()): it has handles, drag inside of it moves it, and top bar
 * changes it. Drag in other place draws next shape, click selects other shape, Escape or click in empty place unselects.
 * Click when nothing is selected asks for exact size. Keys: Shift - proportions, Alt - from center, Ctrl - no snapping.
 *
 * Simple shape needs only its name, best_ratio and coords. Other shapes have their own draw(). If shape is added not by
 * dragging its box, see Base_point_shape_class. Shape can have points that are dragged: get_points(), move_point().
 */
class Base_shape_class extends Base_tools_class {

	/**
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {string} name tool and layer type
	 * @param {number} [best_ratio] width / height, used when Shift is pressed
	 * @param {number[][]} [coords] corners in 100 x 100 box
	 */
	constructor(ctx, name, best_ratio = 1, coords = null) {
		super();
		this.ctx = ctx;
		this.name = name;
		this.title = this.Helper.ucfirst(name).replace(/_/g, ' '); //in history
		this.is_shape = true;
		this.best_ratio = best_ratio;
		this.coords = coords;
		this.layer = {};
		this.snap_line_info = {x: null, y: null};
		this.shape_mouse_click = {x: null, y: null};
		this.drag = null; //{type: new, move or resize, layer, start, inserted}
		this.point_drag = null; //{layer, key, start, changes}
		this.last_touch = 0;
		this.last_size = null; //of dialog

		//icon in the list of shapes
		this.demo_params = {};
		this.demo_fit = false; //true: icon has best_ratio, otherwise it fills all place

		this.POP = new Dialog_class();
		this.Base_selection = new Base_selection_class(ctx, {
			enable_background: false,
			enable_borders: true,
			enable_controls: true,
			enable_rotation: true,
			enable_move: true,
			keep_ratio: false,
			data_function: () => app.GUI.GUI_object.get_target(),
		}, name);
	}

	load() {
		this.default_events();
	}

	/**
	 * @returns {object} params of new layer
	 */
	getParams() {
		var params = super.getParams();
		for (var key in params) {
			if (params[key] !== null && typeof params[key] == 'object') {
				//list, layer needs only selected value
				params[key] = params[key].value;
			}
		}
		return params;
	}

	//drawing

	render(ctx, layer) {
		ctx.save();
		this.set_styles(ctx, layer.params);

		//draw with rotation support
		ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
		ctx.rotate(layer.rotate * Math.PI / 180);
		this.draw(ctx, -layer.width / 2, -layer.height / 2, layer.width, layer.height, layer.params, layer);

		ctx.restore();
	}

	set_styles(ctx, params) {
		ctx.strokeStyle = params.border ? params.border_color : 'transparent';
		ctx.fillStyle = params.fill ? params.fill_color : 'transparent';
		ctx.lineWidth = params.border_size;
		set_line_style(ctx, params.line_style, params.border_size);
	}

	/**
	 * draws shape with styles that are already set, position 0, 0 is center of shape
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {number} x
	 * @param {number} y
	 * @param {number} width
	 * @param {number} height
	 * @param {object} params
	 * @param {object} [layer] not given for icon
	 */
	draw(ctx, x, y, width, height, params, layer) {
		this.draw_coords(ctx, x, y, width, height, this.coords);
	}

	draw_coords(ctx, x, y, width, height, coords) {
		var points = coords.map((point) => ({ x: x + point[0] * width / 100, y: y + point[1] * height / 100 }));
		ctx.lineJoin = 'round';
		ctx.beginPath();
		for (var point of points) {
			ctx.lineTo(point.x, point.y);
		}
		fit_corners(ctx, points);
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}

	/**
	 * draws icon for menu of shapes, black, because css filter gives it color of theme
	 */
	demo(ctx, x, y, width, height) {
		if (this.demo_fit) {
			x += (width - height * this.best_ratio) / 2;
			width = height * this.best_ratio;
		}
		ctx.save();
		this.set_demo_styles(ctx);
		ctx.translate(x + width / 2, y + height / 2);
		this.draw(ctx, -width / 2, -height / 2, width, height, this.demo_params);
		ctx.restore();
	}

	set_demo_styles(ctx) {
		ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
		ctx.strokeStyle = '#000';
		ctx.lineWidth = 1.5;
	}

	render_overlay() {
		this.render_overlay_parent(this.Base_layers.ctx);

		var layer = app.GUI.GUI_object.get_target();
		if (layer != null) {
			var tool = app.GUI.GUI_object.get_layer_tool(layer);
			if (tool != null && tool.is_shape) {
				tool.render_points(layer);
			}
		}
		if (this.drag != null && (this.drag.type == 'resize' || this.drag.inserted)) {
			this.render_size_label(config.layer);
		}
	}

	/**
	 * called by Select tool
	 */
	select() {
		if (this.point_drag != null) {
			this.render_overlay_parent(this.Base_layers.ctx);
		}
		this.render_points(config.layer);
	}

	render_points(layer) {
		if (this.is_drawn_now(layer) || this.Base_layers.is_locked(layer)) {
			return;
		}
		var points = this.get_points(layer);
		for (var key in points) {
			this.Helper.draw_control_point(this.ctx, points[key].x, points[key].y);
		}
	}

	/**
	 * @returns {string} size that is shown while shape is drawn
	 */
	get_size_text(layer) {
		return Math.round(Math.abs(layer.width)) + ' x ' + Math.round(Math.abs(layer.height));
	}

	render_size_label(layer) {
		if (layer.width == null) {
			return;
		}
		var ctx = this.Base_layers.ctx_overlay;
		var pixel = 1 / config.ZOOM;
		var text = app.GUI.GUI_object.get_layer_tool(layer).get_size_text(layer);
		ctx.save();
		ctx.font = 12 * pixel + 'px Arial';
		ctx.textBaseline = 'middle';
		var x = config.mouse.x + 16 * pixel;
		var y = config.mouse.y + 18 * pixel;
		ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
		ctx.fillRect(x, y, ctx.measureText(text).width + 12 * pixel, 20 * pixel);
		ctx.fillStyle = '#ffffff';
		ctx.fillText(text, x + 6 * pixel, y + 10 * pixel);
		ctx.restore();
	}

	//points of shape

	is_drawn_now(layer) {
		return layer.status == 'draft' && config.TOOL.name == this.name;
	}

	/**
	 * @param {object} layer
	 * @returns {object} points that can be dragged: key => {x, y} in document
	 */
	get_points(layer) {
		return {};
	}

	/**
	 * point is dragged
	 *
	 * @param {object} start layer properties before drag
	 * @param {string} key
	 * @param {{x: number, y: number}} position in document
	 * @param {Event} e
	 * @returns {object} new layer properties
	 */
	move_point(start, key, position, e) {
		return {};
	}

	/**
	 * @returns {string|undefined} key of point at document position
	 */
	find_point(layer, position) {
		if (this.is_drawn_now(layer)) {
			return undefined;
		}
		var points = this.get_points(layer);
		var distance = (key) => Math.hypot(points[key].x - position.x, points[key].y - position.y);
		var max_distance = (config.mouse.is_touch ? POINT_DISTANCE_TOUCH : POINT_DISTANCE) / config.ZOOM;
		return Object.keys(points).filter((key) => distance(key) <= max_distance)
			.sort((a, b) => distance(a) - distance(b))[0];
	}

	/**
	 * @param {object} layer
	 * @param {string} key
	 * @param {Event} e
	 */
	start_point_drag(layer, key, e) {
		this.point_drag = { layer: layer, key: key, start: Object.assign({}, layer), changes: {} };
	}

	drag_point(e) {
		var mouse = this.get_mouse_info(e);
		var { layer, key, start } = this.point_drag;
		var position = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), layer.id);
		this.point_drag.changes = this.move_point(start, key, position, e);
		Object.assign(layer, this.point_drag.changes);
		config.need_render = true;
	}

	finish_point_drag() {
		var { layer, start, changes } = this.point_drag;
		this.point_drag = null;
		this.snap_line_info = {x: null, y: null};
		config.need_render = true;
		var keys = Object.keys(changes);
		if (keys.every((key) => JSON.stringify(changes[key]) === JSON.stringify(start[key]))) {
			return;
		}
		//action must see state before drag
		for (var key of keys) {
			layer[key] = start[key];
		}
		app.State.do_action(
			new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details', [
				new app.Actions.Update_layer_action(layer.id, changes)
			])
		);
	}

	//mouse

	/**
	 * returns given position, or the closest snap position
	 *
	 * @param {Event} e
	 * @param {number} x
	 * @param {number} y
	 * @param {int} [exclude_id] layer that is not used for snapping
	 * @returns {{x: number, y: number}}
	 */
	get_snapped_position(e, x, y, exclude_id) {
		var snap = this.calc_snap_position(e, x, y, exclude_id);
		return { x: snap?.x ?? x, y: snap?.y ?? y };
	}

	/**
	 * moves position so that its line to the other point has angle of 45 degrees steps
	 */
	keep_direction(position, other) {
		var dx = position.x - other.x;
		var dy = position.y - other.y;
		var step = Math.PI / 4;
		var angle = Math.round(Math.atan2(dy, dx) / step) * step;
		var length = dx * Math.cos(angle) + dy * Math.sin(angle);
		return { x: Math.round(other.x + length * Math.cos(angle)), y: Math.round(other.y + length * Math.sin(angle)) };
	}

	/**
	 * returns true if shape must keep best_ratio
	 */
	is_fixed_ratio(e, params) {
		return e.shiftKey == true;
	}

	/**
	 * properties of new layer that are different from default
	 */
	get_layer_settings(params) {
		return {};
	}

	/**
	 * adds new draft layer
	 *
	 * @param {object} position {x, y}
	 * @param {object} [settings]
	 */
	insert_shape_layer(position, settings) {
		this.layer = {
			type: this.name,
			params: this.clone(this.getParams()),
			status: 'draft',
			render_function: [this.name, 'render'],
			x: Math.round(position.x),
			y: Math.round(position.y),
			color: null,
			is_vector: true,
			...settings,
		};
		if (this.layer.color != null) {
			app.GUI.GUI_colors.add_recent(this.layer.color);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('new_' + this.name + '_layer', 'New ' + this.title + ' Layer', [
				new app.Actions.Insert_layer_action(this.layer)
			])
		);
	}

	/**
	 * returns position and size of layer for current mouse position
	 */
	get_shape_box(e, mouse) {
		var click_x = Math.round(this.shape_mouse_click.x);
		var click_y = Math.round(this.shape_mouse_click.y);
		var position = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), config.layer.id);

		var width = Math.abs(position.x - click_x);
		var height = Math.abs(position.y - click_y);

		if (this.is_fixed_ratio(e, this.getParams())) {
			if (width < height * this.best_ratio) {
				width = height * this.best_ratio;
			}
			else {
				height = width / this.best_ratio;
			}
		}
		if (e.altKey) {
			//from center
			return { x: click_x - width, y: click_y - height, width: width * 2, height: height * 2 };
		}
		return {
			x: position.x < click_x ? click_x - width : click_x,
			y: position.y < click_y ? click_y - height : click_y,
			width,
			height,
		};
	}

	/**
	 * true if this tool must ignore event: point of shape is dragged, or it is mouse event sent after touch
	 */
	is_ignored(e) {
		if (e.type.startsWith('touch')) {
			this.last_touch = Date.now();
		}
		else if (Date.now() - this.last_touch < TOUCH_DELAY) {
			return true;
		}
		return app.GUI.GUI_object.is_point_drag;
	}

	default_dragStart(e) {
		if (config.TOOL.name == this.name && !this.is_ignored(e)) {
			this.mousedown(e);
		}
	}

	default_dragMove(e) {
		if (config.TOOL.name == this.name && !this.is_ignored(e)) {
			this.mousemove(e);
		}
	}

	default_dragEnd(e) {
		if (config.TOOL.name == this.name && !this.is_ignored(e)) {
			this.mouseup(e);
		}
	}

	get_select_tool() {
		return app.GUI.GUI_object.get_tool('select');
	}

	/**
	 * true if drag from this position moves the layer
	 */
	is_inside(layer, position) {
		if (layer.width == null) {
			//only visible pixels
			return this.get_select_tool().find_layer_at(position.x, position.y) === layer;
		}
		return this.Base_selection.is_inside(layer, position);
	}

	/**
	 * starts resize, rotation or move of selected shape
	 *
	 * @returns {boolean} false if mouse is not on it
	 */
	start_edit(mouse) {
		var layer = app.GUI.GUI_object.get_target();
		if (layer == null || this.Base_layers.is_locked(layer)) {
			return false;
		}
		var start = this.Base_selection.get_geometry(layer);
		if (this.Base_selection.mouse_lock != null) {
			this.drag = { type: 'resize', layer, start };
			return true;
		}
		if (app.GUI.GUI_object.get_layer_tool(layer).is_inside(layer, mouse)) {
			this.drag = { type: 'move', layer, start, moved: false };
			return true;
		}
		return false;
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		this.drag = null;
		if (mouse.click_valid == false || this.start_edit(mouse)) {
			return;
		}
		this.shape_mouse_click = this.get_snapped_position(e, mouse.x, mouse.y);
		this.drag = { type: 'new', inserted: false };
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag == null) {
			this.update_cursor(mouse);
			return;
		}
		if (mouse.is_drag == false) {
			return;
		}
		if (this.drag.type == 'move') {
			this.move_shape(e, mouse);
		}
		else if (this.drag.type == 'resize') {
			if (this.Base_selection.current_angle !== null) {
				this.drag.layer.rotate = this.Base_selection.current_angle;
			}
		}
		else {
			if (!this.drag.inserted) {
				if (Math.hypot(mouse.x - mouse.click_x, mouse.y - mouse.click_y) * config.ZOOM < MIN_DISTANCE) {
					return;
				}
				this.drag.inserted = true;
				this.insert_shape_layer(this.shape_mouse_click, this.get_layer_settings(this.getParams()));
			}
			Object.assign(config.layer, this.get_shape_box(e, mouse));
		}
		this.Base_layers.render();
	}

	mouseup(e) {
		var mouse = this.get_mouse_info(e);
		var drag = this.drag;
		this.drag = null;
		if (drag == null) {
			return;
		}
		config.need_render = true;

		if (drag.type == 'resize') {
			var action = this.Base_selection.get_resize_action(drag.layer, drag.start);
			if (action != null) {
				app.State.do_action(action);
			}
		}
		else if (drag.type == 'move') {
			this.finish_move(drag, mouse);
		}
		else if (!drag.inserted) {
			this.snap_line_info = {x: null, y: null};
			this.click(mouse);
		}
		else {
			this.finish_shape(e, mouse);
		}
	}

	finish_shape(e, mouse) {
		var box = this.get_shape_box(e, mouse);
		this.snap_line_info = {x: null, y: null};

		if (!box.width && !box.height) {
			//same coordinates - cancel
			app.State.scrap_last_action();
			return;
		}

		app.State.do_action(
			new app.Actions.Update_layer_action(config.layer.id, { ...box, status: null }),
			{ merge_with_history: 'new_' + this.name + '_layer' }
		);
		app.GUI.GUI_object.select(config.layer.id);
	}

	update_cursor(mouse) {
		var { GUI_object, GUI_tools } = app.GUI;
		var layer = GUI_object.get_target();
		if (layer != null && layer.width != null && !this.Base_selection.is_line(layer)) {
			//done by Base_selection_class
			return;
		}
		var cursor = GUI_tools.get_default_cursor();
		if (layer != null) {
			cursor = GUI_object.is_over_point ? 'pointer'
				: GUI_object.get_layer_tool(layer).is_inside(layer, mouse) ? 'move' : 'crosshair';
		}
		document.getElementById('main_wrapper').style.cursor = cursor;
	}

	move_shape(e, mouse) {
		var { layer, start } = this.drag;
		var dx = Math.round(mouse.x - mouse.click_x);
		var dy = Math.round(mouse.y - mouse.click_y);
		if (!this.drag.moved && Math.hypot(dx, dy) * config.ZOOM < MIN_DISTANCE) {
			return;
		}
		this.drag.moved = true;
		if (e.shiftKey) {
			//one direction
			[dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
		}
		layer.x = start.x + dx;
		layer.y = start.y + dy;
		if (layer.width != null) {
			var Select = this.get_select_tool();
			var snap = Select.calc_snap(e, layer.x, layer.y);
			this.snap_line_info = Select.snap_line_info;
			Select.snap_line_info = {x: null, y: null};
			layer.x = snap?.x ?? layer.x;
			layer.y = snap?.y ?? layer.y;
		}
	}

	finish_move({ layer, start, moved }, mouse) {
		this.snap_line_info = {x: null, y: null};
		if (!moved) {
			this.click(mouse, true);
			return;
		}
		var { x, y } = layer;
		layer.x = start.x;
		layer.y = start.y;
		if (x === start.x && y === start.y) {
			return;
		}
		app.State.do_action(
			new app.Actions.Bundle_action('move_layer', 'Move Layer', [
				new app.Actions.Update_layer_action(layer.id, { x, y })
			])
		);
	}

	/**
	 * click without drag: selects shape under mouse, or unselects, or asks for size of new shape
	 *
	 * @param {object} mouse
	 * @param {boolean} on_selected click on box of selected shape
	 */
	async click(mouse, on_selected = false) {
		var GUI_object = app.GUI.GUI_object;
		var { x, y } = mouse;
		var selected = GUI_object.get_target();
		var layer = this.get_select_tool().find_layer_at(x, y);
		var tool = layer != null ? GUI_object.get_layer_tool(layer) : null;
		if (tool != null && tool.is_shape && !this.Base_layers.is_locked(layer)) {
			if (layer !== config.layer) {
				await app.State.do_action(new app.Actions.Select_layer_action(layer.id));
			}
			if (this.Base_layers.get_selected_layers().length > 1) {
				this.Base_layers.set_extra_selection([]);
			}
			GUI_object.select(layer.id);
		}
		else if (selected != null) {
			if (!on_selected) {
				GUI_object.deselect();
			}
		}
		else {
			this.show_size_dialog({ x, y });
		}
	}

	//exact size

	/**
	 * @returns {object[]} fields of dialog, values are last used
	 */
	get_size_params() {
		var size = this.last_size || { width: 100, height: Math.round(100 / this.best_ratio) };
		return [
			{ name: 'width', title: 'Width:', value: size.width },
			{ name: 'height', title: 'Height:', value: size.height },
		];
	}

	/**
	 * @param {object} params values of dialog
	 * @returns {{width: number, height: number}}
	 */
	get_box_from_params(params) {
		return { width: Math.abs(params.width), height: Math.abs(params.height) };
	}

	show_size_dialog(position) {
		this.POP.show({
			title: app.Shortcuts.get_tool_title(config.TOOL),
			params: this.get_size_params(),
			on_finish: async (params) => {
				var size = {};
				for (var key in params) {
					size[key] = parseFloat(params[key]) || 0;
				}
				var box = this.get_box_from_params(size);
				if (!box.width && !box.height) {
					return;
				}
				this.last_size = size;
				await this.insert_shape_layer(position, { ...this.get_layer_settings(this.getParams()), ...box, status: null });
				app.GUI.GUI_object.select(config.layer.id);
			},
		});
	}

}

export default Base_shape_class;
