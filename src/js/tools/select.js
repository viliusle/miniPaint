import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_class, { OBJECT_COLOR } from './../core/base-selection.js';
import Helper_class from './../libs/helpers.js';
import Dialog_class from './../libs/popup.js';
import Layer_align_class from './../modules/layer/align.js';
import Layer_delete_class from './../modules/layer/delete.js';

//screen pixels, shorter drag of selection box is a click
const MARQUEE_MIN_DISTANCE = 3;

//image is scaled down to this size to find its visible area
const CONTENT_SCAN_SIZE = 256;

/**
 * true if convex polygons touch each other (separating axis)
 *
 * @param {number[][]} a points [x, y]
 * @param {number[][]} b
 */
function is_overlap(a, b) {
	for (var polygon of [a, b]) {
		for (var i = 0; i < polygon.length; i++) {
			var [x1, y1] = polygon[i];
			var [x2, y2] = polygon[(i + 1) % polygon.length];
			var project = ([x, y]) => x * (y2 - y1) - y * (x2 - x1);
			var values_a = a.map(project);
			var values_b = b.map(project);
			if (Math.max(...values_a) < Math.min(...values_b) || Math.max(...values_b) < Math.min(...values_a)) {
				return false;
			}
		}
	}
	return true;
}

/**
 * true if convex polygon has all points inside
 */
function is_surrounding(polygon, points) {
	var signs = polygon.flatMap(([x1, y1], i) => {
		var [x2, y2] = polygon[(i + 1) % polygon.length];
		return points.map(([x, y]) => Math.sign((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)));
	});
	return signs.every((sign) => sign >= 0) || signs.every((sign) => sign <= 0);
}

class Select_tool_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Layer_align = new Layer_align_class();
		this.Layer_delete = new Layer_delete_class();
		this.ctx = ctx;
		this.name = 'select';
		this.saved = false;
		this.mousedown_dimensions = { x: null, y: null, width: null, height: null };
		this.keyboard_move_start_position = null;
		this.moving = false;
		this.resizing = false;
		this.snap_line_info = {x: null, y: null};
		this.resize_start = null;
		this.group_positions = null; //start positions of layers, when group is moved
		this.moving_locked = false; //drag on locked layer
		this.starting = null; //promise while mousedown() selects layer, start position is not known yet

		var sel_config = {
			enable_background: false,
			enable_borders: true,
			enable_controls: true,
			keep_ratio: true,
			enable_rotation: true,
			enable_move: true,
			outline_layers: true,
			data_function: () => this.get_box(),
		};
		this.move_box = null; //box of several layers at start of moving them
		this.hover_layer = null; //layer under mouse that click would select, see update_hover()
		this.hover_pending = false;
		this.hit_canvas = null;
		this.is_click = false; //mouse is pressed on layers without modifiers, and not dragged
		this.marquee = null; //box that selects layers: {x, y, ctrl, add, active, rect, layers}
		this.outline_cache = new WeakMap(); //layer => {refs, points}, see get_layer_outline()
		this.image_area_cache = new WeakMap(); //image => visible area, see get_image_area()
		this.Base_selection = new Base_selection_class(ctx, sel_config, this.name);
	}

	load() {
		var _this = this;

		//mouse events
		document.addEventListener('mousedown', function (e) {
			_this.dragStart(e);
		});
		document.addEventListener('mousemove', function (e) {
			_this.dragMove(e);
		});
		document.addEventListener('mouseup', function (e) {
			_this.dragEnd(e);
		});

		// collect touch events
		document.addEventListener('touchstart', function (e) {
			_this.dragStart(e);
		});
		document.addEventListener('touchmove', function (e) {
			_this.dragMove(e);
		});
		document.addEventListener('touchend', function (e) {
			_this.dragEnd(e);
		});

		//keyboard actions
		document.addEventListener('keydown', (event) => {
			if (!this.is_keyboard_used())
				return;
			if (this.POP.get_active_instances() > 0) {
				return;
			}
			if (this.Helper.is_input(event.target))
				return;
			var k = event.key;

			if (k == "Escape" && config.TOOL.name != this.name) {
				//shape tool: next shape will be new
				app.GUI.GUI_object.deselect();
				return;
			}
			if (k == "Escape" && this.marquee != null) {
				this.marquee = null;
				config.need_render = true;
				return;
			}
			if (k == "Escape" && !this.moving && !this.resizing && this.group_positions == null) {
				//not while layers are moved
				this.keep_active_layer();
				return;
			}
			if (k == "ArrowUp") {
				this.move(0, -1, event);
			}
			else if (k == "ArrowDown") {
				this.move(0, 1, event);
			}
			else if (k == "ArrowRight") {
				this.move(1, 0, event);
			}
			else if (k == "ArrowLeft") {
				this.move(-1, 0, event);
			}
			if (k == "Delete" && !event.altKey) {
				//all selected layers
				this.Layer_delete.delete();
			}
		});
		document.addEventListener('keyup', (event) => {
			if (!this.is_keyboard_used())
				return;
			if (this.POP.active == true)
				return;
			if (this.Helper.is_input(event.target))
				return;
			var k = event.key;
			if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) {
				if (this.group_positions) {
					this.finish_group_move();
				}
				else if (this.keyboard_move_start_position) {
					let x = config.layer.x;
					let y = config.layer.y;
					config.layer.x = this.keyboard_move_start_position.x;
					config.layer.y = this.keyboard_move_start_position.y;
					app.State.do_action(
						new app.Actions.Bundle_action('move_layer', 'Move Layer', [
							new app.Actions.Update_layer_action(config.layer.id, { x, y })
						])
					);
					this.keyboard_move_start_position = null;
				}
			}
		});
	}

	on_leave() {
		this.marquee = null;
	}

	/**
	 * true if keys move or delete active layer: also object that is edited with shape tool
	 */
	is_keyboard_used() {
		return config.TOOL.name == this.name || app.GUI.GUI_object.get_target() != null;
	}

	/**
	 * buttons of align and distribute, like in Photoshop
	 */
	on_params_update(data) {
		var match = /^(align|distribute)_(\w+)$/.exec(data.key);
		if (match == null) {
			return;
		}
		//button, not toggle
		config.TOOL.attributes[data.key].value = false;
		var button = document.getElementById(data.key);
		if (button) {
			button.setAttribute('aria-pressed', false);
		}
		var method = match[1] == 'align' ? match[2] : 'distribute_' + match[2];
		return this.Layer_align[method]();
	}

	dragStart(event) {
		var mouse = this.get_mouse_info(event);
		if (config.TOOL.name != this.name)
			return;
		if (mouse.click_valid == false) {
			return;
		}

		var starting = this.starting = this.mousedown(event).finally(() => {
			if (this.starting === starting) {
				this.starting = null;
			}
		});
	}

	dragMove(event) {
		var mouse = this.get_mouse_info(event);
		if (config.TOOL.name != this.name)
			return;
		this.update_hover();
		if (mouse.click_valid == false) {
			return;
		}

		this.mousemove(event);
	}

	dragEnd(event) {
		var mouse = this.get_mouse_info(event);
		if (config.TOOL.name != this.name)
			return;
		if (mouse.click_valid == false) {
			return;
		}

		this.mouseup(event);
		this.Base_layers.render();
	}

	async mousedown(e) {
		var mouse = this.get_mouse_info(e);
		//can be left when drag was taken by point of shape, see Base_point_shape_class
		this.marquee = null;
		this.is_click = false;
		if (mouse.click_valid == false || config.mouse_lock === true) {
			return;
		}

		this.resize_start = this.Base_selection.get_geometry(config.layer);
		this.set_hover(null);

		if (this.Base_selection.mouse_lock != null && this.is_multi_move()) {
			//handle of box around several layers: free transform, like in Photoshop
			this.start_transform();
			return;
		}
		if (this.Base_selection.mouse_lock != null) {
			this.resizing = true;
			this.Base_selection.find_settings().keep_ratio = config.layer.type === 'image';
			if (config.layer.type === 'text' && config.layer.params && config.layer.params.boundary === 'dynamic') {
				config.layer.params.boundary = 'box';
			}
		}
		else if (this.is_marquee_start(e, mouse)) {
			//drag selects layers, click is handled in mouseup
			this.moving = false;
			this.marquee = {
				x: mouse.x,
				y: mouse.y,
				ctrl: e.ctrlKey || e.metaKey,
				add: e.shiftKey === true,
				active: false, //true when mouse is dragged
				rect: null,
				layers: [], //layers to select, top first
			};
			return;
		}
		else {
			this.moving = true;
			this.is_click = !e.shiftKey && this.getParams().auto_select != false;
			await this.select_clicked(e);
			this.Base_selection.find_settings().keep_ratio = config.layer.type === 'image';
			this.saved = false;
			if (config.layer.x === null && this.Base_layers.is_adjustment(config.layer)) {
				//adjustment layer without mask has no position
				this.moving = false;
			}
			if (this.moving && this.get_moved_layers().some((layer) => this.Base_layers.is_locked(layer))) {
				//click only selects locked layer, drag shows error
				this.moving = false;
				this.moving_locked = true;
			}
			if (this.moving && this.is_multi_move()) {
				this.start_group_move();
			}
		}

		this.mousedown_dimensions = {
			x: Math.round(config.layer.x),
			y: Math.round(config.layer.y),
			width: Math.round(config.layer.width),
			height: Math.round(config.layer.height)
		};
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.is_drag == false || mouse.click_valid == false || config.mouse_lock === true) {
			return;
		}
		if (this.marquee != null) {
			this.update_marquee(mouse);
			return;
		}
		if (Math.round(mouse.x - mouse.click_x) != 0 || Math.round(mouse.y - mouse.click_y) != 0) {
			this.is_click = false;
		}
		if (this.starting != null) {
			//touch: first moves come together with mousedown, see Base_touch_class. Next move has whole distance.
			return;
		}
		if (this.moving_locked) {
			this.moving_locked = false;
			this.Base_layers.warn_if_locked(this.get_moved_layers());
			return;
		}
		if (this.resizing) {

			//also handle rotation
			let rotate = this.Base_selection.current_angle
			if(config.layer.rotate != rotate && rotate !== null){
				config.layer.rotate = rotate;
			}

			return;
		}
		else if (this.moving && this.group_positions) {
			//move all layers of group
			this.move_group(...this.get_drag_distance(e, mouse));
		}
		else if (this.moving) {
			//move object
			let [dx, dy] = this.get_drag_distance(e, mouse);
			config.layer.x = this.mousedown_dimensions.x + dx;
			config.layer.y = this.mousedown_dimensions.y + dy;

			//apply snap
			var snap_info = this.calc_snap(e, config.layer.x, config.layer.y);
			if(snap_info != null){
				if(snap_info.x != null) {
					config.layer.x = snap_info.x;
				}
				if(snap_info.y != null) {
					config.layer.y = snap_info.y;
				}
			}

			config.need_render = true;
		}
	}

	async mouseup(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false || config.mouse_lock === true) {
			return;
		}
		if (this.starting != null) {
			//short touch: mousedown and mouseup come together
			await this.starting;
		}
		if (this.marquee != null) {
			this.finish_marquee(e);
			return;
		}
		if (this.resizing) {
			let action = this.Base_selection.get_resize_action(config.layer, this.resize_start);
			if (action != null) {
				app.State.do_action(action);
			}
		}
		else if (this.moving && this.group_positions) {
			this.finish_group_move();
		}
		else if (this.moving) {
			var [dx, dy] = this.get_drag_distance(e, mouse);
			var new_x = this.mousedown_dimensions.x + dx;
			var new_y = this.mousedown_dimensions.y + dy;
			config.layer.x = this.mousedown_dimensions.x;
			config.layer.y = this.mousedown_dimensions.y;

			if(mouse.x - mouse.click_x || mouse.y - mouse.click_y) {
				var snap_info = this.calc_snap(e, new_x, new_y);
				if (snap_info != null) {
					if (snap_info.x != null) {
						new_x = snap_info.x;
					}
					if (snap_info.y != null) {
						new_y = snap_info.y;
					}
				}
			}

			if (this.mousedown_dimensions.x !== new_x || this.mousedown_dimensions.y !== new_y) {
				app.State.do_action(
					new app.Actions.Bundle_action('move_layer', 'Move Layer', [
						new app.Actions.Update_layer_action(config.layer.id, {
							x: new_x,
							y: new_y
						})
					])
				);
			}
		}
		this.moving = false;
		this.moving_locked = false;
		this.resizing = false;
		if (this.is_click) {
			//click on one of selected layers, or between them
			this.is_click = false;
			this.keep_active_layer();
		}
	}

	/**
	 * distance from pressed place, Shift keeps one direction
	 *
	 * @returns {int[]} [x, y]
	 */
	get_drag_distance(e, mouse) {
		var dx = Math.round(mouse.x - mouse.click_x);
		var dy = Math.round(mouse.y - mouse.click_y);
		if (e.shiftKey) {
			return Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
		}
		return [dx, dy];
	}

	render_overlay(ctx){
		var ctx = this.Base_layers.ctx;
		var mouse = this.get_mouse_info(event);

		//maybe related tool have additional overlay render handlers?
		if (config.layer.render_function != null && this.Base_layers.get_selected_layers().length == 1) {
			var render_class = config.layer.render_function[0];
			var render_function = 'select';
			if (
				typeof this.Base_gui.GUI_tools.tools_modules[render_class].object[
					render_function
					] != "undefined"
			) {
				this.Base_gui.GUI_tools.tools_modules[render_class].object[
					render_function
					](this.ctx);
			}
		}

		this.render_hover();
		this.render_marquee();

		if (mouse.is_drag == false)
			return;

		this.render_overlay_parent(ctx);
	}

	/**
	 * returns box with handles: active layer, or box around all selected layers (also around layers of selected group)
	 */
	get_box() {
		if (config.layer == null || !this.is_multi_move()) {
			return config.layer;
		}
		var box = this.group_positions != null && this.move_box != null ? Object.assign({}, this.move_box, {
			x: this.move_box.x + this.group_offset.x,
			y: this.move_box.y + this.group_offset.y,
		}) : this.get_transform_tool().get_layers_box();
		if (box == null) {
			return null;
		}
		return Object.assign({}, box, {
			locked: this.get_moved_layers().some((layer) => this.Base_layers.is_locked(layer)),
		});
	}

	get_transform_tool() {
		return app.GUI.GUI_tools.tools_modules.transform.object;
	}

	/**
	 * grabbed handle of box around several layers: free transform tool continues the drag, and activates this tool
	 * again when changes are applied
	 */
	async start_transform() {
		var drag_type = this.Base_selection.selected_object_drag_type;
		//this tool does not change the box
		this.Base_selection.mouse_lock = null;
		//handle positions of free transform: corners from top left clockwise, then middles of top, right, bottom, left
		var handles = [5, 9, 10, 6, 1, 8, 2, 4];
		var hit = drag_type == 'rotate' ? { type: 'rotate', index: -1 }
			: { type: 'handle', index: handles.indexOf(parseInt(drag_type)) };
		if (hit.type == 'handle' && hit.index == -1) {
			return;
		}
		await app.GUI.GUI_tools.activate_tool('transform');
		if (config.TOOL.name == 'transform') {
			this.get_transform_tool().start_drag(hit, this.name);
		}
	}

	/**
	 * finds layer under mouse once per frame: it gets outline, like in Photoshop
	 */
	update_hover() {
		if (this.hover_pending) {
			return;
		}
		this.hover_pending = true;
		requestAnimationFrame(() => {
			this.hover_pending = false;
			var mouse = config.mouse;
			var layer = null;
			if (config.TOOL.name == this.name && config.layer != null && mouse.valid && !mouse.is_drag
				&& this.Base_selection.mouse_lock == null && this.getParams().auto_select != false) {
				layer = this.find_layer_at(mouse.x, mouse.y);
			}
			if (layer != null && this.get_moved_layers().includes(layer)) {
				//already selected: has box
				layer = null;
			}
			this.set_hover(layer);
		});
	}

	set_hover(layer) {
		if (this.hover_layer !== layer) {
			this.hover_layer = layer;
			config.need_render = true;
		}
	}

	/**
	 * returns top visible layer that has pixel at document position, same as auto select uses
	 *
	 * @param {number} x
	 * @param {number} y
	 * @returns {object|null}
	 */
	find_layer_at(x, y) {
		if (this.hit_canvas == null) {
			this.hit_canvas = document.createElement('canvas');
			this.hit_canvas.width = 1;
			this.hit_canvas.height = 1;
		}
		var ctx = this.hit_canvas.getContext('2d', { willReadFrequently: true });
		for (var layer of this.Base_layers.get_sorted_layers()) {
			if (this.Base_layers.is_group(layer) || !this.Base_layers.is_layer_visible(layer)) {
				continue;
			}
			//only pixel under mouse is drawn
			ctx.setTransform(1, 0, 0, 1, -Math.floor(x), -Math.floor(y));
			ctx.clearRect(Math.floor(x), Math.floor(y), 1, 1);
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = 'source-over';
			this.Base_layers.render_object(ctx, layer);
			if (ctx.getImageData(0, 0, 1, 1).data[3] > 0) {
				return layer;
			}
		}
		return null;
	}

	/**
	 * outline of layer under mouse
	 */
	render_hover() {
		var layer = this.hover_layer;
		if (layer == null || !config.layers.includes(layer) || layer.x == null || !(layer.width > 0 && layer.height > 0)) {
			return;
		}
		this.draw_outline(this.get_quad(app.Selection.get_box_matrix(layer)));
	}

	draw_outline(points) {
		var ctx = this.Base_layers.ctx_overlay;
		ctx.save();
		ctx.beginPath();
		points.forEach(([x, y], index) => index == 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
		ctx.closePath();
		ctx.strokeStyle = OBJECT_COLOR;
		ctx.lineWidth = 1 / config.ZOOM;
		ctx.stroke();
		ctx.restore();
	}

	/**
	 * @param {DOMMatrix} matrix
	 * @param {object} area rectangle that is transformed
	 * @returns {number[][]} corners [x, y]
	 */
	get_quad(matrix, area = { x: 0, y: 0, width: 1, height: 1 }) {
		return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
			var point = matrix.transformPoint(new DOMPoint(area.x + u * area.width, area.y + v * area.height));
			return [point.x, point.y];
		});
	}

	//selection box: drag from empty place (or Ctrl + drag from anywhere) selects all layers it touches

	/**
	 * true if drag from this place draws selection box, false if it moves layers
	 */
	is_marquee_start(e, mouse) {
		if (e.ctrlKey || e.metaKey) {
			return true;
		}
		if (this.getParams().auto_select == false) {
			//active layer is moved from any place
			return false;
		}
		//layers are not visible outside of document
		var is_document = mouse.x >= 0 && mouse.y >= 0 && mouse.x < config.WIDTH && mouse.y < config.HEIGHT;
		var layer = is_document ? this.find_layer_at(mouse.x, mouse.y) : null;
		if (layer != null) {
			return this.Base_layers.is_locked(layer);
		}
		//empty place inside of box of selected layers moves them
		var box = this.get_box();
		return box == null || box.x == null || !(box.width > 0 && box.height > 0)
			|| this.get_moved_layers().some((item) => this.Base_layers.is_locked(item))
			|| !is_surrounding(this.get_quad(app.Selection.get_box_matrix(box)), [[mouse.x, mouse.y]]);
	}

	update_marquee(mouse) {
		var marquee = this.marquee;
		var width = Math.abs(mouse.x - marquee.x);
		var height = Math.abs(mouse.y - marquee.y);
		if (!marquee.active && Math.max(width, height) * config.ZOOM < MARQUEE_MIN_DISTANCE) {
			return;
		}
		marquee.active = true;
		marquee.rect = {
			x: Math.min(mouse.x, marquee.x),
			y: Math.min(mouse.y, marquee.y),
			width: width,
			height: height,
		};
		marquee.layers = this.find_layers_in(marquee.rect);
		config.need_render = true;
	}

	async finish_marquee(e) {
		var marquee = this.marquee;
		this.marquee = null;
		config.need_render = true;

		if (!marquee.active) {
			if (!marquee.ctrl) {
				await this.select_clicked(e);
				if (!marquee.add) {
					this.keep_active_layer();
				}
				return;
			}
			//Ctrl + click: layer under mouse is added to selected layers, or removed from them
			var layer = this.find_layer_at(marquee.x, marquee.y);
			if (layer != null && (this.Base_layers.get_selected_layers().includes(layer)
				|| !this.get_moved_layers().includes(layer))) {
				//not layer of selected group
				await this.Base_gui.GUI_layers.select_more(layer.id, false);
			}
			return;
		}

		var ids = marquee.layers.filter((layer) => config.layers.includes(layer)).map((layer) => layer.id);
		if (ids.length == 0) {
			//there is always active layer, so selection stays
			return;
		}
		if (marquee.add) {
			//layers of selected groups are already selected
			var moved = this.get_moved_layers().map((layer) => layer.id);
			this.Base_layers.set_extra_selection([
				...this.Base_layers.get_selected_layers().map((layer) => layer.id),
				...ids.filter((id) => !moved.includes(id)),
			]);
			return;
		}
		if (config.layer.id != ids[0]) {
			await app.State.do_action(
				new app.Actions.Select_layer_action(ids[0])
			);
		}
		this.Base_layers.set_extra_selection(ids);
	}

	/**
	 * Returns layers that rectangle touches, top first. Layer that is all around the rectangle (background) is skipped,
	 * also hidden and locked layers, groups (their layers are returned), layers without position.
	 *
	 * @param {{x: number, y: number, width: number, height: number}} rect document coordinates
	 * @returns {object[]}
	 */
	find_layers_in(rect) {
		var corners = [[rect.x, rect.y], [rect.x + rect.width, rect.y],
			[rect.x + rect.width, rect.y + rect.height], [rect.x, rect.y + rect.height]];
		return this.Base_layers.get_sorted_layers().filter((layer) => {
			if (this.Base_layers.is_group(layer) || layer.type == null || !this.Base_layers.is_layer_visible(layer)
				|| this.Base_layers.is_locked(layer)) {
				return false;
			}
			var outline = this.get_layer_outline(layer);
			return outline != null && is_overlap(outline, corners) && !is_surrounding(outline, corners);
		});
	}

	/**
	 * returns corners of layer content in document, null if it is empty or has no position
	 *
	 * @returns {number[][]|null}
	 */
	get_layer_outline(layer) {
		var transform = this.get_transform_tool();
		var refs = [layer.link, layer.mask, layer.data, layer.params, transform.get_layer_key(layer)];
		var cache = this.outline_cache.get(layer);
		if (cache != null && cache.refs.every((value, i) => value === refs[i])) {
			return cache.points;
		}

		var points = null;
		var kind = transform.get_vector_kind(layer);
		if ((kind == 'rect' || kind == 'text') && layer.width > 0 && layer.height > 0) {
			//same box as in create_item(), without rasterizing
			points = this.get_quad(app.Selection.get_box_matrix(layer));
		}
		else {
			var item = transform.create_item(layer);
			if (item != null && item.kind == 'image') {
				var area = this.get_image_area(item.image);
				points = this.get_quad(item.matrix, {
					x: area.x * item.width,
					y: area.y * item.height,
					width: area.width * item.width,
					height: area.height * item.height,
				});
			}
			else if (item != null) {
				points = item.box || this.get_quad(item.matrix, { x: 0, y: 0, width: item.width, height: item.height });
			}
		}
		this.outline_cache.set(layer, { refs: refs, points: points });
		return points;
	}

	/**
	 * Returns visible area of image, in units (0-1): layer can be as big as document, with small content. It is found on
	 * smaller copy, so it is not exact.
	 *
	 * @param {HTMLImageElement|HTMLCanvasElement} image
	 * @returns {{x: number, y: number, width: number, height: number}}
	 */
	get_image_area(image) {
		var area = this.image_area_cache.get(image);
		if (area != null) {
			return area;
		}
		var image_width = image.naturalWidth || image.width;
		var image_height = image.naturalHeight || image.height;
		var scale = Math.min(1, CONTENT_SCAN_SIZE / Math.max(image_width, image_height));
		var canvas = document.createElement('canvas');
		var width = canvas.width = Math.max(1, Math.round(image_width * scale));
		var height = canvas.height = Math.max(1, Math.round(image_height * scale));
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(image, 0, 0, width, height);
		var data = ctx.getImageData(0, 0, width, height).data;
		var left = width, top = height, right = -1, bottom = -1;
		for (var y = 0; y < height; y++) {
			for (var x = 0; x < width; x++) {
				if (data[(y * width + x) * 4 + 3] > 0) {
					left = Math.min(left, x);
					right = Math.max(right, x);
					top = Math.min(top, y);
					bottom = y;
				}
			}
		}
		area = right < 0 ? { x: 0, y: 0, width: 1, height: 1 } : {
			x: left / width,
			y: top / height,
			width: (right - left + 1) / width,
			height: (bottom - top + 1) / height,
		};
		this.image_area_cache.set(image, area);
		return area;
	}

	/**
	 * selection box, and outlines of layers that it selects
	 */
	render_marquee() {
		if (this.marquee == null || !this.marquee.active) {
			return;
		}
		for (var layer of this.marquee.layers) {
			var outline = config.layers.includes(layer) ? this.get_layer_outline(layer) : null;
			if (outline != null) {
				this.draw_outline(outline);
			}
		}
		var { x, y, width, height } = this.marquee.rect;
		var pixel = 1 / config.ZOOM;
		var ctx = this.Base_layers.ctx_overlay;
		ctx.save();
		ctx.lineWidth = pixel;
		ctx.strokeStyle = '#ffffff';
		ctx.strokeRect(x, y, width, height);
		ctx.setLineDash([4 * pixel, 4 * pixel]);
		ctx.strokeStyle = '#000000';
		ctx.strokeRect(x, y, width, height);
		ctx.restore();
	}

	/**
	 * calculates current object snap coordinates and returns it. One of coordinates can be null.
	 *
	 * @param event
	 * @param pos_x
	 * @param pos_y
	 * @returns object|null
	 */
	calc_snap(event, pos_x, pos_y) {
		var snap_position = { x: null, y: null };
		var params = this.getParams();

		if (config.SNAP === false || event.shiftKey == true || event.ctrlKey == true || event.metaKey == true) {
			this.snap_line_info = {x: null, y: null};
			return null;
		}

		//settings
		var sensitivity = 0.01;
		var max_distance = (config.WIDTH + config.HEIGHT) / 2 * sensitivity / config.ZOOM;

		//collect snap positions
		var snap_positions = this.get_snap_positions(config.layer.id);

		//find closest snap positions
		var min_group = {
			x: {
				start: null,
				center: null,
				end: null,
			},
			y: {
				start: null,
				center: null,
				end: null,
			},
		};
		var min_group_distance = {
			x: {
				start: null,
				center: null,
				end: null,
			},
			y: {
				start: null,
				center: null,
				end: null,
			},
		};
		//x
		for(var i in snap_positions.x){
			var distance = Math.abs(pos_x - snap_positions.x[i]);
			if(distance < max_distance && (distance < min_group_distance.x.start || min_group_distance.x.start === null)){
				min_group_distance.x.start = distance;
				min_group.x.start = snap_positions.x[i];
			}

			var distance = Math.abs(pos_x + config.layer.width/2 - snap_positions.x[i]);
			if(distance < max_distance && (distance < min_group_distance.x.center || min_group_distance.x.center === null)){
				min_group_distance.x.center = distance;
				min_group.x.center = snap_positions.x[i];
			}

			var distance = Math.abs(pos_x + config.layer.width - snap_positions.x[i]);
			if(distance < max_distance && (distance < min_group_distance.x.end || min_group_distance.x.end === null)){
				min_group_distance.x.end = distance;
				min_group.x.end = snap_positions.x[i];
			}
		}
		//y
		for(var i in snap_positions.y){
			var distance = Math.abs(pos_y - snap_positions.y[i]);
			if(distance < max_distance && (distance < min_group_distance.y.start || min_group_distance.y.start === null)){
				min_group_distance.y.start = distance;
				min_group.y.start = snap_positions.y[i];
			}

			var distance = Math.abs(pos_y + config.layer.height/2 - snap_positions.y[i]);
			if(distance < max_distance && (distance < min_group_distance.y.center || min_group_distance.y.center === null)){
				min_group_distance.y.center = distance;
				min_group.y.center = snap_positions.y[i];
			}

			var distance = Math.abs(pos_y + config.layer.height - snap_positions.y[i]);
			if(distance < max_distance && (distance < min_group_distance.y.end || min_group_distance.y.end === null)){
				min_group_distance.y.end = distance;
				min_group.y.end = snap_positions.y[i];
			}
		}

		//grid, own snap distance, only edges of layer
		for (var axis of ['x', 'y']) {
			var start = axis == 'x' ? pos_x : pos_y;
			var size = axis == 'x' ? config.layer.width : config.layer.height;
			for (var [key, value] of [['start', start], ['end', start + size]]) {
				var grid = this.Base_gui.get_grid_snap(value, axis == 'x');
				if (grid != null && (min_group_distance[axis][key] === null || grid.distance < min_group_distance[axis][key])) {
					min_group_distance[axis][key] = grid.distance;
					min_group[axis][key] = grid.position;
				}
			}
		}

		//find best begin, center, end
		var min_distance = {
			x: null,
			y: null,
		};
		//x
		if(min_group_distance.x.start != null)
			min_distance.x = min_group_distance.x.start;
		if(min_group_distance.x.center != null && (min_group_distance.x.center < min_distance.x || min_distance.x === null))
			min_distance.x = min_group_distance.x.center;
		if(min_group_distance.x.end != null && (min_group_distance.x.end < min_distance.x || min_distance.x === null))
			min_distance.x = min_group_distance.x.end;
		//y
		if(min_group_distance.y.start != null)
			min_distance.y = min_group_distance.y.start;
		if(min_group_distance.y.center != null && (min_group_distance.y.center < min_distance.y || min_distance.y === null))
			min_distance.y = min_group_distance.y.center;
		if(min_group_distance.y.end != null && (min_group_distance.y.end < min_distance.y || min_distance.y === null))
			min_distance.y = min_group_distance.y.end;

		//apply snap
		var success = false;
		//x
		if(min_group.x.center != null && min_group_distance.x.center == min_distance.x) {
			snap_position.x = Math.round(min_group.x.center - config.layer.width / 2);
			success = true;
			this.snap_line_info.x = {
				start_x: min_group.x.center,
				start_y: 0,
				end_x: min_group.x.center,
				end_y: config.HEIGHT
			};
		}
		else if(min_group.x.start != null && min_group_distance.x.start == min_distance.x) {
			snap_position.x = Math.round(min_group.x.start);
			success = true;
			this.snap_line_info.x = {
				start_x: min_group.x.start,
				start_y: 0,
				end_x: min_group.x.start,
				end_y: config.HEIGHT,
			};
		}
		else if(min_group.x.end != null && min_group_distance.x.end == min_distance.x) {
			snap_position.x = Math.round(min_group.x.end - config.layer.width);
			success = true;
			this.snap_line_info.x = {
				start_x: min_group.x.end,
				start_y: 0,
				end_x: min_group.x.end,
				end_y: config.HEIGHT
			};
		}
		else{
			this.snap_line_info.x = null;
		}
		//y
		if(min_group.y.center != null && min_group_distance.y.center == min_distance.y) {
			snap_position.y = Math.round(min_group.y.center - config.layer.height / 2);
			success = true;
			this.snap_line_info.y = {
				start_x: 0,
				start_y: min_group.y.center,
				end_x: config.WIDTH,
				end_y: min_group.y.center,
			};
		}
		else if(min_group.y.start != null && min_group_distance.y.start == min_distance.y) {
			snap_position.y = Math.round(min_group.y.start);
			success = true;
			this.snap_line_info.y = {
				start_x: 0,
				start_y: min_group.y.start,
				end_x: config.WIDTH,
				end_y: min_group.y.start,
			};
		}
		else if(min_group.y.end != null && min_group_distance.y.end == min_distance.y) {
			snap_position.y = Math.round(min_group.y.end - config.layer.height);
			success = true;
			this.snap_line_info.y = {
				start_x: 0,
				start_y: min_group.y.end,
				end_x: config.WIDTH,
				end_y: min_group.y.end,
			};
		}
		else{
			this.snap_line_info.y = null;
		}

		if(success) {
			return snap_position;
		}

		return null;
	}

	move(direction_x, direction_y, event) {
		if (config.layer.x === null && this.Base_layers.is_adjustment(config.layer)) {
			//adjustment layer without mask has no position
			return;
		}
		if (!this.keyboard_move_start_position && !this.group_positions
			&& this.Base_layers.warn_if_locked(this.get_moved_layers())) {
			return;
		}
		if (!this.keyboard_move_start_position && !this.is_multi_move()) {
			this.keyboard_move_start_position = {
				x: config.layer.x,
				y: config.layer.y
			}
		}
		var power = 10;
		if (event.ctrlKey == true || event.metaKey)
			power = 50;
		if (event.shiftKey == true)
			power = 1;

		if (this.is_multi_move()) {
			if (!this.group_positions) {
				this.start_group_move();
			}
			this.move_group(this.group_offset.x + direction_x * power, this.group_offset.y + direction_y * power);
			return;
		}

		config.layer.x += direction_x * power;
		config.layer.y += direction_y * power;
		config.need_render = true;
	}

	/**
	 * returns layers that move tool moves: selected layers with layers inside of selected groups
	 */
	get_moved_layers() {
		return this.Base_layers.get_selected_layers()
			.flatMap((layer) => [layer, ...this.Base_layers.get_group_layers(layer)]);
	}

	/**
	 * true if more than one layer is moved: group, or several selected layers
	 */
	is_multi_move() {
		return this.Base_layers.is_group(config.layer) || this.Base_layers.get_selected_layers().length > 1;
	}

	/**
	 * Starts moving of active group or selected layers: all layers inside of them are moved (also masks of groups),
	 * until finish_group_move() saves the result.
	 */
	start_group_move() {
		this.group_offset = { x: 0, y: 0 };
		//box moves with layers, without new rasterizing
		this.move_box = this.get_transform_tool().get_layers_box();
		var layers = [];
		for (var selected of this.Base_layers.get_selected_layers()) {
			for (var layer of [selected, ...this.Base_layers.get_group_layers(selected)]) {
				if (!layers.includes(layer)) {
					layers.push(layer);
				}
			}
		}
		this.group_positions = [];
		for (var layer of layers) {
			if (this.Base_layers.is_group(layer)) {
				if (layer.mask != null) {
					//mask of group has own position
					this.group_positions.push({ layer: layer, group_mask: true, x: layer.mask_x || 0, y: layer.mask_y || 0 });
				}
			}
			else if (layer.x != null && layer.y != null) {
				this.group_positions.push({ layer: layer, x: layer.x, y: layer.y });
			}
		}
	}

	/**
	 * @param {int} x distance from start position
	 * @param {int} y
	 */
	move_group(x, y) {
		this.group_offset = { x: x, y: y };
		for (var item of this.group_positions) {
			item.layer[item.group_mask ? 'mask_x' : 'x'] = item.x + x;
			item.layer[item.group_mask ? 'mask_y' : 'y'] = item.y + y;
		}
		config.need_render = true;
	}

	finish_group_move() {
		var offset = this.group_offset;
		this.move_group(0, 0);
		var actions = this.group_positions.map((item) => new app.Actions.Update_layer_action(item.layer.id,
			item.group_mask ? {
				mask_x: item.x + offset.x,
				mask_y: item.y + offset.y,
			} : {
				x: item.x + offset.x,
				y: item.y + offset.y,
			}));
		this.group_positions = null;
		if (actions.length > 0 && (offset.x != 0 || offset.y != 0)) {
			app.State.do_action(
				new app.Actions.Bundle_action('move_layer', 'Move Layer', actions)
			);
		}
	}

	/**
	 * unselects other selected layers. There is always active layer, so it stays.
	 */
	keep_active_layer() {
		if (this.Base_layers.get_selected_layers().length > 1) {
			this.Base_layers.set_extra_selection([]);
		}
	}

	/**
	 * Mouse is pressed: selects layer under mouse. If it is one of several selected layers, all of them stay selected,
	 * because they can be dragged. Click without drag then calls keep_active_layer().
	 */
	async select_clicked(e) {
		var selected_before = this.Base_layers.get_selected_layers();
		await this.auto_select_object(e);
		if (selected_before.length > 1 && selected_before.includes(config.layer)
			&& this.Base_layers.get_selected_layers().length == 1) {
			this.Base_layers.set_extra_selection(selected_before.map((layer) => layer.id));
		}
	}

	async auto_select_object(e) {
		var params = this.getParams();
		if (params.auto_select == false)
			return;

		var layers_sorted = this.Base_layers.get_sorted_layers();

		//render main canvas
		for (var i = 0; i < layers_sorted.length; i++) {
			var value = layers_sorted[i];
			if (this.Base_layers.is_group(value) || !this.Base_layers.is_layer_visible(value)) {
				continue;
			}
			var canvas = this.Base_layers.convert_layer_to_canvas(value.id, null, false);

			if (this.check_hit_region(e, canvas.getContext("2d"), value) == true) {
				if (this.Base_layers.get_group_layers(config.layer).includes(value)) {
					//layer of active group: move whole group
					break;
				}
				await app.State.do_action(
					new app.Actions.Select_layer_action(value.id)
				);
				break;
			}
		}
	}

	check_hit_region(e, ctx, layer) {
		var mouse = this.get_mouse_info(e);

		if(layer.type == 'image' && Math.abs(layer.width * layer.height / 1000000) > 5){
			//too big to check using getImageData - use simple way
			if (mouse.x > layer.x && mouse.x < layer.x + layer.width &&
				mouse.y > layer.y && mouse.y < layer.y + layer.height) {
				//hit
				return true;
			}

			return false;
		}

		var data = ctx.getImageData(mouse.x, mouse.y, 1, 1).data;
		var blank = [0, 0, 0, 0];
		if (config.TRANSPARENCY == false) {
			blank = [0, 0, 0, 0];
		}

		if (data[0] != blank[0] || data[1] != blank[1] || data[2] != blank[2]
			|| data[3] != blank[3]) {
			//hit
			return true;
		}

		return false;
	}

}

export default Select_tool_class;
