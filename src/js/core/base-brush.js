/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './base-tools.js';
import { Pressure, Stabilizer } from './../libs/brush-engine.js';
import Brush_presets_class from './brush-presets.js';

/**
 * Base class for all tools that paint with a brush. Reads Pointer Events (mouse, pen, touch) with all positions between
 * frames, pen pressure and smoothing, and calls these methods of the tool:
 * - stroke_start(e, point, input) - return false to ignore this stroke
 * - stroke_move(e, points, input) - new points of stroke
 * - stroke_end(e, input) - always called once after stroke_start()
 *
 * Point is {x, y, size} in document coordinates, with "alpha" (0-1) if pressure changes flow. Used attributes of the
 * tool, all except size are optional: size, pressure, pressure_flow, smoothing, preset. "input" is data of one pointer,
 * the tool can keep own data in it.
 *
 * Shift + click: straight line from the end of previous stroke of the tool.
 */
class Base_brush_class extends Base_tools_class {

	constructor() {
		super();
		this.inputs = new Map(); //pointer id => input, strokes that are painted now
		this.multi_touch = false; //true: each finger can paint own stroke, see Base_touch_class.is_multi_touch_tool()
		this.last_point = null; //end of previous stroke, start of line with Shift + click
		this.Brush_presets = new Brush_presets_class();
	}

	load() {
		document.addEventListener('pointerdown', (event) => this.pointerdown(event));
		document.addEventListener('pointermove', (event) => this.pointermove(event));
		document.addEventListener('pointerup', (event) => this.pointerup(event));
		document.addEventListener('pointercancel', (event) => this.pointerup(event));
	}

	pointerdown(e) {
		if (config.TOOL.name != this.name || this.inputs.has(e.pointerId)) {
			return;
		}
		if (!this.multi_touch && (this.inputs.size > 0 || !e.isPrimary)) {
			return;
		}
		if (e.isPrimary ? config.mouse.click_valid == false : !this.is_canvas(e.target)) {
			return;
		}

		if (e.pointerType == 'touch' && [...this.inputs.values()].some((input) => input.type == 'pen')) {
			//hand on screen while painting with pen
			return;
		}

		var params = this.getParams();
		var input = {
			type: e.pointerType,
			params: params,
			pressure: new Pressure(),
			stabilizer: new Stabilizer((params.smoothing || 0) / 100 * 50 / config.ZOOM),
			last: null,
		};
		var [point] = this.add_position(e, e, input, true);
		var line_start = e.shiftKey && e.isPrimary && this.inputs.size == 0 ? this.last_point : null;
		if (this.stroke_start(e, line_start || point, input) === false) {
			return;
		}
		this.inputs.set(e.pointerId, input);
		if (line_start != null) {
			this.stroke_move(e, [point], input);
		}
	}

	pointermove(e) {
		if (config.TOOL.name == this.name && e.pointerType != 'touch') {
			this.show_brush_cursor(config.mouse);
		}

		var input = this.inputs.get(e.pointerId);
		if (input == undefined) {
			return;
		}
		if (e.pointerType != 'touch' && (e.buttons & 1) == 0) {
			//button was released where browser does not send events
			this.pointerup(e);
			return;
		}

		//positions since last event, browser sends events only once per frame
		var events = typeof e.getCoalescedEvents == 'function' ? e.getCoalescedEvents() : [];
		if (events.length == 0) {
			events = [e];
		}
		var points = [];
		for (var item of events) {
			points.push(...this.add_position(item, e, input, false));
		}
		if (points.length > 0) {
			this.stroke_move(e, points, input);
		}
	}

	pointerup(e) {
		var input = this.inputs.get(e.pointerId);
		if (input == undefined) {
			return;
		}
		this.inputs.delete(e.pointerId);

		//position of canceled event is not valid
		var points = e.type == 'pointercancel' ? [] : this.add_position(e, e, input, true);
		points.push(...input.stabilizer.finish());
		if (points.length > 0) {
			this.stroke_move(e, points, input);
		}
		this.last_point = input.stabilizer.brush || input.last;
		this.stroke_end(e, input);
	}

	/**
	 * adds position of pointer to the stroke
	 *
	 * @param {PointerEvent} item event with position
	 * @param {PointerEvent} e main event, coalesced events do not have position in page in all browsers
	 * @param {object} input
	 * @param {boolean} is_edge first or last position is never skipped
	 * @returns {object[]} new points of stroke, after smoothing
	 */
	add_position(item, e, input, is_edge) {
		var point = this.get_mouse_coordinates_from_event({
			pageX: item.clientX + e.pageX - e.clientX,
			pageY: item.clientY + e.pageY - e.clientY,
		});
		var last = input.last;
		if (last != null) {
			var distance = Math.hypot(point.x - last.x, point.y - last.y) * config.ZOOM;
			if (distance == 0 || (!is_edge && distance < 1)) {
				return [];
			}
		}
		//pressure is 0 when pen is lifted
		if (e.type == 'pointerdown' || e.type == 'pointermove') {
			input.pressure.add(e.pointerType, item.pressure);
		}
		point.size = this.get_brush_size(input);
		if (input.params.pressure_flow === true) {
			point.alpha = input.pressure.get_alpha();
		}
		input.last = point;
		return input.stabilizer.add(point);
	}

	/**
	 * returns size of brush now
	 */
	get_brush_size(input) {
		return input.params.size * (input.params.pressure === true ? input.pressure.get() : 1);
	}

	/**
	 * max size of brush in the stroke
	 */
	get_max_size(params) {
		return params.size * (params.pressure === true ? 2 : 1);
	}

	/**
	 * returns attributes that are saved in layer of the tool, others are used only while painting
	 */
	get_layer_params(params) {
		params = this.clone(params);
		delete params.preset;
		delete params.smoothing;
		return params;
	}

	get_params_hash() {
		return JSON.stringify([this.get_layer_params(this.getParams()), config.COLOR, config.ALPHA]);
	}

	/**
	 * true if next stroke can be added to active layer: it is layer of this tool with same settings
	 */
	can_continue_layer(params, params_hash) {
		var layer = config.layer;
		return layer.type == this.name && !app.Layers.is_locked(layer) && params_hash == this.params_hash && layer.color == config.COLOR
			&& JSON.stringify(layer.params) == JSON.stringify(params);
	}

	is_canvas(element) {
		return element.id == 'canvas_minipaint' || element.id == 'main_wrapper';
	}

	show_brush_cursor(mouse) {
		this.show_mouse_cursor(mouse.x, mouse.y, this.getParams().size, 'circle');
	}

	/**
	 * draws cross at position from which pixels are copied
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {number} x
	 * @param {number} y
	 */
	draw_source_mark(ctx, x, y) {
		var size = 8 / config.ZOOM;
		ctx.save();
		for (var [color, width] of [['#ffffff', 3], ['#000000', 1]]) {
			ctx.strokeStyle = color;
			ctx.lineWidth = width / config.ZOOM;
			ctx.beginPath();
			ctx.moveTo(x - size, y);
			ctx.lineTo(x + size, y);
			ctx.moveTo(x, y - size);
			ctx.lineTo(x, y + size);
			ctx.stroke();
		}
		ctx.restore();
	}

	stroke_start(e, point, input) {}

	stroke_move(e, points, input) {}

	stroke_end(e, input) {}

	/**
	 * attribute of the tool was changed, tools with presets must have on_update: 'on_params_update'
	 */
	on_params_update(change) {
		this.Brush_presets.on_params_update(change);
	}

}

export default Base_brush_class;
