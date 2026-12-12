/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from './../config.js';
import Base_layers_class from './base-layers.js';
import Base_gui_class from './base-gui.js';
import app from "../app";
import Helper_class from "../libs/helpers";
import { mask_to_gray } from "../libs/layer-mask.js";

/**
 * Base tools class, can be used for extending on tools like brush, provides various helping methods.
 */
class Base_tools_class {

	constructor(save_mouse) {
		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.Helper = new Helper_class();
		this.is_drag = false;
		this.mouse_last_click_pos = [false, false];
		this.mouse_click_pos = [false, false];
		this.mouse_move_last = [false, false];
		this.mouse_valid = false;
		this.mouse_click_valid = false;
		this.speed_average = 0;
		this.save_mouse = save_mouse;
		this.shape_mouse_click = {x: null, y: null};

		this.prepare();

		if (this.save_mouse == true) {
			this.events();
		}
	}

	dragStart(event) {
		var _this = this;

		var mouse = _this.get_mouse_info(event, true);
		_this.mouse_click_pos[0] = mouse.x;
		_this.mouse_click_pos[1] = mouse.y;

		//update
		_this.set_mouse_info(event);

		_this.is_drag = true;
		_this.speed_average = 0;

		var mouse = _this.get_mouse_info(event, true);
		_this.mouse_last_click_pos[0] = mouse.x;
		_this.mouse_last_click_pos[1] = mouse.y;
	}

	dragMove(event) {
		var _this = this;
		_this.set_mouse_info(event);

		_this.speed_average = _this.calc_average_mouse_speed(event);
	}

	dragEnd(event) {
		var _this = this;
		_this.is_drag = false;
		_this.set_mouse_info(event);
	}

	events() {
		var _this = this;
		
		//Pointer Events: mouse, pen and touch. They come before mouse and touch events, so position is always saved before
		//tools use it. Other fingers are ignored.
		document.addEventListener('pointerdown', function (event) {
			if (event.isPrimary)
				_this.dragStart(event);
		});
		document.addEventListener('pointermove', function (event) {
			if (event.isPrimary)
				_this.dragMove(event);
		});
		document.addEventListener('pointerup', function (event) {
			if (event.isPrimary)
				_this.dragEnd(event);
		});
		document.addEventListener('pointercancel', function (event) {
			if (event.isPrimary)
				_this.dragEnd(event);
		});

		//no page scroll while painting with finger, for browsers without touch-action
		document.addEventListener('touchmove', function (event) {
			if (event.target.id === "canvas_minipaint" && !$('.scroll').has($(event.target)).length)
				event.preventDefault();
		}, {passive: false});

		//on resize
		window.addEventListener('resize', function (event) {
			_this.prepare();
		});
	}

	/**
	 * do preparation
	 */
	prepare() {
		this.is_drag = config.mouse.is_drag;
	}

	set_mouse_info(event) {
		if (this.save_mouse !== true) {
			//not main
			return false;
		}

		var eventType = event.type;

		if (event.target.id != 'canvas_minipaint' && event.target.id != 'main_wrapper') {
			//outside canvas
			this.mouse_valid = false;
		}
		else {
			this.mouse_valid = true;
		}

		if (eventType === 'pointerdown') {
			if ((event.target.id != 'canvas_minipaint' && event.target.id != 'main_wrapper') || event.button !== 0) {
				this.mouse_click_valid = false;
			}
			else {
				this.mouse_click_valid = true;
			}
			this.mouse_valid = true;
		}

		if (event.pointerType == 'mouse') {
			//whole pixels, same as in mouse events
			event = { pageX: Math.floor(event.pageX), pageY: Math.floor(event.pageY) };
		}

		var mouse_coords = this.get_mouse_coordinates_from_event(event);
		var mouse_x = mouse_coords.x;
		var mouse_y = mouse_coords.y;

		var start_pos = this.Base_layers.get_world_coords(0, 0);
		var x_rel = mouse_x - start_pos.x;
		var y_rel = mouse_y - start_pos.y;

		//save
		config.mouse = {
			x: mouse_x,
			y: mouse_y,
			x_rel: x_rel,
			y_rel: y_rel,
			last_click_x: this.mouse_last_click_pos[0], //last click
			last_click_y: this.mouse_last_click_pos[1], //last click
			click_x: this.mouse_click_pos[0],
			click_y: this.mouse_click_pos[1],
			last_x: this.mouse_move_last[0],
			last_y: this.mouse_move_last[1],
			valid: this.mouse_valid,
			click_valid: this.mouse_click_valid,
			is_drag: this.is_drag,
			speed_average: this.speed_average,
		};

		if (eventType === 'pointermove') {
			//save last pos
			this.mouse_move_last[0] = mouse_x;
			this.mouse_move_last[1] = mouse_y;
		}
	}

	get_mouse_coordinates_from_event(event){
		var mouse_x = event.pageX - this.Base_gui.canvas_offset.x;
		var mouse_y = event.pageY - this.Base_gui.canvas_offset.y;

		//adapt coords to ZOOM
		var global_pos = this.Base_layers.get_world_coords(mouse_x, mouse_y);
		mouse_x = global_pos.x;
		mouse_y = global_pos.y;

		return {
			x: mouse_x,
			y: mouse_y,
		};
	}

	get_mouse_info(event) {
		if(typeof event != "undefined"){
			//update position from this event (only main instance does it): touch has no move event before click
			this.set_mouse_info(event);
		}
		return config.mouse;
	}

	calc_average_mouse_speed(event) {
		if (this.is_drag == false)
			return null;

		//calc average speed
		var avg_speed_max = 30;
		var avg_speed_changing_power = 2;
		var mouse = this.get_mouse_info(event, true);

		var dx = Math.abs(mouse.x - mouse.last_x);
		var dy = Math.abs(mouse.y - mouse.last_y);
		var delta = Math.sqrt(dx * dx + dy * dy);
		var mouse_average_speed = this.speed_average;
		if (delta > avg_speed_max / 2) {
			mouse_average_speed += avg_speed_changing_power;
		}
		else {
			mouse_average_speed -= avg_speed_changing_power;
		}
		mouse_average_speed = Math.max(0, mouse_average_speed); //min
		mouse_average_speed = Math.min(avg_speed_max, mouse_average_speed); //max

		return mouse_average_speed;
	}

	get_params_hash() {
		var data = [
			this.getParams(),
			config.COLOR,
			config.ALPHA,
		];
		return JSON.stringify(data);
	}

	clone(object) {
		return JSON.parse(JSON.stringify(object));
	}

	/**
	 * customized mouse cursor
	 *
	 * @param {int} x
	 * @param {int} y
	 * @param {int} size
	 * @param {string} type circle, rect
	 */
	show_mouse_cursor(x, y, size, type) {

		//fix coordinates, because of scroll
		var start_pos = this.Base_layers.get_world_coords(0, 0);
		x = x - start_pos.x;
		y = y - start_pos.y;

		var element = document.getElementById('mouse');
		size = size * config.ZOOM;
		x = x * config.ZOOM;
		y = y * config.ZOOM;

		if (size < 5) {
			//too small
			element.className = '';
			return;
		}

		element.style.width = size + 'px';
		element.style.height = size + 'px';

		element.style.left = x - Math.ceil(size / 2) + 'px';
		element.style.top = y - Math.ceil(size / 2) + 'px';

		//add style
		element.className = '';
		element.classList.add(type);
	}

	getParams() {
		const params = {};
		// Number inputs return the .value if defined as objects.
		for (let attributeName in config.TOOL.attributes) {
			const attribute = config.TOOL.attributes[attributeName];
			if (!isNaN(attribute.value) && attribute.value != null) {
				if (typeof attribute.value === 'string') {
					params[attributeName] = attribute;
				} else {
					params[attributeName] = attribute.value;
				}
			} else {
				params[attributeName] = attribute;
			}
		}
		return params;
	}

	adaptSize(value, type = "width") {
		var response;
		if (config.layer.width_original == null) {
			return value;
		}

		if (type === "width") {
			response = value / (config.layer.width / config.layer.width_original);
		}
		else {
			response = value / (config.layer.height / config.layer.height_original);
		}

		return response;
	}

	draw_shape(ctx, x, y, width, height, coords, is_demo) {
		if(is_demo !== false) {
			ctx.fillStyle = '#aaa';
			ctx.strokeStyle = '#555';
			ctx.lineWidth = 2;
		}
		ctx.lineJoin = "round";

		ctx.beginPath();
		for(var i in coords){
			if(coords[i] === null){
				ctx.closePath();
				ctx.fill();
				ctx.stroke();
				ctx.beginPath();
				continue;
			}

			//coords in 100x100 box
			var pos_x = x + coords[i][0] * width / 100;
			var pos_y = y + coords[i][1] * height / 100;

			if(i == '0')
				ctx.moveTo(pos_x, pos_y);
			else
				ctx.lineTo(pos_x, pos_y);
		}
		ctx.closePath();

		ctx.fill();
		ctx.stroke();
	}

	default_events(){
		var _this = this;

		//mouse events
		document.addEventListener('mousedown', function (event) {
			_this.default_dragStart(event);
		});
		document.addEventListener('mousemove', function (event) {
			_this.default_dragMove(event);
		});
		document.addEventListener('mouseup', function (event) {
			_this.default_dragEnd(event);
		});

		// collect touch events
		document.addEventListener('touchstart', function (event) {
			_this.default_dragStart(event);
		});
		document.addEventListener('touchmove', function (event) {
			_this.default_dragMove(event);
		});
		document.addEventListener('touchend', function (event) {
			_this.default_dragEnd(event);
		});
	}

	default_dragStart(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousedown(event);
	}

	default_dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);
	}

	default_dragEnd(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mouseup(event);
	}

	shape_mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false)
			return;

		var mouse_x = mouse.x;
		var mouse_y = mouse.y;

		//apply snap
		var snap_info = this.calc_snap_position(e, mouse_x, mouse_y);
		if(snap_info != null){
			if(snap_info.x != null) {
				mouse_x = snap_info.x;
			}
			if(snap_info.y != null) {
				mouse_y = snap_info.y;
			}
		}

		this.shape_mouse_click.x = mouse_x;
		this.shape_mouse_click.y = mouse_y;

		//register new object - current layer is not ours or params changed
		this.layer = {
			type: this.name,
			params: this.clone(this.getParams()),
			status: 'draft',
			render_function: [this.name, 'render'],
			x: Math.round(mouse_x),
			y: Math.round(mouse_y),
			color: null,
			is_vector: true
		};
		app.State.do_action(
			new app.Actions.Bundle_action('new_'+this.name+'_layer', 'New '+this.Helper.ucfirst(this.name)+' Layer', [
				new app.Actions.Insert_layer_action(this.layer)
			])
		);
	}

	shape_mousemove(e) {
		var mouse = this.get_mouse_info(e);
		var params = this.getParams();

		if (mouse.is_drag == false)
			return;
		if (mouse.click_valid == false) {
			return;
		}

		var mouse_x = Math.round(mouse.x);
		var mouse_y = Math.round(mouse.y);
		var click_x = Math.round(this.shape_mouse_click.x);
		var click_y = Math.round(this.shape_mouse_click.y);

		//apply snap
		var snap_info = this.calc_snap_position(e, mouse_x, mouse_y, config.layer.id);
		if(snap_info != null){
			if(snap_info.x != null) {
				mouse_x = snap_info.x;
			}
			if(snap_info.y != null) {
				mouse_y = snap_info.y;
			}
		}

		var x = Math.min(mouse_x, click_x);
		var y = Math.min(mouse_y, click_y);
		var width = Math.abs(mouse_x - click_x);
		var height = Math.abs(mouse_y - click_y);

		if (e.ctrlKey == true || e.metaKey) {
			if (width  < height * this.best_ratio) {
				width = height * this.best_ratio;
			}
			else {
				height = width / this.best_ratio;
			}
			if (mouse_x < click_x) {
				x = click_x - width;
			}
			if (mouse_y < click_y) {
				y = click_y - height;
			}
		}

		//more data
		config.layer.x = x;
		config.layer.y = y;
		config.layer.width = width;
		config.layer.height = height;

		this.Base_layers.render();
	}

	shape_mouseup(e) {
		var mouse = this.get_mouse_info(e);
		var params = this.getParams();

		if (mouse.click_valid == false) {
			config.layer.status = null;
			return;
		}

		var mouse_x = Math.round(mouse.x);
		var mouse_y = Math.round(mouse.y);
		var click_x = Math.round(this.shape_mouse_click.x);
		var click_y = Math.round(this.shape_mouse_click.y);

		//apply snap
		var snap_info = this.calc_snap_position(e, mouse_x, mouse_y, config.layer.id);
		if(snap_info != null){
			if(snap_info.x != null) {
				mouse_x = snap_info.x;
			}
			if(snap_info.y != null) {
				mouse_y = snap_info.y;
			}
		}
		this.snap_line_info = {x: null, y: null};

		var x = Math.min(mouse_x, click_x);
		var y = Math.min(mouse_y, click_y);
		var width = Math.abs(mouse_x - click_x);
		var height = Math.abs(mouse_y - click_y);

		if (e.ctrlKey == true || e.metaKey) {
			if (width  < height * this.best_ratio) {
				width = height * this.best_ratio;
			}
			else {
				height = width / this.best_ratio;
			}
			if (mouse_x < click_x) {
				x = click_x - width;
			}
			if (mouse_y < click_y) {
				y = click_y - height;
			}
		}

		if (width == 0 && height == 0) {
			//same coordinates - cancel
			app.State.scrap_last_action();
			return;
		}

		//more data
		app.State.do_action(
			new app.Actions.Update_layer_action(config.layer.id, {
				x,
				y,
				width,
				height,
				status: null
			}),
			{ merge_with_history: 'new_'+this.name+'_layer' }
		);
	}

	render_overlay_parent(ctx){
		//x
		if(this.snap_line_info.x !== null) {
			this.Helper.draw_special_line(
				ctx,
				this.snap_line_info.x.start_x,
				this.snap_line_info.x.start_y,
				this.snap_line_info.x.end_x,
				this.snap_line_info.x.end_y
			);
		}

		//y
		if(this.snap_line_info.y !== null) {
			this.Helper.draw_special_line(
				ctx,
				this.snap_line_info.y.start_x,
				this.snap_line_info.y.start_y,
				this.snap_line_info.y.end_x,
				this.snap_line_info.y.end_y
			);
		}
	}

	get_snap_positions(exclude_id) {
		var snap_positions = {
			x: [
				0,
				config.WIDTH/2,
				config.WIDTH,
			],
			y: [
				0,
				config.HEIGHT/2,
				config.HEIGHT,
			],
		};
		if(config.guides_enabled == true){
			//use guides
			for(var i in config.guides){
				var guide = config.guides[i];
				if(guide.y === null)
					snap_positions.x.push(guide.x);
				else
					snap_positions.y.push(guide.y);
			}
		}
		for(var i in config.layers){
			if(exclude_id != null && exclude_id == config.layers[i].id){
				continue;
			}
			if(config.layers[i].visible == false
				|| config.layers[i].x === null || config.layers[i].y === null
				|| config.layers[i].width === null || config.layers[i].height === null){
				continue;
			}

			//x
			var x = config.layers[i].x;
			if(x > 0 && x < config.WIDTH)
				snap_positions.x.push(x);

			var x = config.layers[i].x + config.layers[i].width/2;
			if(x > 0 && x < config.WIDTH)
				snap_positions.x.push(x);

			var x = config.layers[i].x + config.layers[i].width;
			if(x > 0 && x < config.WIDTH)
				snap_positions.x.push(x);

			//y
			var y = config.layers[i].y;
			if(y > 0 && y < config.HEIGHT)
				snap_positions.y.push(y);

			var y = config.layers[i].y + config.layers[i].height/2;
			if(y > 0 && y < config.HEIGHT)
				snap_positions.y.push(y);

			var y = config.layers[i].y + config.layers[i].height;
			if(y > 0 && y < config.HEIGHT)
				snap_positions.y.push(y);
		}

		return snap_positions;
	}

	/**
	 * calculates snap coordinates by current mouse position.
	 *
	 * @param event
	 * @param pos_x
	 * @param pos_y
	 * @param exclude_id
	 * @returns object|null
	 */
	calc_snap_position(event, pos_x, pos_y, exclude_id) {
		var snap_position = { x: null, y: null };
		var params = this.getParams();

		if(config.SNAP === false || event.shiftKey == true || (event.ctrlKey == true || event.metaKey == true)){
			this.snap_line_info = {x: null, y: null};
			return null;
		}

		//settings
		var sensitivity = 0.01;
		var max_distance = (config.WIDTH + config.HEIGHT) / 2 * sensitivity / config.ZOOM;

		//collect snap positions
		if(typeof exclude_id != "undefined")
			var snap_positions = this.get_snap_positions(exclude_id);
		else
			var snap_positions = this.get_snap_positions();

		//find closest snap positions
		var min_value = {
			x: null,
			y: null,
		};
		var min_distance = {
			x: null,
			y: null,
		};
		//x
		for(var i in snap_positions.x){
			var distance = Math.abs(pos_x - snap_positions.x[i]);
			if(distance < max_distance && (distance < min_distance.x || min_distance.x === null)){
				min_distance.x = distance;
				min_value.x = snap_positions.x[i];
			}
		}
		//y
		for(var i in snap_positions.y){
			var distance = Math.abs(pos_y - snap_positions.y[i]);
			if(distance < max_distance && (distance < min_distance.y || min_distance.y === null)){
				min_distance.y = distance;
				min_value.y = snap_positions.y[i];
			}
		}

		//apply snap
		var success = false;

		//x
		if(min_value.x != null) {
			snap_position.x = Math.round(min_value.x);
			success = true;
			this.snap_line_info.x = {
				start_x: min_value.x,
				start_y: 0,
				end_x: min_value.x,
				end_y: config.HEIGHT
			};
		}
		else{
			this.snap_line_info.x = null;
		}
		//y
		if(min_value.y != null) {
			snap_position.y = Math.round(min_value.y);
			success = true;
			this.snap_line_info.y = {
				start_x: 0,
				start_y: min_value.y,
				end_x: config.WIDTH,
				end_y: min_value.y,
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

	//painting with pixel selection or on layer mask

	/**
	 * true if painting tool that creates its own layer (brush, pencil) must start new draft layer for each stroke:
	 * pixels are selected, or layer mask is edited
	 *
	 * @returns {boolean}
	 */
	needs_new_draft() {
		return app.Selection.has_selection() || app.Layers.is_mask_edit(config.layer);
	}

	/**
	 * Called by painting tool that creates its own layer (brush, pencil, gradient) right after draft layer is added.
	 * If mask of previous layer is edited, draft is painted on mask (see start_draft_on_mask()), if pixels are
	 * selected, draft is clipped to selection (see start_draft_in_selection()).
	 *
	 * @param {object} layer the new draft layer
	 * @param {object|null} previous_layer layer that was active before draft layer was added
	 */
	start_draft(layer, previous_layer) {
		if (app.Selection.has_selection()) {
			this.start_draft_in_selection(layer, previous_layer);
		}
		if (previous_layer && app.Layers.is_mask_edit(previous_layer)) {
			this.start_draft_on_mask(layer, previous_layer);
		}
	}

	/**
	 * Called at mouse up by tools that use start_draft(): draft layer becomes mask values or pixels.
	 *
	 * @param {object} layer draft layer
	 * @param {string[]} merge_ids history action ids of drawing, merged into same history step
	 * @returns {Promise|null} null if draft stays as layer
	 */
	apply_draft(layer, merge_ids) {
		var result = this.apply_draft_to_mask(layer, merge_ids);
		if (result != null) {
			return result;
		}
		return this.apply_draft_through_selection(layer, merge_ids);
	}

	/**
	 * Draft layer of painting tool paints on mask of target layer: it is not rendered itself, target layer is
	 * rendered with mask changed by draft (Base_layers.render_mask_preview()). Gray value of draft colors is mask
	 * value: black hides, white shows.
	 *
	 * @param {object} layer draft layer
	 * @param {object} target image layer whose mask is edited
	 */
	start_draft_on_mask(layer, target) {
		layer._mask_target_id = target.id;
		target._mask_draft = layer;
		config.need_render = true;
	}

	/**
	 * Paints draft layer into mask of target layer, deletes draft, in same history step as drawing.
	 *
	 * @param {object} layer draft layer, see start_draft_on_mask()
	 * @param {string[]} merge_ids
	 * @returns {Promise|null} null if draft is not painted on mask
	 */
	apply_draft_to_mask(layer, merge_ids) {
		if (!layer || layer._mask_target_id == null) {
			return null;
		}
		var target = config.layers.find((item) => item.id == layer._mask_target_id);
		if (target && target._mask_draft === layer) {
			delete target._mask_draft;
		}
		if (app.Layers.get_layer(layer.id) == null || target == null || target.mask == null) {
			delete layer._mask_target_id;
			return null;
		}

		//gray view of mask, draft painted over it in layer pixel space
		var canvas = document.createElement('canvas');
		canvas.width = target.mask.width;
		canvas.height = target.mask.height;
		//CPU backed: action reads it to find changed area
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(mask_to_gray(target.mask), 0, 0);
		ctx.setTransform(app.Selection.get_layer_matrix(target).invertSelf());
		ctx.globalAlpha = layer.opacity == null ? 1 : layer.opacity / 100;
		ctx.globalCompositeOperation = layer.composition || 'source-over';
		app.Layers.rendering_mask_draft = layer;
		try {
			app.Layers.render_object(ctx, layer); //clipped to selection by draft itself
		}
		finally {
			app.Layers.rendering_mask_draft = null;
		}

		return app.State.do_action(
			new app.Actions.Bundle_action('paint_mask', 'Paint Layer Mask', [
				new app.Actions.Update_layer_image_action(canvas, target.id, null, { selection: false, target: 'gray' }),
				new app.Actions.Select_layer_action(target.id),
				new app.Actions.Delete_layer_action(layer.id),
			]),
			{ merge_with_history: merge_ids }
		);
	}

	/**
	 * Called when painting tool that creates its own layer (brush, pencil, gradient) starts with pixels selected:
	 * new layer is shown clipped to selection while drawn, then apply_draft_through_selection() turns it to pixels.
	 *
	 * @param {object} layer the new draft layer
	 * @param {object|null} previous_layer layer that was active before draft layer was added
	 */
	start_draft_in_selection(layer, previous_layer) {
		layer._clip_selection = true;
		this.selection_target_id = previous_layer && previous_layer.type == 'image' ? previous_layer.id : null;
	}

	/**
	 * Replaces draft layer with its pixels inside selection, like painting on raster layer: drawn into layer that
	 * was active before (if it is image layer), otherwise into new image layer. One history step together with
	 * drawing: merged with history actions merge_ids.
	 *
	 * @param {object} layer draft layer, see start_draft_in_selection()
	 * @param {string[]} merge_ids
	 * @returns {Promise|null} null if draft layer is not clipped or nothing is selected
	 */
	apply_draft_through_selection(layer, merge_ids) {
		if (!layer || layer._clip_selection !== true || app.Layers.get_layer(layer.id) == null) {
			return null;
		}
		var bounds = app.Selection.get_bounds();
		if (bounds == null) {
			delete layer._clip_selection;
			return null;
		}

		//draft pixels inside selection, document coordinates
		var canvas = document.createElement('canvas');
		canvas.width = bounds.width;
		canvas.height = bounds.height;
		var ctx = canvas.getContext('2d');
		ctx.translate(-bounds.x, -bounds.y);
		layer._clip_selection = false;
		app.Layers.render_object(ctx, layer);
		layer._clip_selection = true;
		app.Selection.clip_canvas(canvas, { x: bounds.x, y: bounds.y });

		var opacity = layer.opacity == null ? 100 : layer.opacity;
		var composition = layer.composition || 'source-over';
		var actions = [];
		var target = this.selection_target_id != null ? app.Layers.get_layer(this.selection_target_id) : null;
		if (target && target.type == 'image' && target.link && target.link.complete !== false) {
			var result = document.createElement('canvas');
			result.width = target.width_original || target.width;
			result.height = target.height_original || target.height;
			var result_ctx = result.getContext('2d');
			result_ctx.drawImage(target.link, 0, 0);
			result_ctx.setTransform(app.Selection.get_layer_matrix(target).invertSelf());
			result_ctx.globalAlpha = opacity / 100;
			result_ctx.globalCompositeOperation = composition;
			result_ctx.drawImage(canvas, bounds.x, bounds.y);
			actions.push(
				//pixels are already clipped: alpha multiplied by selection, painted over
				new app.Actions.Update_layer_image_action(result, target.id, null, { selection: false }),
				new app.Actions.Select_layer_action(target.id),
				new app.Actions.Delete_layer_action(layer.id),
			);
		}
		else {
			actions.push(
				new app.Actions.Insert_layer_action({
					type: 'image',
					name: layer.name,
					data: canvas,
					x: bounds.x,
					y: bounds.y,
					width: bounds.width,
					height: bounds.height,
					opacity: opacity,
					composition: composition,
				}, false),
				new app.Actions.Delete_layer_action(layer.id),
			);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('paint_selection', 'Paint in Selection', actions),
			{ merge_with_history: merge_ids }
		);
	}

}
export default Base_tools_class;
