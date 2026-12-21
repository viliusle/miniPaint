/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_layers_class from './base-layers.js';
import GUI_tools_class from './gui/gui-tools.js';
import GUI_preview_class from './gui/gui-preview.js';
import GUI_colors_class from './gui/gui-colors.js';
import GUI_layers_class from './gui/gui-layers.js';
import GUI_status_bar_class from './gui/gui-status-bar.js';
import GUI_object_class from './gui/gui-object.js';
import GUI_history_class from './gui/gui-history.js';
import GUI_panels_class from './gui/gui-panels.js';
import GUI_menu_class from './gui/gui-menu.js';
import Tools_translate_class from './../modules/tools/translate.js';
import Tools_settings_class from './../modules/tools/settings.js';
import Helper_class from './../libs/helpers.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

var instance = null;

/**
 * Main GUI class
 */
class Base_gui_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Helper = new Helper_class();
		this.Base_layers = new Base_layers_class();

		//last used menu id
		this.last_menu = '';

		//grid, saved in settings, see load_grid_settings()
		this.grid = false; //visible
		this.grid_size = [50, 50]; //cell size in pixels
		this.grid_subdivisions = 5; //every n-th line is main line, 0 - no main lines
		this.grid_color = '#888888';
		this.grid_snap = true;

		this.canvas_offset = {x: 0, y: 0};

		//common image dimensions
		this.common_dimensions = [
			[640, 480, '480p'],
			[800, 600, 'SVGA'],
			[1024, 768, 'XGA'],
			[1280, 720, 'hdtv, 720p'],
			[1600, 1200, 'UXGA'],
			[1920, 1080, 'Full HD, 1080p'],
			[3840, 2160, '4K UHD'],
			//[7680,4320, '8K UHD'],
		];

		this.GUI_tools = new GUI_tools_class(this);
		this.GUI_preview = new GUI_preview_class(this);
		this.GUI_colors = new GUI_colors_class(this);
		this.GUI_layers = new GUI_layers_class(this);
		this.GUI_status_bar = new GUI_status_bar_class(this);
		this.GUI_object = new GUI_object_class();
		this.GUI_history = new GUI_history_class(this);
		this.GUI_panels = new GUI_panels_class();
		this.GUI_menu = new GUI_menu_class();
		this.Tools_translate = new Tools_translate_class();
		this.Tools_settings = new Tools_settings_class();
		this.modules = {};
	}

	init() {
		this.load_modules();
		this.load_default_values();
		this.render_main_gui();
	}

	load_modules() {
		var _this = this;
		var modules_context = require.context("./../modules/", true, /\.js$/);
		modules_context.keys().forEach(function (key) {
			if (key.indexOf('Base' + '/') < 0) {
				var moduleKey = key.replace('./', '').replace('.js', '');
				var classObj = modules_context(key);
				_this.modules[moduleKey] = new classObj.default();
			}
		});
	}

	load_default_values() {
		//transparency
		var transparency_cookie = this.Helper.getCookie('transparency');
		if (transparency_cookie === null) {
			//default
			config.TRANSPARENCY = false;
		}
		if (transparency_cookie) {
			config.TRANSPARENCY = true;
		}
		else {
			config.TRANSPARENCY = false;
		}
		
		//transparency_type
		var transparency_type = this.Helper.getCookie('transparency_type');
		if (transparency_type === null) {
			//default
			config.TRANSPARENCY_TYPE = 'squares';
		}
		if (transparency_type) {
			config.TRANSPARENCY_TYPE = transparency_type;
		}

		//snap
		var snap_cookie = this.Helper.getCookie('snap');
		if (snap_cookie === null) {
			//default
			config.SNAP = true;
		}
		else{
			config.SNAP = Boolean(snap_cookie);
		}

		//guides
		var guides_cookie = this.Helper.getCookie('guides');
		if (guides_cookie === null) {
			//default
			config.guides_enabled = true;
		}
		else{
			config.guides_enabled = Boolean(guides_cookie);
		}

		this.load_grid_settings();
	}

	load_grid_settings() {
		var settings = this.Tools_settings;
		//numbers are read with Number(): setting value 1 is returned as true
		var size = Math.round(Number(settings.get_setting('grid_size')));
		var subdivisions = Math.round(Number(settings.get_setting('grid_subdivisions')));
		var color = settings.get_setting('grid_color');

		this.grid = settings.get_setting('grid') == true;
		this.grid_size = Number.isFinite(size) && size >= 2 ? [size, size] : [50, 50];
		this.grid_subdivisions = Number.isFinite(subdivisions) && subdivisions >= 0 ? subdivisions : 5;
		this.grid_color = /^#[0-9a-f]{6}$/i.test(color) ? color : '#888888';
		this.grid_snap = settings.get_setting('grid_snap') == true;
	}

	/**
	 * nearest grid line for snapping. Grid has own snap distance: half of cell, so it always snaps,
	 * other targets (guides, edges, layers) win only when they are closer.
	 *
	 * @param {number} value document position
	 * @param {boolean} vertical true - x of vertical lines, false - y of horizontal lines
	 * @returns {{position: number, distance: number}|null} null if grid is hidden or snapping to grid is disabled
	 */
	get_grid_snap(value, vertical) {
		if (this.grid != true || this.grid_snap != true || !Number.isFinite(value)) {
			return null;
		}
		var gap = vertical ? this.grid_size[0] : this.grid_size[1];
		var size = vertical ? config.WIDTH : config.HEIGHT;
		var position = Math.min(Math.max(Math.round(value / gap) * gap, 0), size);
		var distance = Math.abs(position - value);
		if (distance > gap / 2) {
			//outside of document
			return null;
		}
		return { position: position, distance: distance };
	}

	render_main_gui() {
		this.GUI_status_bar.render_main_status_bar();
		this.GUI_panels.render_main_panels();
		this.autodetect_dimensions();

		this.change_theme();
		this.set_large_tool_icons();
		this.prepare_canvas();
		this.GUI_tools.render_main_tools();
		this.GUI_preview.render_main_preview();
		this.GUI_colors.render_main_colors();
		this.GUI_layers.render_main_layers();
		this.GUI_history.render_main_history();
		this.GUI_menu.render_main();

		this.set_events();
		this.load_translations();
	}

	set_events() {
		var _this = this;

		//menu events
		this.GUI_menu.on('select_target', async (target, object) => {
			var parts = target.split('.');
			var module = parts[0];
			var function_name = parts[1];
			var param = object.parameter ??= null;

			//call module
			if (this.modules[module] == undefined) {
				alertify.error('Modules class not found: ' + module);
				return;
			}
			if (this.modules[module][function_name] == undefined) {
				alertify.error('Module function not found. ' + module + '.' + function_name);
				return;
			}
			var pending = module.startsWith('view/') ? null : this.finish_tool_changes();
			if (pending != null) {
				await pending;
			}
			this.modules[module][function_name](param);
		});

		document.getElementById('left_mobile_menu_button').addEventListener('click', function (event) {
			document.querySelector('.sidebar_left').classList.toggle('active');
		});
		document.getElementById('mobile_menu_button').addEventListener('click', function (event) {
			document.querySelector('.sidebar_right').classList.toggle('active');
		});
		window.addEventListener('resize', function (event) {
			//resize
			_this.prepare_canvas();
			config.need_render = true;
		}, false);
		this.check_canvas_offset();

		//confirmation on exit, setting is read on exit: it can be changed in Tools > Settings
		window.addEventListener('beforeunload', function (e) {
			var exit_confirm = _this.Tools_settings.get_setting('exit_confirm');
			if(exit_confirm &&app.DocumentFile.has_unsaved_changes() && (config.layers.length > 1 || _this.Base_layers.is_layer_empty(config.layer.id) == false)){
				e.preventDefault();
				e.returnValue = '';
			}
			return undefined;
		});

		document.getElementById('canvas_minipaint').addEventListener('contextmenu', function (e) {
			e.preventDefault();
		}, false);
	}

	/**
	 * applies changes that are not applied yet: value that is changed in top bar, free transform
	 *
	 * @returns {Promise|null} null if there is nothing to apply
	 */
	finish_tool_changes() {
		var tool = this.GUI_tools.tools_modules[config.TOOL.name];
		var commit = this.GUI_object.commit();
		var pending = tool && tool.object.finish_changes ? tool.object.finish_changes() : null;
		return commit != null && pending != null ? Promise.all([commit, pending]) : commit || pending;
	}

	/**
	 * page position of canvas content (inside of its border): pixel 0, 0 of canvas
	 */
	check_canvas_offset() {
		var bodyRect = document.body.getBoundingClientRect();
		var canvas = document.getElementById('canvas_minipaint');
		var canvas_el = canvas.getBoundingClientRect();
		this.canvas_offset.x = canvas_el.left + canvas.clientLeft - bodyRect.left;
		this.canvas_offset.y = canvas_el.top + canvas.clientTop - bodyRect.top;
	}

	/**
	 * centered canvas can be on half of screen pixel, then it is blurry: moves it to whole device pixels
	 */
	align_canvas_to_pixels() {
		var wrapper = document.getElementById('canvas_wrapper');
		var canvas = document.getElementById('canvas_minipaint');
		var dpr = window.devicePixelRatio || 1;
		wrapper.style.left = '';
		wrapper.style.top = '';
		var rect = canvas.getBoundingClientRect();
		var left = rect.left + canvas.clientLeft;
		var top = rect.top + canvas.clientTop;
		var dx = Math.round(left * dpr) / dpr - left;
		var dy = Math.round(top * dpr) / dpr - top;
		if (Math.abs(dx) > 0.001) {
			wrapper.style.left = dx + 'px';
		}
		if (Math.abs(dy) > 0.001) {
			wrapper.style.top = dy + 'px';
		}
	}

	prepare_canvas() {
		var canvas = document.getElementById('canvas_minipaint');
		var ctx = canvas.getContext("2d");

		var overlay_canvas = document.getElementById('canvas_minipaint_overlay');
		var overlay_ctx = canvas.getContext("2d");

		var wrapper = document.getElementById('main_wrapper');
		var page_w = wrapper.clientWidth;
		var page_h = wrapper.clientHeight;

		var w = Math.min(Math.ceil(config.WIDTH * config.ZOOM), page_w);
		var h = Math.min(Math.ceil(config.HEIGHT * config.ZOOM), page_h);

		canvas.width = w;
		canvas.height = h;

		config.visible_width = w;
		config.visible_height = h;

		overlay_canvas.width = page_w;
		overlay_canvas.height = page_h;
		overlay_ctx.clearRect(0, 0, page_w, page_h);

		if(config.ZOOM >= 1) {
			ctx.imageSmoothingEnabled = false;
		}
		else{
			ctx.imageSmoothingEnabled = true;
		}

		this.render_canvas_background('canvas_minipaint');

		//change wrapper dimensions
		document.getElementById('canvas_wrapper').style.width = w + 'px';
		document.getElementById('canvas_wrapper').style.height = h + 'px';

		this.align_canvas_to_pixels();
		this.check_canvas_offset();
	}

	load_translations() {
		var lang = this.Helper.getCookie('language');
		
		//load from params
		var params = this.Helper.get_url_parameters();
		if(params.lang != undefined){
			lang = params.lang.replace(/([^a-z]+)/gi, '');
		}
		
		if (lang != null && lang != config.LANG) {
			config.LANG = lang.replace(/([^a-z]+)/gi, '');
			this.Tools_translate.translate(config.LANG);
		}
	}

	autodetect_dimensions() {
		var wrapper = document.getElementById('main_wrapper');
		var page_w = wrapper.clientWidth;
		var page_h = wrapper.clientHeight;
		var auto_size = false;

		//use largest possible
		for (var i = this.common_dimensions.length - 1; i >= 0; i--) {
			if (this.common_dimensions[i][0] > page_w
				|| this.common_dimensions[i][1] > page_h) {
				//browser size is too small
				continue;
			}
			config.WIDTH = parseInt(this.common_dimensions[i][0]);
			config.HEIGHT = parseInt(this.common_dimensions[i][1]);
			auto_size = true;
			break;
		}

		if (auto_size == false) {
			//screen size is smaller then 400x300
			config.WIDTH = parseInt(page_w) - 15;
			config.HEIGHT = parseInt(page_h) - 10;
		}
	}

	render_canvas_background(canvas_id, gap) {
		if (gap == undefined)
			gap = 10;

		var target = document.getElementById(canvas_id + '_background');

		if (config.TRANSPARENCY == false) {
			target.className = 'transparent-grid white';
			return false;
		}
		else{
			target.className = 'transparent-grid ' + config.TRANSPARENCY_TYPE;
		}
		target.style.backgroundSize = (gap * 2) + 'px auto';
	}

	/**
	 * screen area of document on canvas, clipped to canvas. ctx must have document (zoom) transform.
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @returns {object|null} keys: matrix, left, top, right, bottom; null if document is not visible
	 */
	get_screen_document_area(ctx) {
		var matrix = ctx.getTransform();
		var area = {
			matrix: matrix,
			left: Math.max(0, matrix.e),
			top: Math.max(0, matrix.f),
			right: Math.min(ctx.canvas.width, matrix.e + config.WIDTH * matrix.a),
			bottom: Math.min(ctx.canvas.height, matrix.f + config.HEIGHT * matrix.d),
		};
		if (area.right <= area.left || area.bottom <= area.top) {
			return null;
		}
		return area;
	}

	/**
	 * draws grid lines in screen pixels: 1px wide on any zoom, only visible part.
	 * Minor lines are hidden when they would be too dense.
	 */
	draw_grid(ctx) {
		if (this.grid != true) {
			return;
		}
		var area = this.get_screen_document_area(ctx);
		if (area == null) {
			return;
		}
		var MIN_GAP = 4; //screen pixels between lines
		var m = area.matrix;
		var subdivisions = this.grid_subdivisions;
		var paths = { main: new Path2D(), minor: new Path2D() };

		var add_lines = (vertical) => {
			var gap = vertical ? this.grid_size[0] : this.grid_size[1];
			var scale = vertical ? m.a : m.d;
			var offset = vertical ? m.e : m.f;
			var size = vertical ? config.WIDTH : config.HEIGHT;
			var show_minor = gap * scale >= MIN_GAP;
			var show_main = subdivisions > 0 && gap * subdivisions * scale >= MIN_GAP;
			if (show_minor == false && show_main == false) {
				return;
			}
			//only lines inside visible area
			var screen_start = vertical ? area.left : area.top;
			var screen_end = vertical ? area.right : area.bottom;
			var first = Math.max(1, Math.floor((screen_start - offset) / scale / gap));
			var last = Math.ceil((screen_end - offset) / scale / gap);
			for (var i = first; i <= last; i++) {
				var position = i * gap;
				if (position >= size) {
					break;
				}
				var main = subdivisions > 0 && i % subdivisions == 0;
				if (main ? !show_main : !show_minor) {
					continue;
				}
				//first screen pixel of document pixel, centered for crisp 1px line
				var screen = Math.floor(position * scale + offset) + 0.5;
				var path = main ? paths.main : paths.minor;
				if (vertical) {
					path.moveTo(screen, area.top);
					path.lineTo(screen, area.bottom);
				}
				else {
					path.moveTo(area.left, screen);
					path.lineTo(area.right, screen);
				}
			}
		};
		add_lines(true);
		add_lines(false);

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.lineWidth = 1;
		ctx.strokeStyle = this.grid_color;
		ctx.globalAlpha = 0.5;
		ctx.stroke(paths.minor);
		ctx.globalAlpha = 1;
		ctx.stroke(paths.main);
		ctx.restore();
	}

	/**
	 * draws guides in screen pixels: same width on any zoom.
	 */
	draw_guides(ctx){
		if(config.guides_enabled == false){
			return;
		}
		var area = this.get_screen_document_area(ctx);
		if (area == null) {
			return;
		}
		var m = area.matrix;
		var path = new Path2D();
		for (var guide of config.guides) {
			if (guide.x === 0 || guide.y === 0) {
				continue;
			}
			if (guide.y === null) {
				//vertical
				var screen = Math.floor(guide.x * m.a + m.e) + 0.5;
				path.moveTo(screen, area.top);
				path.lineTo(screen, area.bottom);
			}
			if (guide.x === null) {
				//horizontal
				var screen = Math.floor(guide.y * m.d + m.f) + 0.5;
				path.moveTo(area.left, screen);
				path.lineTo(area.right, screen);
			}
		}

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.strokeStyle = '#00b8b8';
		ctx.lineWidth = this.Tools_settings.get_setting('thick_guides') == true ? 3 : 1;
		ctx.stroke(path);
		ctx.restore();
	}
	
	/**
	 * change draw area size
	 * 
	 * @param {int} width
	 * @param {int} height
	 */
	set_size(width, height) {
		config.WIDTH = parseInt(width);
		config.HEIGHT = parseInt(height);
		this.prepare_canvas();
	}
	
	/**
	 * 
	 * @returns {object} keys: width, height
	 */
	get_visible_area_size() {
		var wrapper = document.getElementById('main_wrapper');
		var page_w = wrapper.clientWidth;
		var page_h = wrapper.clientHeight;
		
		//find visible size in pixels, but make sure its correct even if image smaller then screen
		var w = Math.min(Math.ceil(config.WIDTH * config.ZOOM), Math.ceil(page_w / config.ZOOM));
		var h = Math.min(Math.ceil(config.HEIGHT * config.ZOOM), Math.ceil(page_h / config.ZOOM));
		
		return {
			width: w,
			height: h,
		};
	}

	/**
	 * change theme or set automatically from cookie if possible
	 * 
	 * @param {string} theme_name
	 */
	change_theme(theme_name = null){
		if(theme_name == null){
			//auto detect
			var theme_cookie = this.Helper.getCookie('theme');
			if (theme_cookie) {
				theme_name = theme_cookie;
			}
			else {
				theme_name = this.Tools_settings.get_setting('theme');
			}
		}

		for(var i in config.themes){
			document.querySelector('body').classList.remove('theme-' + config.themes[i]);
		}
		document.querySelector('body').classList.add('theme-' + theme_name);
		config.need_render = true; //rulers use colors of theme
	}

	/**
	 * use bigger icons in the left tools panel (accessibility), or read the setting if not given
	 *
	 * @param {boolean|null} enabled
	 */
	set_large_tool_icons(enabled = null){
		if(enabled == null){
			enabled = this.Tools_settings.get_setting('large_tool_icons');
		}
		document.querySelector('body').classList.toggle('large_tool_icons', Boolean(enabled));
		if(this.GUI_panels.canvas_size !== undefined){
			this.GUI_panels.update_canvas();
		}
	}

	get_language() {
		return config.LANG;
	}

	get_color() {
		return config.COLOR;
	}

	get_alpha() {
		return config.ALPHA;
	}

	get_zoom() {
		return config.ZOOM;
	}

	get_transparency_support() {
		return config.TRANSPARENCY;
	}

	get_active_tool() {
		return config.TOOL;
	}

}

export default Base_gui_class;
