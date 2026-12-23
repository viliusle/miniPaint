/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';

var instance = null;
var settings_all = [];

const handle_size = 12;

//screen pixels, distance from center of handle where finger can grab it
const TOUCH_DISTANCE = 22;

/** color of frames and outlines of objects (layers), see draw_selection() */
export const OBJECT_COLOR = '#1e88e5';

//full frame of layer that became active, while frame is faint: ms shown fully, ms of fading to faint frame
const FLASH_HOLD = 400;
const FLASH_FADE = 500;

const DRAG_TYPE_TOP = 1;
const DRAG_TYPE_BOTTOM = 2;
const DRAG_TYPE_LEFT = 4;
const DRAG_TYPE_RIGHT = 8;

//of handles, each is turned by 45 degrees
const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];

//degrees, with Shift
const ROTATE_STEP = 15;

/**
 * Selection class - draws rectangular selection on canvas, can be resized.
 */
class Base_selection_class {

	/**
	 * settings:
	 * - enable_background
	 * - enable_borders
	 * - enable_controls
	 * - enable_rotation
	 * - enable_move
	 * - keep_ratio
	 * - faint: thin half transparent frame without handles, e.g. while painting
	 * - outline_layers: outlines of selected layers (also of layers in selected groups) that are not the box itself
	 * 
	 * @param {ctx} ctx
	 * @param {object} settings
	 * @param {string|null} key
	 */
	constructor(ctx, settings, key = null, ctx_overlay = null) {
		if (key != null) {
			settings_all[key] = settings;
		}

		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.ctx = ctx;
		this.ctx_overlay = ctx_overlay;
		this.mouse_lock = null;
		this.selected_obj_positions = {};
		this.selected_obj_rotate_position = {};
		this.selected_object_drag_type = null;
		this.click_details = {};
		this.is_touch = false;
		// True if dragging from inside canvas area
		this.is_drag = false;
		this.current_angle = null;
		this.last_active_id = undefined; //id of active layer in last render, see update_flash()
		this.flash = null; //{layer, start}

		this.events();
	}

	events() {
		document.addEventListener('mousedown', (e) => {
			this.is_drag = false;
			if(this.is_touch == true)
				return;
			if (!e.target.closest('#main_wrapper'))
				return;
			this.is_drag = true;
			this.selected_object_actions(e);
		});
		document.addEventListener('mousemove', (e) => {
			if(this.is_touch == true)
				return;
			this.selected_object_actions(e);
		});
		document.addEventListener('mouseup', (e) => {
			if(this.is_touch == true)
				return;
			this.selected_object_actions(e);
		});

		// touch
		document.addEventListener('touchstart', (event) => {
			this.is_drag = false;
			this.is_touch = true;
			if (!event.target.closest('#main_wrapper'))
				return;
			this.is_drag = true;
			this.selected_object_actions(event);
		});
		document.addEventListener('touchmove', (event) => {
			this.selected_object_actions(event);
		}, {passive: false});
		document.addEventListener('touchend', (event) => {
			this.selected_object_actions(event);
		});
	}

	/**
	 * Stops the browser from starting a native drag & drop or text selection when a handle is grabbed.
	 * Otherwise Chrome can start a native drag (shown with a "+" cursor, because the window accepts
	 * file drops) and then stops sending mousemove events, so the resize freezes.
	 */
	prevent_native_drag(e) {
		if (e.type == 'mousedown' && e.cancelable) {
			e.preventDefault();
		}
	}

	set_selection(x, y, width, height) {
		var settings = this.find_settings();

		if (x != null)
			settings.data.x = x;
		if (y != null)
			settings.data.y = y;
		if (width != null)
			settings.data.width = width;
		if (height != null)
			settings.data.height = height;
		config.need_render = true;
	}

	reset_selection() {
		var settings = this.find_settings();

		settings.data = {
			x: null,
			y: null,
			width: null,
			height: null,
		};
		config.need_render = true;
	}

	get_selection() {
		var settings = this.find_settings();

		return settings.data;
	}

	find_settings() {
		var current_key = config.TOOL.name;
		var settings = null;

		for (var i in settings_all) {
			if (i == current_key)
				settings = settings_all[i];
		}

		//default
		if (settings === null) {
			settings = settings_all['main'];
		}

		//find data
		settings.data = (settings.data_function).call();

		if (settings.data != null && (settings.data.locked === true
			|| config.layers.includes(settings.data) && app.Layers.is_locked(settings.data))) {
			//locked layer: frame without handles
			settings = Object.assign({}, settings, { enable_controls: false, enable_rotation: false, enable_move: false });
		}
		if (config.layers.includes(settings.data) && this.is_line(settings.data)) {
			//its ends are dragged instead, see Line_class
			settings = Object.assign({}, settings, { enable_borders: false, enable_controls: false, enable_rotation: false, enable_move: false });
		}

		return settings;
	}

	is_line(layer) {
		return layer.render_function != null && ['line', 'arrow'].includes(layer.render_function[0]);
	}

	/**
	 * state of layer when its handle is grabbed, see get_resize_action()
	 */
	get_geometry(layer) {
		var { x, y, width, height, rotate } = layer;
		return { x, y, width, height, rotate };
	}

	/**
	 * Handle was released: layer gets its old geometry back, and returned action changes it.
	 *
	 * @param {object} layer
	 * @param {object} start get_geometry() when handle was grabbed
	 * @returns {Bundle_action|null} null if nothing was changed
	 */
	get_resize_action(layer, start) {
		var changes = {};
		for (var key in start) {
			if (layer[key] !== start[key]) {
				changes[key] = layer[key];
				layer[key] = start[key];
			}
		}
		if (Object.keys(changes).length == 0) {
			return null;
		}
		return new app.Actions.Bundle_action('resize_layer', 'Resize Layer', [
			new app.Actions.Update_layer_action(layer.id, changes)
		]);
	}

	calcRotateDistanceFromX(layerW) {
		const block_size = handle_size / config.ZOOM;
	
		return Math.max(
		  Math.min(layerW * 0.9, Math.abs(layerW - 2 * block_size)),
		  layerW / 2 - block_size / 2
		);
	}
	/**
	 * marks object as selected, and draws corners. Solid lines: dashed lines are used by pixel selection and by box
	 * that selects layers.
	 *
	 * @param {CanvasRenderingContext2D} [ctx] canvas that is not limited to document area
	 */
	draw_selection(ctx) {
		ctx = ctx || this.ctx_overlay || this.ctx;

		this.update_flash();
		var settings = this.find_settings();
		var data = settings.data;

		if (settings.data === null || settings.data.status == 'draft'
			|| (settings.data.hide_selection_if_active === true && settings.data.type == config.TOOL.name)) {
			return;
		}
		var is_layer = config.layers.includes(data);
		if (is_layer && !app.Layers.is_layer_visible(data)) {
			return;
		}

		var flash_alpha = settings.faint === true ? this.get_flash_alpha(data) : null;
		if (flash_alpha !== null) {
			//full frame, also for layer of document size
			settings = Object.assign({}, settings, { faint: false, frame_alpha: flash_alpha });
		}

		if (settings.outline_layers === true) {
			this.draw_layer_outlines(ctx, data, settings.faint === true);
		}

		var x = settings.data.x;
		var y = settings.data.y;
		var w = settings.data.width;
		var h = settings.data.height;

		if (x == null || y == null || w == null || h == null) {
			//not supported 
			return;
		}

		var block_size_default = handle_size / config.ZOOM;

		if (config.ZOOM != 1) {
			x = Math.round(x);
			y = Math.round(y);
			w = Math.round(w);
			h = Math.round(h);
		}
		var block_size = block_size_default;
		var corner_offset = (block_size / 2.4);
		var middle_offset = (block_size / 1.9);

		ctx.save();
		ctx.globalAlpha = 1;
		let isRotated = false;
		if (data.rotate != null && data.rotate != 0) {
			//rotate
			isRotated = true;
			ctx.translate(data.x + data.width / 2, data.y + data.height / 2);
			ctx.rotate(data.rotate * Math.PI / 180);
			x = Math.round(-data.width / 2);
			y = Math.round(-data.height / 2);
		}

		//fill
		if (settings.enable_background == true) {
			ctx.fillStyle = "rgba(0, 255, 0, 0.3)";
			ctx.fillRect(x, y, w, h);
		}

		const wholeLineWidth = 2 / config.ZOOM;
		const halfLineWidth = wholeLineWidth / 2;

		//borders, just outside of box
		var is_document = x == 0 && y == 0 && w == config.WIDTH && h == config.HEIGHT;
		if (settings.enable_borders == true && !(settings.faint === true && is_document)) {
			const pixel = 1 / config.ZOOM;
			const rect = [x - pixel / 2, y - pixel / 2, w + pixel, h + pixel];
			if (settings.faint === true) {
				ctx.globalAlpha = 0.5;
			}
			else {
				ctx.globalAlpha = settings.frame_alpha != null ? settings.frame_alpha : 1;
				//halo, visible on any image
				ctx.lineWidth = 3 * pixel;
				ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
				ctx.strokeRect(...rect);
			}
			ctx.lineWidth = pixel;
			ctx.strokeStyle = OBJECT_COLOR;
			ctx.strokeRect(...rect);
			ctx.globalAlpha = 1;
		}

		//show crop lines
		if(settings.crop_lines === true){

			for(var part = 1; part < 3; part++) {
				ctx.lineWidth = wholeLineWidth;
				ctx.strokeStyle = 'rgb(255, 255, 255)';
				ctx.beginPath();
				ctx.moveTo(x + w / 3 * part - halfLineWidth, y);
				ctx.lineTo(x + w / 3 * part - halfLineWidth, y + h);
				ctx.stroke();

				ctx.lineWidth = halfLineWidth;
				ctx.strokeStyle = 'rgb(0, 0, 0)';
				ctx.beginPath();
				ctx.moveTo(x + w / 3 * part - halfLineWidth, y);
				ctx.lineTo(x + w / 3 * part - halfLineWidth, y + h);
				ctx.stroke();
			}

			for(var part = 1; part < 3; part++) {
				ctx.lineWidth = wholeLineWidth;
				ctx.strokeStyle = 'rgb(255, 255, 255)';
				ctx.beginPath();
				ctx.moveTo(x, y + h / 3 * part - halfLineWidth);
				ctx.lineTo(x + w, y + h / 3 * part - halfLineWidth);
				ctx.stroke();

				ctx.lineWidth = halfLineWidth;
				ctx.strokeStyle = 'rgb(0, 0, 0)';
				ctx.beginPath();
				ctx.moveTo(x, y + h / 3 * part - halfLineWidth);
				ctx.lineTo(x + w, y + h / 3 * part - halfLineWidth);
				ctx.stroke();
			}
		}

		const hitsLeftEdge = isRotated ? false : x < handle_size;
		const hitsTopEdge = isRotated ? false : y < handle_size;
		const hitsRightEdge = isRotated ? false : x + w > config.WIDTH - handle_size;
		const hitsBottomEdge = isRotated ? false : y + h > config.HEIGHT - handle_size;

		//draw corners
		var corner = (x, y, dx, dy, drag_type, cursor) => {
			if (isRotated) {
				const turn = Math.round(data.rotate / 45) % CURSORS.length;
				cursor = CURSORS[(CURSORS.indexOf(cursor) + turn + CURSORS.length) % CURSORS.length];
			}
			ctx.strokeStyle = "#000000";
			ctx.fillStyle = "#ffffff";
			ctx.lineWidth = wholeLineWidth;

			//create path
			const circle = new Path2D();
			circle.arc(x + dx * block_size, y + dy * block_size, block_size / 2, 0, 2 * Math.PI);

			//draw
			ctx.fill(circle);
			ctx.stroke(circle);

			//register position
			this.selected_obj_positions[drag_type] = {
				cursor: cursor,
				path: circle,
				x: x + dx * block_size,
				y: y + dy * block_size,
			};
		};

		//draw rotation
		var draw_rotation = () => {
			var settings = this.find_settings();

			if (settings.data === null
				|| settings.data.status == 'draft'
				|| settings.data.rotate === null
				|| (settings.data.hide_selection_if_active === true && settings.data.type == config.TOOL.name)) {
				return;
			}
			
			var r_x = x + this.calcRotateDistanceFromX(w) + corner_offset + wholeLineWidth;
			var r_y = y - corner_offset - wholeLineWidth;
			var r_dx =  hitsRightEdge ? -0.5 : 0;
			var r_dy = hitsTopEdge ? 0.5 : 0;

			ctx.strokeStyle = "#000000";
			ctx.fillStyle = "#d0d62a";
			ctx.lineWidth = wholeLineWidth;

			//create path
			const circle = new Path2D();
			circle.arc(r_x + r_dx * block_size, r_y + r_dy * block_size, block_size / 2, 0, 2 * Math.PI);

			//draw
			ctx.fill(circle);
			ctx.stroke(circle);

			//register position
			this.selected_obj_rotate_position = {
				cursor: "pointer",
				path: circle,
				x: r_x + r_dx * block_size,
				y: r_y + r_dy * block_size,
			};

		};
		if (settings.enable_rotation == true) {
			draw_rotation();
		}

		if (settings.enable_controls == true) {
			corner(x - corner_offset - wholeLineWidth, y - corner_offset - wholeLineWidth, hitsLeftEdge ? 0.5 : 0, hitsTopEdge ? 0.5 : 0, DRAG_TYPE_LEFT | DRAG_TYPE_TOP, 'nwse-resize');
			corner(x + w + corner_offset + wholeLineWidth, y - corner_offset - wholeLineWidth, hitsRightEdge ? -0.5 : 0, hitsTopEdge ? 0.5 : 0, DRAG_TYPE_RIGHT | DRAG_TYPE_TOP, 'nesw-resize');
			corner(x - corner_offset - wholeLineWidth, y + h + corner_offset + wholeLineWidth, hitsLeftEdge ? 0.5 : 0, hitsBottomEdge ? -0.5 : 0, DRAG_TYPE_LEFT | DRAG_TYPE_BOTTOM, 'nesw-resize');
			corner(x + w + corner_offset + wholeLineWidth, y + h + corner_offset + wholeLineWidth, hitsRightEdge ? -0.5 : 0, hitsBottomEdge ? -0.5 : 0, DRAG_TYPE_RIGHT | DRAG_TYPE_BOTTOM, 'nwse-resize');
		}

		if (settings.enable_controls == true) {
			//draw centers
			if (Math.abs(w) > block_size * 5) {
				corner(x + w / 2, y - middle_offset - wholeLineWidth, 0, hitsTopEdge ? 0.5 : 0, DRAG_TYPE_TOP, 'ns-resize');
				corner(x + w / 2, y + h + middle_offset + wholeLineWidth, 0, hitsBottomEdge ? -0.5 : 0, DRAG_TYPE_BOTTOM, 'ns-resize');
			}
			if (Math.abs(h) > block_size * 5) {
				corner(x - middle_offset - wholeLineWidth, y + h / 2, hitsLeftEdge ? 0.5 : 0, 0, DRAG_TYPE_LEFT, 'ew-resize');
				corner(x + w + middle_offset + wholeLineWidth, y + h / 2, hitsRightEdge ? -0.5 : 0, 0, DRAG_TYPE_RIGHT, 'ew-resize');
			}
		}

		//restore
		ctx.restore();
	}

	/**
	 * Another layer became active (e.g. selected in layers panel): it gets full frame for a moment, because faint frame
	 * is easy to miss, and layer of document size has none.
	 */
	update_flash() {
		var layer = config.layer;
		var id = layer != null ? layer.id : null;
		if (id === this.last_active_id) {
			return;
		}
		var is_first = this.last_active_id === undefined || this.last_active_id === null;
		this.last_active_id = id;
		this.flash = is_first || layer == null ? null : { layer: layer, start: performance.now() };
	}

	/**
	 * @param {object} layer
	 * @returns {number|null} opacity of full frame of layer that became active, null if it is not highlighted
	 */
	get_flash_alpha(layer) {
		var flash = this.flash;
		if (flash == null || flash.layer !== layer || config.mouse.is_drag) {
			this.flash = null;
			return null;
		}
		var time = performance.now() - flash.start;
		if (time >= FLASH_HOLD + FLASH_FADE) {
			this.flash = null;
			return null;
		}
		//next frame of fading
		requestAnimationFrame(() => {
			config.need_render = true;
		});
		return 1 - 0.5 * Math.max(0, (time - FLASH_HOLD) / FLASH_FADE);
	}

	/**
	 * thin outlines of selected layers, except box itself: several selected layers, layers of group
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {object} box
	 * @param {boolean} faint
	 */
	draw_layer_outlines(ctx, box, faint) {
		var Layers = app.Layers;
		var layers = Layers.get_selected_layers()
			.flatMap((layer) => [layer, ...Layers.get_group_layers(layer)])
			.filter((layer) => layer !== box && !Layers.is_group(layer) && Layers.is_layer_visible(layer));
		var select = app.GUI.GUI_tools.tools_modules.select;
		if (layers.length == 0 || select == null) {
			return;
		}
		ctx.save();
		ctx.globalAlpha = faint ? 0.5 : 0.8;
		ctx.strokeStyle = OBJECT_COLOR;
		ctx.lineWidth = 1 / config.ZOOM;
		ctx.beginPath();
		for (var layer of new Set(layers)) {
			var points = select.object.get_layer_outline(layer);
			if (points == null) {
				continue;
			}
			points.forEach(([x, y], index) => index == 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
			ctx.closePath();
		}
		ctx.stroke();
		ctx.restore();
	}

	selected_object_actions(e) {
		var settings = this.find_settings();
		var data = settings.data;

		if(data == null){
			return;
		}

		//handles are checked in rotated coordinates
		this.ctx.save();
		if (data.rotate != null && data.rotate != 0) {
			this.ctx.translate(data.x + data.width / 2, data.y + data.height / 2);
			this.ctx.rotate(data.rotate * Math.PI / 180);
		}
		this.use_handles(e, settings);
		this.ctx.restore();
	}

	use_handles(e, settings) {
		var x = settings.data.x;
		var y = settings.data.y;
		var w = settings.data.width;
		var h = settings.data.height;

		//simplify checks
		var event_type = e.type;
		if(event_type == 'touchstart') event_type = 'mousedown';
		if(event_type == 'touchmove') event_type = 'mousemove';
		if(event_type == 'touchend') event_type = 'mouseup';

		if (!this.is_drag && ['mousedown', 'mouseup'].includes(event_type))
			return;

		const mainWrapper = document.getElementById('main_wrapper');
		const defaultCursor = app.GUI.GUI_tools.get_default_cursor();
		if (mainWrapper.style.cursor != defaultCursor) {
			mainWrapper.style.cursor = defaultCursor;
		}
		if (event_type == 'mousedown' && config.mouse.valid == false || settings.enable_controls == false) {
			return;
		}
		if (app.GUI.GUI_object.is_over_point || app.GUI.GUI_object.is_point_drag) {
			//point of shape is above handles
			mainWrapper.style.cursor = 'pointer';
			return;
		}

		var mouse = config.mouse;
		const drag_type = this.selected_object_drag_type;

		if(event_type == 'mousedown' && settings.data !== null){
			this.click_details = {
				x: settings.data.x,
				y: settings.data.y,
				width: settings.data.width,
				height: settings.data.height,
				rotate: settings.data.rotate,
			};
			this.current_angle = null;
		}
		if (event_type == 'mousemove' && this.mouse_lock == 'selected_object_actions' && this.is_drag) {

			const allowNegativeDimensions = settings.data.render_function
				&& ['line', 'arrow', 'gradient'].includes(settings.data.render_function[0]);

			mainWrapper.style.cursor = "pointer";
			
			const is_drag_type_left = Math.floor(drag_type / DRAG_TYPE_LEFT) % 2 === 1;
			const is_drag_type_right = Math.floor(drag_type / DRAG_TYPE_RIGHT) % 2 === 1;
			const is_drag_type_top = Math.floor(drag_type / DRAG_TYPE_TOP) % 2 === 1;
			const is_drag_type_bottom = Math.floor(drag_type / DRAG_TYPE_BOTTOM) % 2 === 1;

			if(is_drag_type_left && is_drag_type_top) mainWrapper.style.cursor = "nwse-resize";
			else if(is_drag_type_top && is_drag_type_right) mainWrapper.style.cursor = "nesw-resize";
			else if(is_drag_type_right && is_drag_type_bottom) mainWrapper.style.cursor = "nwse-resize";
			else if(is_drag_type_bottom && is_drag_type_left) mainWrapper.style.cursor = "nesw-resize";
			else if(is_drag_type_top) mainWrapper.style.cursor = "ns-resize";
			else if(is_drag_type_right) mainWrapper.style.cursor = "ew-resize";
			else if(is_drag_type_bottom) mainWrapper.style.cursor = "ns-resize";
			else if(is_drag_type_left) mainWrapper.style.cursor = "ew-resize";

			if(drag_type == 'rotate'){
				//rotate
				var dx = x + this.calcRotateDistanceFromX(w) - (x + w / 2);
				var dy = h / 2;
				var original_angle = Math.atan2(dy, dx) / Math.PI * 180; //compensate rotation icon angle

				var dx = mouse.x - (x + w / 2);
				var dy = mouse.y - (y + h / 2);
				var angle = Math.atan2(dy, dx) / Math.PI * 180 + original_angle;

				angle = e.shiftKey ? Math.round(angle / ROTATE_STEP) * ROTATE_STEP : Math.round(angle * 10) / 10;
				if (angle > 180) {
					angle -= 360;
				}
				this.current_angle = angle;

				config.need_render = true;
			}
			else if (e.buttons == 1 || typeof e.buttons == "undefined") {
				// Do transformations
				var dx = mouse.x - mouse.click_x;
				var dy = mouse.y - mouse.click_y;
				const angle = (this.click_details.rotate || 0) * Math.PI / 180;
				if (angle != 0) {
					//along sides of rotated layer
					[dx, dy] = [dx * Math.cos(angle) + dy * Math.sin(angle), dy * Math.cos(angle) - dx * Math.sin(angle)];
				}
				//Alt: from center, both sides are moved
				const is_center = e.altKey === true;
				dx = Math.round(dx) * (is_center ? 2 : 1);
				dy = Math.round(dy) * (is_center ? 2 : 1);
				var width = this.click_details.width + dx;
				var height = this.click_details.height + dy;
				if (is_drag_type_top)
					height = this.click_details.height - dy;
				if (is_drag_type_left)
					width = this.click_details.width - dx;

				// Keep ratio - (if drag_type power of 2, only dragging on single axis)
				// Shift changes the default
				if (drag_type && (drag_type & (drag_type - 1)) !== 0 && (settings.keep_ratio == true) != (e.shiftKey === true)) {
					var ratio = this.click_details.width / this.click_details.height;
					var width_new = Math.round(height * ratio);
					var height_new = Math.round(width / ratio);

					if (Math.abs(width * 100 / width_new) > Math.abs(height * 100 / height_new)) {
						height = height_new;
					}
					else {
						width = width_new;
					}
				}

				// Set values
				settings.data.x = this.click_details.x;
				settings.data.y = this.click_details.y;
				if (is_drag_type_top)
					settings.data.y = this.click_details.y - (height - this.click_details.height);
				if (is_drag_type_left)
					settings.data.x = this.click_details.x - (width - this.click_details.width);
				if (is_drag_type_left || is_drag_type_right)
					settings.data.width = width;
				if (is_drag_type_top || is_drag_type_bottom)
					settings.data.height = height;

				// Don't allow negative width/height on most layers
				if (!allowNegativeDimensions) {
					if (settings.data.width <= 0) {
						settings.data.width = Math.abs(settings.data.width);
						if (is_drag_type_left) {
							settings.data.x -= settings.data.width;
						} else {
							settings.data.x = this.click_details.x - settings.data.width;
						}
					}
					if (settings.data.height <= 0) {
						settings.data.height = Math.abs(settings.data.height);
						if (is_drag_type_top) {
							settings.data.y -= settings.data.height;
						} else {
							settings.data.y = this.click_details.y - settings.data.height;
						}
					}
				}
				if (is_center || angle != 0) {
					this.move_resized(settings.data, is_center, angle);
				}
				config.need_render = true;
			}
			return;
		}
		if (event_type == 'mouseup' && this.mouse_lock == 'selected_object_actions') {
			//reset
			this.mouse_lock = null;
		}

		if (!this.mouse_lock) {
			//set mouse move cursor
			if (settings.enable_move && this.is_inside(settings.data, mouse)) {
				mainWrapper.style.cursor = "move";
			}

			if (event_type == 'mousedown' && mouse.is_touch) {
				const touched = this.find_touched_handle(settings.data, mouse);
				if (touched != null) {
					this.mouse_lock = 'selected_object_actions';
					this.selected_object_drag_type = touched;
				}
				return;
			}

			for (let current_drag_type in this.selected_obj_positions) {
				const position = this.selected_obj_positions[current_drag_type];
				if (position.path && this.ctx.isPointInPath(position.path, mouse.x, mouse.y)) {
					// match
					if (event_type == 'mousedown') {
						if (e.buttons == 1 || typeof e.buttons == "undefined") {
							this.mouse_lock = 'selected_object_actions';
							this.selected_object_drag_type = current_drag_type;
							this.prevent_native_drag(e);
						}
					}
					if (event_type == 'mousemove') {
						mainWrapper.style.cursor = position.cursor;
					}
				}
			}

			//rotate?
			const position = this.selected_obj_rotate_position;
			if (position.path && this.ctx.isPointInPath(position.path, mouse.x, mouse.y)) {
				//match
				if (event_type == 'mousedown') {
					if (e.buttons == 1 || typeof e.buttons == "undefined") {
						this.mouse_lock = 'selected_object_actions';
						this.selected_object_drag_type = "rotate";
						this.prevent_native_drag(e);
					}
				}
				if (event_type == 'mousemove') {
					mainWrapper.style.cursor = position.cursor;
				}
			}
		}
	}

	/**
	 * Finger is not as exact as mouse: nearest handle around it.
	 *
	 * @param {object} data geometry of selected object
	 * @param {object} mouse
	 * @returns {string|null} key of selected_obj_positions or rotate
	 */
	find_touched_handle(data, mouse) {
		var x = mouse.x;
		var y = mouse.y;
		var left = data.x;
		var top = data.y;
		if (data.rotate != null && data.rotate != 0) {
			//handles are saved in coordinates of rotated object, center is 0, 0
			var angle = -data.rotate * Math.PI / 180;
			var dx = x - data.x - data.width / 2;
			var dy = y - data.y - data.height / 2;
			x = dx * Math.cos(angle) - dy * Math.sin(angle);
			y = dx * Math.sin(angle) + dy * Math.cos(angle);
			left = -data.width / 2;
			top = -data.height / 2;
		}
		var max_distance = TOUCH_DISTANCE / config.ZOOM;
		var in_x = (x - left) / data.width;
		var in_y = (y - top) / data.height;
		if (in_x > 0 && in_x < 1 && in_y > 0 && in_y < 1) {
			//small object still must have place for moving
			max_distance = Math.min(max_distance, Math.max(handle_size / config.ZOOM,
				Math.min(Math.abs(data.width), Math.abs(data.height)) / 4));
		}
		var result = null;
		for (var [key, position] of [...Object.entries(this.selected_obj_positions), ['rotate', this.selected_obj_rotate_position]]) {
			if (position == null || !position.path) {
				continue;
			}
			var distance = Math.hypot(position.x - x, position.y - y);
			if (distance <= max_distance) {
				max_distance = distance;
				result = key;
			}
		}
		return result;
	}

	/**
	 * Position of layer after its size was changed by dragging: center stays in place, or side opposite to the handle of
	 * rotated layer (layer is rotated around its center, so it moves together with the center).
	 */
	move_resized(data, is_center, angle) {
		var start = this.click_details;
		var start_x = start.x + start.width / 2;
		var start_y = start.y + start.height / 2;
		//move of center, along sides of layer
		var dx = is_center ? 0 : data.x + data.width / 2 - start_x;
		var dy = is_center ? 0 : data.y + data.height / 2 - start_y;
		data.x = Math.round(start_x + dx * Math.cos(angle) - dy * Math.sin(angle) - data.width / 2);
		data.y = Math.round(start_y + dx * Math.sin(angle) + dy * Math.cos(angle) - data.height / 2);
	}

	/**
	 * true if document point is inside of box, also rotated
	 */
	is_inside(data, point) {
		var angle = (data.rotate || 0) * Math.PI / 180;
		var dx = point.x - data.x - data.width / 2;
		var dy = point.y - data.y - data.height / 2;
		return Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) < Math.abs(data.width / 2)
			&& Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) < Math.abs(data.height / 2);
	}

}

export default Base_selection_class;
