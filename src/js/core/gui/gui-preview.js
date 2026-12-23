/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from './../../config.js';
import Base_layers_class from './../base-layers.js';

var instance = null;

//zoom slider is logarithmic: 5% - 100% - 2000%, 100% is in the middle
const SLIDER_ZOOM = 20;

//size of preview: full width of panel, but high images should not push other panels down
const MAX_HEIGHT_RATIO = 0.7;
const MAX_HEIGHT = 170;

var template = `
	<div class="canvas_preview_wrapper" id="canvas_preview_wrapper">
		<div class="transparent-grid" id="canvas_preview_background"></div>
		<canvas width="176" height="100" class="transparent" id="canvas_preview"></canvas>
		<div class="canvas_preview_view" id="canvas_preview_view"></div>
	</div>
	<div class="canvas_preview_details">
		<div class="zoom_row">
			<button type="button" title="Zoom out" class="trn" id="zoom_less">-</button>
			<input id="zoom_range" type="range" title="Zoom" value="0" min="-100" max="100" step="4" />
			<button type="button" title="Zoom in" class="trn" id="zoom_more">+</button>
		</div>
		<div class="zoom_row">
			<button type="button" title="Reset zoom level" class="trn" id="zoom_100">100%</button>
			<button type="button" title="Fit window" class="trn" id="zoom_fit">Fit</button>
		</div>
	</div>
`;

/**
 * GUI class responsible for rendering preview on right sidebar
 */
class GUI_preview_class {

	constructor(GUI_class) {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;
		document.getElementById('toggle_preview').innerHTML = template;

		//size of preview on screen, has same proportions as document, see update_size()
		this.PREVIEW_SIZE = {w: 176, h: 100};
		this.available_width = 0; //0 if panel is collapsed or hidden

		this.zoom_data = {
			x: 0,
			y: 0,
			move_pos: null,
		};

		this.space_pressed = false;
		this.pan_data = null; //last mouse position while panning with spacebar
		if (GUI_class != undefined) {
			this.GUI = GUI_class;
		}
		this.Base_layers = new Base_layers_class();
	}

	render_main_preview() {
		this.wrapper = document.getElementById('canvas_preview_wrapper');
		this.canvas = document.getElementById('canvas_preview');
		this.view = document.getElementById('canvas_preview_view');

		this.GUI.render_canvas_background('canvas_preview', 8);
		this.set_available_width(document.getElementById('toggle_preview').clientWidth);
		config.need_render = true;
		this.set_events();
	}

	set_events() {
		var _this = this;
		var wheel_accumulator = 0;

		//width of panel can be changed, also preview is not rendered while panel is collapsed or hidden
		new ResizeObserver((entries) => {
			this.set_available_width(entries[0].contentRect.width);
		}).observe(document.getElementById('toggle_preview'));

		var zoom_range = document.getElementById('zoom_range');
		zoom_range.addEventListener('input', function (e) {
			_this.set_center_zoom();
			_this.zoom(Math.round(100 * Math.pow(SLIDER_ZOOM, this.value / 100)));
		}, false);
		zoom_range.addEventListener('pointerup', function (e) {
			//spacebar must pan canvas again
			this.blur();
		}, false);
		document.getElementById('zoom_less').addEventListener('click', function (e) {
			_this.set_center_zoom();
			_this.zoom(-1);
		}, false);
		document.getElementById('zoom_100').addEventListener('click', function (e) {
			_this.set_center_zoom();
			_this.zoom(100);
		}, false);
		document.getElementById('zoom_more').addEventListener('click', function (e) {
			_this.set_center_zoom();
			_this.zoom(+1);
		}, false);
		document.getElementById('zoom_fit').addEventListener('click', function (e) {
			_this.zoom_auto();
		}, false);
		document.getElementById('main_wrapper').addEventListener('wheel', function (e) {
			//zoom with mouse scroll
			e.preventDefault();
			const pixel_step = 10;
			const line_height = 40;
			const page_height = 800;
			let pixel_y = 0;
			if ('deltaY' in e) {
				pixel_y = e.deltaY;
			} else {
				let delta_y = 0;
				if ('detail' in e) delta_y = e.detail;
				if ('wheelDelta' in e) delta_y = -e.wheelDelta / 120;
				if ('axis' in e && e.axis === e.HORIZONTAL_AXIS) delta_y = 0;
				pixel_y = delta_y * pixel_step;
			}
			if (pixel_y && e.deltaMode) {
				if (e.deltaMode == 1) {
					pixel_y *= line_height;
				} else if (e.deltaMode == 2) {
					pixel_y *= page_height;
				}
			}
			wheel_accumulator += pixel_y;
			if (Math.abs(wheel_accumulator) < 35) return;
			_this.zoom_data.x = e.offsetX;
			_this.zoom_data.y = e.offsetY;
			_this.zoom(-Math.sign(wheel_accumulator), e);
			wheel_accumulator = 0;
		}, false);
		window.addEventListener('resize', function (e) {
			//resize
			config.need_render = true;
		}, false);
		this.set_navigation_events();
		this.set_pan_events();
	}

	/**
	 * Drag visible area on preview to move it, click outside of it to move it there.
	 */
	set_navigation_events() {
		var grab = null; //{x, y} from top-left corner of visible area to pointer, in document coordinates

		this.canvas.addEventListener('pointerdown', (e) => {
			if (e.button !== 0 || !e.isPrimary) {
				return;
			}
			var position = this.get_document_position(e);
			var area = this.get_visible_area();
			grab = {x: position.x - area.x, y: position.y - area.y};
			if (grab.x < 0 || grab.y < 0 || grab.x > area.w || grab.y > area.h) {
				grab = {x: area.w / 2, y: area.h / 2};
				this.move_view(position.x - grab.x, position.y - grab.y);
			}
			this.canvas.setPointerCapture(e.pointerId);
			this.wrapper.classList.add('dragging');
		});
		this.canvas.addEventListener('pointermove', (e) => {
			if (grab == null || !e.isPrimary) {
				return;
			}
			var position = this.get_document_position(e);
			this.move_view(position.x - grab.x, position.y - grab.y);
		});
		//also after pointerup and pointercancel
		this.canvas.addEventListener('lostpointercapture', () => {
			grab = null;
			this.wrapper.classList.remove('dragging');
		});
	}

	/**
	 * Hold spacebar and drag with mouse to move the visible area of the canvas.
	 * Listeners on window in capture phase run before the tools (registered on document),
	 * so while panning tools do not receive mouse events.
	 */
	set_pan_events() {
		var main_wrapper = document.getElementById('main_wrapper');

		var is_editable = function (el) {
			if (!el || el === document.body) {
				return false;
			}
			if (el.isContentEditable) {
				return true;
			}
			if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) {
				return true;
			}
			return el.closest('#main_menu, #popups') != null;
		};

		var stop_pan = () => {
			this.space_pressed = false;
			this.pan_data = null;
			main_wrapper.classList.remove('space_pan', 'space_panning');
		};

		document.addEventListener('keydown', (e) => {
			if (e.code != 'Space' && e.key != ' ') {
				return;
			}
			if (is_editable(e.target) || e.ctrlKey || e.metaKey || e.altKey) {
				return;
			}
			e.preventDefault(); //no page scroll or focused button activation
			if (this.space_pressed == false) {
				this.space_pressed = true;
				main_wrapper.classList.add('space_pan');
			}
		}, false);
		document.addEventListener('keyup', (e) => {
			if (e.code != 'Space' && e.key != ' ') {
				return;
			}
			if (this.space_pressed) {
				e.preventDefault();
			}
			stop_pan();
		}, false);
		window.addEventListener('blur', stop_pan, false);

		//pointer events come before mouse events, brushes and mouse position use them
		window.addEventListener('pointerdown', (e) => {
			if (this.space_pressed && e.button === 0 && e.target.closest != undefined && e.target.closest('#main_wrapper')) {
				e.stopPropagation();
			}
		}, true);
		for (var type of ['pointermove', 'pointerup']) {
			window.addEventListener(type, (e) => {
				if (this.pan_data != null) {
					e.stopPropagation();
				}
			}, true);
		}

		window.addEventListener('mousedown', (e) => {
			if (this.space_pressed == false || e.button !== 0) {
				return;
			}
			if (e.target.closest == undefined || e.target.closest('#main_wrapper') == null) {
				return;
			}
			e.preventDefault();
			e.stopPropagation();
			this.pan_data = {x: e.clientX, y: e.clientY};
			main_wrapper.classList.add('space_panning');
		}, true);
		window.addEventListener('mousemove', (e) => {
			if (this.pan_data == null) {
				return;
			}
			e.stopPropagation();
			var dx = e.clientX - this.pan_data.x;
			var dy = e.clientY - this.pan_data.y;
			if (dx == 0 && dy == 0) {
				return;
			}
			this.pan_data = {x: e.clientX, y: e.clientY};

			//top-left corner of visible area in world coords, including not yet rendered moves
			var base = this.zoom_data.move_pos;
			if (base == null) {
				base = this.Base_layers.get_world_coords(0, 0);
			}
			this.zoom_data.move_pos = {
				x: base.x - dx / config.ZOOM,
				y: base.y - dy / config.ZOOM,
			};
			config.need_render = true;
		}, true);
		window.addEventListener('mouseup', (e) => {
			if (this.pan_data == null) {
				return;
			}
			e.stopPropagation();
			this.pan_data = null;
			main_wrapper.classList.remove('space_panning');
		}, true);
	}

	set_available_width(width) {
		width = Math.floor(width);
		if (width != this.available_width) {
			this.available_width = width;
			config.need_render = true;
		}
	}

	/**
	 * @returns {boolean} false if panel is collapsed or hidden
	 */
	is_visible() {
		return this.available_width > 0;
	}

	/**
	 * fits preview to panel and document, called before preview is rendered
	 */
	update_size() {
		var max_w = Math.max(50, this.available_width - 12);
		var max_h = Math.min(MAX_HEIGHT, max_w * MAX_HEIGHT_RATIO);
		var scale = Math.min(max_w / config.WIDTH, max_h / config.HEIGHT);
		var w = Math.max(1, Math.round(config.WIDTH * scale));
		var h = Math.max(1, Math.round(config.HEIGHT * scale));
		if (w != this.PREVIEW_SIZE.w || h != this.PREVIEW_SIZE.h || this.wrapper.style.width == '') {
			this.PREVIEW_SIZE = {w: w, h: h};
			this.wrapper.style.width = w + 'px';
			this.wrapper.style.height = h + 'px';
		}

		//sharp on high density screens
		var ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
		var canvas_w = Math.round(w * ratio);
		var canvas_h = Math.round(h * ratio);
		if (this.canvas.width != canvas_w || this.canvas.height != canvas_h) {
			this.canvas.width = canvas_w;
			this.canvas.height = canvas_h;
		}
	}

	/**
	 * @returns {object} keys: x, y, w, h - visible part of document, in document coordinates
	 */
	get_visible_area() {
		var start = this.zoom_data.move_pos || this.Base_layers.get_world_coords(0, 0);
		return {
			x: start.x,
			y: start.y,
			w: config.visible_width / config.ZOOM,
			h: config.visible_height / config.ZOOM,
		};
	}

	/**
	 * shows visible area on preview, called on each render. It is an element above preview, so layers are not rendered for it.
	 */
	update_view() {
		if (!this.is_visible()) {
			return;
		}
		var area = this.get_visible_area();
		//canvas is rounded to whole pixels
		var pixel = 1 / config.ZOOM;
		var is_all_visible = area.w > config.WIDTH - pixel && area.h > config.HEIGHT - pixel;
		this.wrapper.classList.toggle('can_move', !is_all_visible);
		if (is_all_visible) {
			return;
		}

		//on big zoom area still must be noticeable
		var MIN_SIZE = 6;
		var get_range = (start, size, document_size, preview_size) => {
			var scale = preview_size / document_size;
			var length = Math.min(preview_size, Math.max(MIN_SIZE, size * scale));
			var position = (start + size / 2) * scale - length / 2;
			return [Math.max(0, Math.min(preview_size - length, position)), length];
		};
		var [x, w] = get_range(area.x, area.w, config.WIDTH, this.PREVIEW_SIZE.w);
		var [y, h] = get_range(area.y, area.h, config.HEIGHT, this.PREVIEW_SIZE.h);
		this.view.style.transform = 'translate(' + x.toFixed(2) + 'px, ' + y.toFixed(2) + 'px)';
		this.view.style.width = w.toFixed(2) + 'px';
		this.view.style.height = h.toFixed(2) + 'px';
	}

	async zoom(recalc) {
		if (recalc != undefined) {
			//zoom-in or zoom-out
			if (recalc == 1 || recalc == -1) {
				//fix
				if (config.ZOOM > 1 && config.ZOOM < 1.5) {
					config.ZOOM = 1;
				}
				if (config.ZOOM > 0.9 && config.ZOOM < 1) {
					config.ZOOM = 1;
				}

				//calc step
				if (recalc < 0) {
					//down
					if (config.ZOOM > 3) {
						//infinity -> 300%
						config.ZOOM -= 1;
					}
					else if (config.ZOOM > 1) {
						//300% -> 100%
						config.ZOOM -= 0.5;
					}
					else if (config.ZOOM > 0.1) {
						//100% -> 10%
						config.ZOOM -= 0.1;
					}
					else {
						//10% -> 1%
						config.ZOOM -= 0.01;
					}
				}
				else {
					//up
					if (config.ZOOM < 0.1) {
						//1% -> 10%
						config.ZOOM += 0.01;
					}
					else if (config.ZOOM < 1) {
						//10% -> 100%
						config.ZOOM += 0.1;
					}
					else if (config.ZOOM < 3) {
						//100% -> 300%
						config.ZOOM += 0.5;
					}
					else {
						//300% -> more
						config.ZOOM += 1;
					}
				}
			}
			else {
				//zoom using exact value
				config.ZOOM = recalc / 100;
			}
			config.ZOOM = Math.round(config.ZOOM * 100) / 100;
			config.ZOOM = Math.max(config.ZOOM, 0.01);
			config.ZOOM = Math.min(config.ZOOM, 500);
		}

		var zoom_text = Math.round(config.ZOOM * 100) + '%';
		var zoom_range = document.getElementById('zoom_range');
		document.getElementById('zoom_100').textContent = zoom_text;
		zoom_range.value = 100 * Math.log(config.ZOOM) / Math.log(SLIDER_ZOOM);
		zoom_range.setAttribute('aria-valuetext', zoom_text);

		config.need_render = true;
		this.GUI.prepare_canvas();

		//sleep after last image import, it maybe not be finished yet
		await new Promise(r => setTimeout(r, 10));

		return true;
	}

	zoom_auto(only_increase) {
		var container = document.getElementById('main_wrapper');
		var page_w = container.clientWidth;
		var page_h = container.clientHeight;

		var best_width = page_w / config.WIDTH;
		var best_height = page_h / config.HEIGHT;
		var best_zoom = null;

		best_zoom = Math.min(best_width, best_height);

		if (only_increase != undefined && best_zoom > 1) {
			return false;
		}

		//zoom() rounds to whole percents, rounding up would hide edge of document. Also zoom(1) is zoom-in.
		var percent = best_zoom * 100;
		this.zoom(percent >= 2 ? Math.floor(percent) : percent);
	}

	set_center_zoom() {
		this.zoom_data.x = config.visible_width / 2;
		this.zoom_data.y = config.visible_height / 2;
	}

	/**
	 * @param {PointerEvent} event
	 * @returns {object} position on preview, in document coordinates
	 */
	get_document_position(event) {
		var rect = this.canvas.getBoundingClientRect();
		return {
			x: (event.clientX - rect.left) / rect.width * config.WIDTH,
			y: (event.clientY - rect.top) / rect.height * config.HEIGHT,
		};
	}

	/**
	 * @returns {object} document coordinates at this position in page, including not yet rendered moves
	 */
	get_page_position(page_x, page_y) {
		var area = this.get_visible_area();
		return {
			x: area.x + (page_x - this.GUI.canvas_offset.x) / config.ZOOM,
			y: area.y + (page_y - this.GUI.canvas_offset.y) / config.ZOOM,
		};
	}

	/**
	 * zooms and moves canvas so, that point of document is at this position in page, see Base_touch_class
	 *
	 * @param {number} zoom
	 * @param {{x: number, y: number}} world point of document
	 * @param {number} page_x
	 * @param {number} page_y
	 */
	set_view(zoom, world, page_x, page_y) {
		//smaller steps than zoom() has: they are visible when image is zoomed out
		zoom = Math.round(zoom * 1000) / 1000;
		if (zoom != config.ZOOM) {
			config.ZOOM = zoom;
			this.zoom();
		}
		this.move_view(
			world.x - (page_x - this.GUI.canvas_offset.x) / config.ZOOM,
			world.y - (page_y - this.GUI.canvas_offset.y) / config.ZOOM
		);
	}

	/**
	 * moves visible area, it stays inside of document
	 */
	move_view(x, y) {
		var area = this.get_visible_area();
		this.zoom_data.move_pos = {
			x: Math.max(0, Math.min(config.WIDTH - area.w, x)),
			y: Math.max(0, Math.min(config.HEIGHT - area.h, y)),
		};
		config.need_render = true;
	}

	/**
	 * moves visible area to new position.
	 * 
	 * @param {int} x global offset
	 * @param {int} y global offset
	 */
	zoom_to_position(x, y) {
		var zoom_data = this.zoom_data;		
		zoom_data.move_pos = {};
		zoom_data.move_pos.x = parseInt(x);
		zoom_data.move_pos.y = parseInt(y);
		
		config.need_render = true;
	}
	
}

export default GUI_preview_class;
