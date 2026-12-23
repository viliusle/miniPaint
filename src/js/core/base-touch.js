/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';

//Start of touch is kept from tools until it is known that it is not a gesture, ms: second finger always comes a bit later.
//Longer if finger does not move, then nobody is waiting for the stroke.
const HOLD_TIME = 100;
const HOLD_TIME_STILL = 300;

//screen pixels, finger is never completely still
const STILL_DISTANCE = 5;

//limits of pinch
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 64;

const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
const MOUSE_EVENTS = ['mousedown', 'mousemove', 'mouseup'];

/**
 * Touches on canvas, before tools get them:
 * - two fingers zoom and move the canvas, tools do not get these events at all,
 * - tap outside of open menu, popup or side panel (small screens) only closes it.
 *
 * Events are blocked on window in capture phase and later sent again, so this class must be created before others add
 * their listeners. Modes:
 * - free: everything goes to tools,
 * - hold: one finger, its events are collected,
 * - tool: collected events were sent, tool gets events of first finger, others are ignored,
 * - gesture: two fingers, blocked,
 * - blocked: nobody gets events until all fingers are lifted.
 */
class Base_touch_class {

	constructor() {
		this.mode = 'free';
		this.pointers = new Map(); //pointer id => {x, y}, fingers on canvas
		this.pens = new Set(); //pointer ids
		this.held = []; //events
		this.start = null; //{id, x, y, time, moved} first finger
		this.touch_id = null; //identifier of first finger in touch events
		this.gesture = null; //{distance, zoom, world} at start of pinch
		this.timer = null;
		this.is_sending = false;
		this.is_mouse_blocked = false;

		this.set_events();
	}

	set_events() {
		var options = { capture: true, passive: false };
		var add = (types, method) => {
			for (var type of types) {
				window.addEventListener(type, (event) => {
					if (!this.is_sending && method.call(this, event) === false) {
						event.stopImmediatePropagation();
					}
				}, options);
			}
		};
		add(POINTER_EVENTS, this.on_pointer);
		add(TOUCH_EVENTS, this.on_touch);
		add(MOUSE_EVENTS, this.on_mouse);
		add(['contextmenu'], this.on_context_menu);
	}

	is_canvas(event) {
		return event.target instanceof Element && event.target.closest('#main_wrapper') != null;
	}

	//handlers return false if nobody else should get the event

	on_pointer(event) {
		if (event.pointerType != 'touch') {
			return this.on_other_pointer(event);
		}
		if (event.type == 'pointerdown') {
			return this.is_canvas(event) ? this.on_finger_down(event) : true;
		}

		var pointer = this.pointers.get(event.pointerId);
		if (pointer == undefined) {
			return true;
		}
		var is_first = event.pointerId == this.start.id;
		if (event.type == 'pointermove') {
			pointer.x = event.clientX;
			pointer.y = event.clientY;
			if (this.mode == 'hold') {
				this.check_hold();
				if (this.mode == 'hold') {
					this.held.push(event);
					return false;
				}
				//earlier events were just sent, this one continues to tools itself: it can not be sent again now
			}
			else if (this.mode == 'gesture') {
				this.update_gesture();
			}
		}
		else {
			this.pointers.delete(event.pointerId);
			if (this.mode == 'hold') {
				if (event.type == 'pointercancel') {
					this.block();
				}
				else {
					//short tap or stroke
					this.release();
				}
			}
			else if (this.mode == 'gesture') {
				//other finger can come back
				this.start_gesture();
			}
		}
		return this.mode == 'free' || (this.mode == 'tool' && is_first);
	}

	on_finger_down(event) {
		var is_first = this.pointers.size == 0;
		this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

		if (is_first) {
			this.touch_id = null;
			this.start = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), moved: false };
			if (this.close_opened(false)) {
				this.block();
				return false;
			}
			if (this.pens.size > 0 || this.is_multi_touch_tool()) {
				this.mode = 'free';
				return true;
			}
			this.mode = 'hold';
			this.held = [event];
			this.timer = setTimeout(() => this.check_hold(), HOLD_TIME);
			return false;
		}
		if (this.mode == 'hold') {
			this.block();
			this.mode = 'gesture';
		}
		if (this.mode == 'gesture') {
			this.start_gesture();
		}
		return this.mode == 'free';
	}

	/**
	 * mouse and pen
	 */
	on_other_pointer(event) {
		if (event.type == 'pointerdown') {
			this.is_mouse_blocked = false;
			if (event.pointerType == 'pen') {
				this.pens.add(event.pointerId);
			}
			if (this.pointers.size == 0) {
				this.mode = 'free';
			}
			//only side panels: other popups close themselves, and clicked tool works immediately
			if (event.button === 0 && this.is_canvas(event) && this.close_opened(true)) {
				this.is_mouse_blocked = true;
			}
		}
		else if (event.type != 'pointermove') {
			this.pens.delete(event.pointerId);
		}
		return !this.is_mouse_blocked;
	}

	on_mouse(event) {
		var is_blocked = this.is_mouse_blocked;
		if (event.type == 'mouseup') {
			this.is_mouse_blocked = false;
		}
		return !is_blocked;
	}

	on_touch(event) {
		if (this.is_mouse_blocked) {
			//pen
			if (event.type != 'touchmove' && event.cancelable) {
				event.preventDefault();
			}
			return false;
		}
		if (this.mode == 'free' || !this.is_canvas(event)) {
			return true;
		}
		if (event.type == 'touchstart' && this.touch_id === null) {
			this.touch_id = event.changedTouches[0].identifier;
		}
		if (this.mode == 'hold') {
			this.held.push(event);
			return false;
		}
		if (this.mode == 'tool') {
			return [...event.changedTouches].some((touch) => touch.identifier === this.touch_id);
		}
		if (event.cancelable) {
			//browser must not send mouse events after it
			event.preventDefault();
		}
		return false;
	}

	on_context_menu(event) {
		if (this.pointers.size > 0 && ['gesture', 'blocked'].includes(this.mode)) {
			event.preventDefault();
			return false;
		}
		return true;
	}

	//one finger

	/**
	 * brush can paint with several fingers, if it is enabled in settings
	 */
	is_multi_touch_tool() {
		var tool = app.GUI.GUI_tools.tools_modules[config.TOOL.name];
		return tool != undefined && tool.object.multi_touch === true
			&& app.GUI.Tools_settings.get_setting('multi_touch_painting') == true;
	}

	/**
	 * gives events to tools, if second finger did not come in time
	 */
	check_hold() {
		if (this.mode != 'hold') {
			return;
		}
		var { x, y } = this.pointers.get(this.start.id);
		if (Math.hypot(x - this.start.x, y - this.start.y) > STILL_DISTANCE) {
			this.start.moved = true;
		}
		var time = performance.now() - this.start.time;
		var hold_time = this.start.moved ? HOLD_TIME : HOLD_TIME_STILL;
		if (time >= hold_time) {
			this.release();
			return;
		}
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.check_hold(), hold_time - time);
	}

	release() {
		clearTimeout(this.timer);
		var events = this.held;
		this.held = [];
		this.mode = 'tool';
		this.is_sending = true;
		try {
			for (var event of events) {
				event.target.dispatchEvent(event);
			}
		}
		finally {
			this.is_sending = false;
		}
	}

	block() {
		clearTimeout(this.timer);
		this.held = [];
		this.mode = 'blocked';
	}

	//two fingers

	/**
	 * @returns {{x: number, y: number, distance: number}|null} center of two fingers in page
	 */
	get_fingers() {
		if (this.pointers.size < 2) {
			return null;
		}
		var [a, b] = this.pointers.values();
		return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
	}

	start_gesture() {
		var fingers = this.get_fingers();
		this.gesture = fingers == null ? null : {
			distance: fingers.distance,
			zoom: config.ZOOM,
			world: app.GUI.GUI_preview.get_page_position(fingers.x, fingers.y),
		};
	}

	update_gesture() {
		var fingers = this.get_fingers();
		if (fingers == null) {
			return;
		}
		var { distance, zoom, world } = this.gesture;
		var new_zoom = zoom * fingers.distance / distance;
		//zoom that is already outside of limits can stay
		new_zoom = Math.max(Math.min(MIN_ZOOM, zoom), Math.min(Math.max(MAX_ZOOM, zoom), new_zoom));
		app.GUI.GUI_preview.set_view(new_zoom, world, fingers.x, fingers.y);
	}

	//opened things

	/**
	 * closes everything that is opened over canvas
	 *
	 * @param {boolean} only_panels
	 * @returns {boolean} false if there was nothing to close
	 */
	close_opened(only_panels) {
		var { GUI_panels, GUI_menu, GUI_tools, GUI_colors } = app.GUI;
		var is_closed = GUI_panels.close_drawers();
		if (only_panels) {
			return is_closed;
		}
		var shape = GUI_tools.tools_modules.shape.object;
		is_closed = is_closed || GUI_menu.is_open() || GUI_tools.more_open === true || shape.menu != null
			|| document.getElementById('swatch_menu') != null;
		GUI_menu.close_menu();
		GUI_tools.toggle_more(false);
		shape.close_menu();
		GUI_colors.close_swatch_menu();
		return is_closed;
	}

}

export default Base_touch_class;
