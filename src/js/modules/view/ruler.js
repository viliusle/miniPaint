import config from './../../config.js';
import Base_gui_class from './../../core/base-gui.js';
import Base_layers_class from './../../core/base-layers.js';
import Tools_settings_class from './../tools/settings.js';

var instance = null;

/**
 * View > Ruler: rulers on top and left of canvas area, in units of Tools > Settings.
 * Ticks are on round values of document coordinates (also outside of document), area of document is highlighted,
 * pointer position is marked. Size of rulers is set in css (.ruler_top, .ruler_left).
 * Visibility is saved as user setting. Guides are dragged out of rulers, see guides.js.
 */
class View_ruler_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.GUI = new Base_gui_class();
		this.Base_layers = new Base_layers_class();
		this.Tools_settings = new Tools_settings_class();

		this.MIN_TICK = 4; //screen pixels between smallest ticks
		this.LABEL_GAP = 12; //screen pixels between labels
		this.signature = null;
		this.pointer = null; //client position
		this.pointer_frame = null;

		config.ruler_active = this.Tools_settings.get_setting('ruler') == true;
		this.update_visibility();

		this.set_events();
	}

	set_events() {
		var on_pointer = (event) => {
			if (event.isPrimary === false) {
				return;
			}
			this.pointer = event.type == 'pointerleave' || event.type == 'pointercancel'
				? null : { x: event.clientX, y: event.clientY };
			if (config.ruler_active && this.pointer_frame == null) {
				this.pointer_frame = requestAnimationFrame(() => {
					this.pointer_frame = null;
					this.render_ruler();
				});
			}
		};
		document.addEventListener('pointermove', on_pointer);
		document.addEventListener('pointerdown', on_pointer);
		document.addEventListener('pointercancel', on_pointer);
		document.documentElement.addEventListener('pointerleave', on_pointer);
	}

	//show / hide
	ruler() {
		config.ruler_active = !config.ruler_active;
		this.Tools_settings.save_setting('ruler', config.ruler_active);
		this.update_visibility();

		//canvas area has other size
		this.GUI.prepare_canvas();
		config.need_render = true;
	}

	is_checked() {
		return config.ruler_active == true;
	}

	update_visibility() {
		document.getElementById('middle_area').classList.toggle('has-ruler', config.ruler_active == true);
		this.signature = null;
	}

	/**
	 * document units in one pixel
	 */
	get_unit_factor(units, resolution) {
		if (units == 'inches') return 1 / resolution;
		if (units == 'centimeters') return 2.54 / resolution;
		if (units == 'millimetres') return 25.4 / resolution;
		return 1;
	}

	format_value(value, decimals) {
		var text = value.toFixed(decimals);
		if (Number(text) == 0) {
			text = (0).toFixed(decimals); //no "-0"
		}
		return text;
	}

	/**
	 * round step between labels: 1, 2, 5 * 10^n units, with space for labels
	 *
	 * @param {number} unit_size screen pixels of one unit
	 * @param {boolean} integer only whole units (pixels)
	 * @param {Function} label_width width of label for step and decimals
	 * @returns {{step: number, decimals: number, minor: number}}
	 */
	get_steps(unit_size, integer, label_width) {
		var exponent = Math.floor(Math.log10(this.MIN_TICK * 2 / unit_size));
		if (integer) {
			exponent = Math.max(0, exponent);
		}
		for (var tries = 0; tries < 40; tries++, exponent++) {
			for (var base of [1, 2, 5]) {
				var step = base * Math.pow(10, exponent);
				var decimals = Math.max(0, -exponent);
				var size = step * unit_size;
				if (size < label_width(decimals) + this.LABEL_GAP) {
					continue;
				}
				//subdivisions: smallest ticks on round values
				var divisions = base == 1 ? [10, 5, 2] : (base == 2 ? [4, 2] : [5]);
				var minor = 1;
				for (var count of divisions) {
					var value = step / count;
					if (size / count >= this.MIN_TICK && (!integer || Math.abs(value - Math.round(value)) < 1e-9)) {
						minor = count;
						break;
					}
				}
				return { step: step, decimals: decimals, minor: minor };
			}
		}
		return { step: Math.pow(10, exponent), decimals: 0, minor: 1 };
	}

	/**
	 * sets size of ruler canvas, returns false if ruler is not visible
	 */
	prepare_ruler(canvas, dpr) {
		var width = Math.round(canvas.clientWidth * dpr);
		var height = Math.round(canvas.clientHeight * dpr);
		if (width == 0 || height == 0) {
			return false;
		}
		if (canvas.width != width || canvas.height != height) {
			canvas.width = width;
			canvas.height = height;
		}
		return true;
	}

	/**
	 * called after each render and on pointer move, draws only if something changed
	 */
	render_ruler() {
		if (config.ruler_active != true) {
			return;
		}

		var ruler_left = document.getElementById('ruler_left');
		var ruler_top = document.getElementById('ruler_top');
		var canvas = document.getElementById('canvas_minipaint');

		var dpr = window.devicePixelRatio || 1;
		if (this.prepare_ruler(ruler_top, dpr) == false || this.prepare_ruler(ruler_left, dpr) == false) {
			return;
		}

		var units = this.Tools_settings.get_setting('default_units');
		var resolution = parseFloat(this.Tools_settings.get_setting('resolution')) || 72;
		var style = getComputedStyle(ruler_top); //theme

		//screen position of document coordinates: canvas (inside its border) is centered in its wrapper, view can be zoomed and moved
		var canvas_rect = canvas.getBoundingClientRect();
		var top_rect = ruler_top.getBoundingClientRect();
		var left_rect = ruler_left.getBoundingClientRect();
		var origin = this.Base_layers.get_world_coords(0, 0);
		var other = this.Base_layers.get_world_coords(100, 100);
		var scale_x = 100 / (other.x - origin.x);
		var scale_y = 100 / (other.y - origin.y);
		if (!Number.isFinite(scale_x) || !Number.isFinite(scale_y) || scale_x <= 0 || scale_y <= 0) {
			return;
		}

		var horizontal = {
			length: top_rect.width,
			thickness: top_rect.height,
			//ruler position of document x = 0
			start: canvas_rect.left + canvas.clientLeft - top_rect.left - origin.x * scale_x,
			scale: scale_x,
			size: config.WIDTH,
			pointer: this.pointer != null ? this.pointer.x - top_rect.left : null,
		};
		var vertical = {
			length: left_rect.height,
			thickness: left_rect.width,
			start: canvas_rect.top + canvas.clientTop - left_rect.top - origin.y * scale_y,
			scale: scale_y,
			size: config.HEIGHT,
			pointer: this.pointer != null ? this.pointer.y - left_rect.top : null,
		};
		//pointer is shown only above canvas area or rulers
		var middle_rect = document.getElementById('middle_area').getBoundingClientRect();
		if (this.pointer == null || this.pointer.x < middle_rect.left || this.pointer.x >= middle_rect.right
			|| this.pointer.y < middle_rect.top || this.pointer.y >= middle_rect.bottom) {
			horizontal.pointer = vertical.pointer = null;
		}

		var signature = JSON.stringify([dpr, units, resolution, style.color, style.fontFamily, horizontal, vertical,
			ruler_top.width, ruler_top.height, ruler_left.width, ruler_left.height]);
		if (signature == this.signature) {
			return;
		}
		this.signature = signature;

		var settings = {
			dpr: dpr,
			color: style.color,
			font: '10px ' + style.fontFamily,
			factor: this.get_unit_factor(units, resolution),
			integer: units == 'pixels',
		};
		this.draw(ruler_top, horizontal, false, settings);
		this.draw(ruler_left, vertical, true, settings);
	}

	/**
	 * @param {HTMLCanvasElement} canvas
	 * @param {object} ruler see render_ruler()
	 * @param {boolean} is_vertical
	 * @param {object} settings
	 */
	draw(canvas, ruler, is_vertical, settings) {
		var ctx = canvas.getContext('2d');
		var dpr = settings.dpr;
		var thickness = ruler.thickness;
		var line = Math.max(1, Math.round(dpr)) / dpr; //one screen pixel, crisp

		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = settings.color;
		ctx.font = settings.font;
		ctx.textBaseline = 'alphabetic';

		//rectangle across the ruler: position along the ruler, distance from inner edge, size
		var fill_rect = (position, from_edge, along, across) => {
			var p = Math.round(position * dpr) / dpr;
			var a = Math.max(line, Math.round(along * dpr) / dpr);
			if (is_vertical) {
				ctx.fillRect(thickness - from_edge - across, p, across, a);
			}
			else {
				ctx.fillRect(p, thickness - from_edge - across, a, across);
			}
		};

		//document area
		var doc_start = Math.max(0, ruler.start);
		var doc_end = Math.min(ruler.length, ruler.start + ruler.size * ruler.scale);
		if (doc_end > doc_start) {
			ctx.globalAlpha = 0.1;
			fill_rect(doc_start, 0, doc_end - doc_start, thickness);
		}
		//border to canvas area
		ctx.globalAlpha = 0.35;
		fill_rect(0, 0, ruler.length, line);
		ctx.globalAlpha = 1;

		//values in units: unit_value = (position - start) / scale * factor
		var unit_size = ruler.scale / settings.factor; //screen pixels of one unit
		var first = -ruler.start / unit_size;
		var last = (ruler.length - ruler.start) / unit_size;
		var _this = this;
		var label_width = function (decimals) {
			return Math.max(
				ctx.measureText(_this.format_value(first, decimals)).width,
				ctx.measureText(_this.format_value(last, decimals)).width
			);
		};
		var steps = this.get_steps(unit_size, settings.integer, label_width);
		var minor_step = steps.step / steps.minor;

		var begin = Math.floor(first / steps.step) * steps.minor;
		var end = Math.ceil(last / steps.step) * steps.minor;
		for (var i = begin; i <= end; i++) {
			var value = i * minor_step;
			var position = ruler.start + value * unit_size;
			if (position < -1 || position > ruler.length + 1) {
				continue;
			}
			var index = ((i % steps.minor) + steps.minor) % steps.minor;
			if (index == 0) {
				//major tick with label
				fill_rect(position, 0, line, thickness);

				var text = this.format_value(i / steps.minor * steps.step, steps.decimals);
				if (is_vertical) {
					//reads from bottom to top, below the tick
					var width = ctx.measureText(text).width;
					ctx.save();
					ctx.translate(thickness - 11, position + 2 + width);
					ctx.rotate(-Math.PI / 2);
					ctx.fillText(text, 0, 0);
					ctx.restore();
				}
				else {
					ctx.fillText(text, position + 3, thickness - 11);
				}
			}
			else if (steps.minor % 2 == 0 && index == steps.minor / 2) {
				fill_rect(position, 0, line, thickness * 0.4);
			}
			else {
				fill_rect(position, 0, line, thickness * 0.2);
			}
		}

		//pointer
		if (ruler.pointer != null && ruler.pointer >= 0 && ruler.pointer <= ruler.length) {
			ctx.globalAlpha = 0.8;
			fill_rect(ruler.pointer, 0, line, thickness);
			ctx.globalAlpha = 1;
		}
	}

}

export default View_ruler_class;
