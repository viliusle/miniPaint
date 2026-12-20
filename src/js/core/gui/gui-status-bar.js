/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../base-layers.js';
import Tools_settings_class from './../../modules/tools/settings.js';
import Helper_class from './../../libs/helpers.js';
import Tools_translate_class from './../../modules/tools/translate.js';

var template = `
	<button type="button" id="status_zoom"></button>
	<button type="button" id="status_size"></button>
	<span class="status_position" id="status_position"></span>
	<span class="status_selection hidden" id="status_selection">
		<span class="trn">Selection:</span>
		<span class="value" id="status_selection_size"></span>
	</span>
	<span class="status_fps hidden" id="status_fps"></span>
`;

//FPS is shown while canvas is redrawn continuously (dragging, keyboard moving, animations),
//updated each FPS_INTERVAL ms, hidden FPS_HIDE_DELAY ms after last redraw
const FPS_INTERVAL = 500;
const FPS_HIDE_DELAY = 2000;

/**
 * Status bar under canvas: zoom, size of document, mouse position, size of selection. View > Status Bar.
 */
class GUI_status_bar_class {

	constructor(GUI_class) {
		this.GUI = GUI_class;
		this.Base_layers = new Base_layers_class();
		this.Tools_settings = new Tools_settings_class();
		this.Helper = new Helper_class();
		this.Tools_translate = new Tools_translate_class();
		this.element = null;
		this.pointer = null; //{x, y} page position, null if pointer is not over canvas
		this.fps_last = 0; //time of last redraw
		this.fps_time = 0; //sum of frame intervals
		this.fps_frames = 0;
		this.fps_hide_timer = null;
	}

	/**
	 * must be called before size of canvas area is used
	 */
	render_main_status_bar() {
		this.element = document.getElementById('status_bar');
		this.element.innerHTML = template;
		this.element.classList.toggle('hidden', !this.is_visible());
		this.zoom = document.getElementById('status_zoom');
		this.size = document.getElementById('status_size');
		this.position = document.getElementById('status_position');
		this.selection = document.getElementById('status_selection');
		this.selection_size = document.getElementById('status_selection_size');
		this.fps = document.getElementById('status_fps');
		this.update_units();
		this.set_events();
	}

	set_events() {
		this.zoom.addEventListener('click', () => {
			this.run(config.ZOOM == 1 ? 'view/zoom.auto' : 'view/zoom.original');
		});
		this.size.addEventListener('click', () => this.run('image/size.size'));
		this.element.addEventListener('click', (event) => {
			if (event.detail > 0) {
				//clicked with mouse: spacebar must pan canvas again
				document.activeElement.blur();
			}
		});

		var on_pointer = (event) => {
			if (event.isPrimary) {
				this.set_pointer(event);
			}
		};
		document.addEventListener('pointerdown', on_pointer);
		document.addEventListener('pointermove', on_pointer);
		//pointer left the window, or finger was lifted
		var on_leave = (event) => {
			if (event.isPrimary) {
				this.pointer = null;
				this.update_position();
			}
		};
		document.documentElement.addEventListener('pointerleave', on_leave);
		document.addEventListener('pointercancel', on_leave);
	}

	/**
	 * @param {string} target same as in menu
	 */
	run(target) {
		this.GUI.GUI_menu.emit('select_target', target, { target });
	}

	is_visible() {
		return this.Tools_settings.get_setting('status_bar') == true;
	}

	toggle_visible() {
		//if everything is hidden, user wants to see it
		var visible = this.GUI.GUI_panels.is_all_hidden() || !this.is_visible();
		this.Tools_settings.save_setting('status_bar', visible);
		this.element.classList.toggle('hidden', !visible);
		this.GUI.GUI_panels.set_all_hidden(false);
		this.GUI.GUI_panels.update_canvas();
		this.update();
	}

	/**
	 * settings were changed
	 */
	update_units() {
		this.units = this.Tools_settings.get_setting('default_units');
		this.units_short = this.Tools_settings.get_setting('default_units_short');
		this.resolution = this.Tools_settings.get_setting('resolution');
		this.update();
	}

	/**
	 * shows current values, called after each render
	 */
	update() {
		if (this.element == null) {
			return;
		}
		var get_text = (text) => this.Tools_translate.get_text(text);

		this.set_text(this.zoom, Math.round(config.ZOOM * 100) + '%');
		this.set_title(this.zoom, get_text(config.ZOOM == 1 ? 'Fit window' : 'Reset zoom level'));

		this.set_text(this.size, this.get_size_text(config.WIDTH, config.HEIGHT));
		this.set_title(this.size, get_text('Canvas Size') + '\n' + get_text('Resolution:') + ' ' + this.resolution);

		var bounds = app.Selection ? app.Selection.get_bounds() : null;
		this.selection.classList.toggle('hidden', bounds == null);
		if (bounds != null) {
			this.set_text(this.selection_size, this.get_size_text(bounds.width, bounds.height));
		}

		//other pixel is under the mouse after zoom
		this.update_position();
	}

	/**
	 * counts redraws of canvas, called after each render
	 */
	frame_rendered() {
		if (this.element == null) {
			return;
		}
		var now = performance.now();
		var interval = now - this.fps_last;
		this.fps_last = now;
		if (interval >= FPS_INTERVAL) {
			//longer pause means nothing changed, not slow rendering
			return;
		}
		this.fps_time += interval;
		this.fps_frames++;

		if (this.fps_time >= FPS_INTERVAL) {
			this.set_text(this.fps, Math.round(1000 * this.fps_frames / this.fps_time) + ' FPS');
			this.fps.classList.remove('hidden');
			this.fps_time = 0;
			this.fps_frames = 0;

			clearTimeout(this.fps_hide_timer);
			this.fps_hide_timer = setTimeout(() => {
				this.fps.classList.add('hidden');
				this.fps_time = 0;
				this.fps_frames = 0;
			}, FPS_HIDE_DELAY);
		}
	}

	set_pointer(event) {
		this.pointer = null;
		if (event.target.id == 'canvas_minipaint') {
			//page position: canvas can move or zoom while pointer stays
			var is_mouse = event.pointerType == 'mouse';
			this.pointer = {
				x: is_mouse ? Math.floor(event.pageX) : event.pageX,
				y: is_mouse ? Math.floor(event.pageY) : event.pageY,
			};
		}
		this.update_position();
	}

	/**
	 * position of pixel under the pointer, first one is 0, 0
	 */
	update_position() {
		var text = '';
		if (this.pointer != null) {
			//same position as tools use, see Base_tools_class.get_mouse_coordinates_from_event()
			var position = this.Base_layers.get_world_coords(
				this.pointer.x - this.GUI.canvas_offset.x, this.pointer.y - this.GUI.canvas_offset.y);
			var x = Math.floor(position.x);
			var y = Math.floor(position.y);
			if (x >= 0 && y >= 0 && x < config.WIDTH && y < config.HEIGHT) {
				text = 'X: ' + this.get_value(x) + '  Y: ' + this.get_value(y);
			}
		}
		this.set_text(this.position, text);
	}

	get_value(value) {
		return this.Helper.get_user_unit(value, this.units, this.resolution);
	}

	get_size_text(width, height) {
		return this.get_value(width) + ' × ' + this.get_value(height) + ' ' + this.units_short;
	}

	//page layout is not touched if nothing changed

	set_text(element, text) {
		if (element.textContent != text) {
			element.textContent = text;
		}
	}

	set_title(element, title) {
		if (element.title != title) {
			element.title = title;
		}
	}

}

export default GUI_status_bar_class;
