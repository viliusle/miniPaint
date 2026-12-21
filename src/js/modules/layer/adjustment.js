import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import Layer_mask_class, { NO_POSITION } from './mask.js';
import { get_default_data, curve_function, get_auto_levels, compile_adjustment, apply_adjustment, HUE_RANGES,
	hue_range_weight } from './../../libs/adjustments.js';
import { rgb_to_hsl, hsl_to_rgb } from './../../libs/hsl.js';
import { Live_histogram, CHANNEL_TITLES, CHANNEL_COLORS } from './../../libs/live-histogram.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const TITLES = {
	levels: 'Levels',
	curves: 'Curves',
	hue_saturation: 'Hue / Saturation',
	exposure: 'Exposure',
	color_balance: 'Color Balance',
};

//select value in Hue / Saturation dialog -> color range key
const RANGE_TITLES = { 'Master': 'master', 'Reds': 'reds', 'Yellows': 'yellows', 'Greens': 'greens', 'Cyans': 'cyans',
	'Blues': 'blues', 'Magentas': 'magentas' };

//eyedroppers of Levels dialog
const LEVELS_PICKERS = { black: 'Black point', gray: 'Gray point', white: 'White point' };

//canvas events that are not passed to tools while color is picked from canvas
const PICK_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend'];

//curve editor: canvas size is 256 + padding on each side
const CURVE_PADDING = 8;
const CURVE_SIZE = 256 + CURVE_PADDING * 2;
const POINT_DISTANCE = 10;

/**
 * Layer > Adjustment Layer: layers that change colors of everything below them, without changing pixels (see
 * libs/adjustments.js). Dialog shows result on canvas while values are changed.
 */
class Layer_adjustment_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.Layer_mask = new Layer_mask_class();
	}

	levels() {
		return this.add('levels');
	}

	curves() {
		return this.add('curves');
	}

	hue_saturation() {
		return this.add('hue_saturation');
	}

	exposure() {
		return this.add('exposure');
	}

	color_balance() {
		return this.add('color_balance');
	}

	/**
	 * Adds adjustment layer above active layer and opens its settings. If something is selected, layer gets mask
	 * from selection.
	 *
	 * @param {string} kind
	 */
	async add(kind) {
		var settings = {
			type: 'adjustment',
			name: TITLES[kind] + ' #' + this.Base_layers.auto_increment,
			data: get_default_data(kind),
			color: null,
			...NO_POSITION,
		};
		Object.assign(settings, this.Base_layers.get_position_above(config.layer));
		var actions = [];
		if (app.Selection.has_selection()) {
			Object.assign(settings, this.Layer_mask.create_layer_mask(settings, false).settings);
			actions.push(new app.Actions.Set_selection_mask_action(null));
		}
		actions.unshift(new app.Actions.Insert_layer_action(settings));

		var result = await app.State.do_action(
			new app.Actions.Bundle_action('new_adjustment_layer', 'New Adjustment Layer', actions)
		);
		if (result.status == 'completed') {
			this.show_dialog(config.layer, true);
		}
	}

	/**
	 * returns active layer if it is adjustment layer, shows error otherwise
	 */
	get_layer() {
		if (!this.Base_layers.is_adjustment(config.layer)) {
			alertify.error('Active layer is not adjustment layer.');
			return null;
		}
		return config.layer;
	}

	/**
	 * opens settings of active adjustment layer
	 */
	edit() {
		var layer = this.get_layer();
		if (layer != null) {
			this.show_dialog(layer, false);
		}
	}

	/**
	 * switches between changing all layers below and only the nearest layer below
	 */
	clip() {
		var layer = this.get_layer();
		if (layer == null) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('clip_adjustment_layer', 'Clip Adjustment Layer', [
				new app.Actions.Refresh_layers_gui_action('undo'),
				new app.Actions.Update_layer_action(layer.id, {
					composition: layer.composition === 'source-atop' ? 'source-over' : 'source-atop',
				}),
				new app.Actions.Refresh_layers_gui_action('do'),
			])
		);
	}

	/**
	 * settings of adjustment layer
	 *
	 * @param {object} layer
	 * @param {boolean} is_new layer was just added: changes belong to same history step, cancel removes layer
	 */
	show_dialog(layer, is_new) {
		var layer_id = layer.id;
		var original = layer.data;

		var find_layer = () => config.layers.find((item) => item.id == layer_id && item.type == 'adjustment');
		var restore = () => {
			var target = find_layer();
			if (target != null) {
				target.data = original;
				config.need_render = true;
			}
			return target;
		};

		this.open_dialog({
			data: original,
			get_pixels: () => this.get_pixels_below(find_layer()),
			pick_color: (x, y) => {
				var target = find_layer();
				return target != null ? this.get_color_below(target, x, y) : null;
			},
			//shows data on canvas, not undoable
			on_preview: function (data) {
				var target = find_layer();
				if (target != null) {
					target.data = data;
					config.need_render = true;
				}
			},
			on_finish: function (data) {
				if (restore() == null || JSON.stringify(original) == JSON.stringify(data)) {
					return;
				}
				app.State.do_action(
					new app.Actions.Bundle_action('edit_adjustment_layer', 'Edit Adjustment Layer', [
						new app.Actions.Update_layer_action(layer_id, { data: data }),
					]),
					is_new ? { merge_with_history: 'new_adjustment_layer' } : {}
				);
			},
			on_cancel: function () {
				if (restore() == null || !is_new) {
					return;
				}
				var State = app.State;
				var last = State.action_history[State.action_history.length - 1];
				if (last && last.action_id == 'new_adjustment_layer' && !State.can_redo()) {
					State.scrap_last_action();
				}
				else {
					//something else was done while dialog was open
					State.do_action(new app.Actions.Delete_layer_action(layer_id));
				}
			},
			//replaced by other dialog
			on_abort: restore,
		});
	}

	/**
	 * Opens dialog with values of adjustment. Also used for changing pixels directly (modules/image/adjust.js).
	 *
	 * @param {object} options
	 * @param {object} options.data adjustment data, not changed
	 * @param {function} options.get_pixels returns RGBA array of colors that are adjusted, for histogram. Can be a
	 *     smaller image.
	 * @param {function} options.pick_color (x, y) in document -> [r, g, b] color that is adjusted there, or null
	 * @param {function} options.on_preview called with new data object after each change
	 * @param {function} options.on_finish called with new data object
	 * @param {function} options.on_cancel
	 * @param {function} options.on_abort dialog was closed without Ok or Cancel
	 */
	open_dialog(options) {
		var _this = this;
		var kind = options.data.kind;
		var finished = false;
		//changed copy, channels are edited separately
		var data = JSON.parse(JSON.stringify(options.data));
		var channel = 'rgb';
		var range = 'master';
		var preview = true;
		var histogram = null;
		var curve_editor = null;
		var picker = new Canvas_picker();
		var popup_el = null;

		//new object each time: it is used to detect changes
		var get_result = () => JSON.parse(JSON.stringify(data));
		//object that has values of sliders
		var get_values = () => {
			if (kind == 'levels') {
				return data[channel];
			}
			if (kind == 'hue_saturation' && range != 'master') {
				return data[range];
			}
			return data;
		};
		var draw = () => {
			if (kind == 'levels') {
				histogram.draw_canvas(popup_el.querySelector('#adjustment_histogram'), channel);
			}
			else if (kind == 'curves') {
				curve_editor.draw();
			}
			else if (kind == 'hue_saturation') {
				draw_hue_bar(popup_el.querySelector('#adjustment_hue_bar'), data, range);
			}
		};
		var changed = () => {
			if (histogram != null) {
				histogram.update(data);
			}
			if (preview) {
				options.on_preview(get_result());
			}
			draw();
		};
		//shows values of other channel or color range
		var select = (name, value) => {
			if (name == 'range') {
				range = value;
			}
			else {
				channel = value;
			}
			var input = popup_el.querySelector('#pop_data_' + name);
			var titles = name == 'range' ? RANGE_TITLES : CHANNEL_TITLES;
			input.value = Object.keys(titles).find((title) => titles[title] == value);
			_this.set_inputs(get_values());
			draw();
		};
		var update_range_input = () => {
			if (kind != 'hue_saturation') {
				return;
			}
			//color ranges are not used with colorize
			if (data.colorize && range != 'master') {
				select('range', 'master');
			}
			popup_el.querySelector('#pop_data_range').disabled = data.colorize === true;
		};
		//eyedropper buttons
		var set_picking = (mode) => {
			for (var button of popup_el.querySelectorAll('.adjustment_pick')) {
				button.classList.toggle('active', button.dataset.pick === mode);
			}
			if (mode == null) {
				picker.stop();
				return;
			}
			picker.start((x, y) => {
				var color = options.pick_color(x, y);
				if (color == null) {
					return;
				}
				if (kind == 'levels') {
					set_level_point(data, mode, color);
					_this.set_inputs(get_values());
					changed();
				}
				else if (kind == 'hue_saturation') {
					var [hue, saturation] = rgb_to_hsl(color[0] / 255, color[1] / 255, color[2] / 255);
					if (saturation < 0.05 || Math.max(...color) - Math.min(...color) < 8) {
						alertify.message('This color is gray, it has no hue.');
						return;
					}
					if (data.colorize) {
						alertify.message('Color ranges are not used with Colorize.');
						return;
					}
					select('range', HUE_RANGES[Math.round(hue * 6) % 6]);
				}
			});
		};

		var params = this.get_params(kind, get_values());
		params.push({ name: 'preview', title: 'Preview:', value: true });
		params.push({ title: '', html: '<button type="button" class="button trn" id="adjustment_reset">Reset</button>' });

		var settings = {
			title: TITLES[kind],
			className: 'side_panel',
			overlay: false,
			live: true,
			params: params,
			on_load: function (params, popup) {
				popup_el = popup.el;
				if (kind == 'levels' || kind == 'curves') {
					histogram = new Live_histogram(options.get_pixels());
					histogram.update(data);
				}
				if (kind == 'curves') {
					curve_editor = new Curve_editor(popup.el.querySelector('#adjustment_curve'),
						popup.el.querySelector('#adjustment_info'), {
							get_channel: () => channel,
							get_data: () => data,
							draw_histogram: (ctx) => histogram.draw(ctx, channel, 256, 256),
							on_change: changed,
						});
				}
				popup.el.querySelector('#adjustment_reset').addEventListener('click', () => {
					data = get_default_data(kind);
					_this.set_inputs(data);
					_this.set_inputs(get_values());
					update_range_input();
					changed();
				});
				var auto = popup.el.querySelector('#adjustment_auto');
				if (auto != null) {
					auto.addEventListener('click', () => {
						data = get_auto_levels(histogram.before);
						_this.set_inputs(get_values());
						changed();
					});
				}
				for (let button of popup.el.querySelectorAll('.adjustment_pick')) {
					button.addEventListener('click', () => {
						set_picking(button.classList.contains('active') ? null : button.dataset.pick);
					});
				}
				update_range_input();
				draw();
			},
			on_change: function (params) {
				if (params.channel != undefined && CHANNEL_TITLES[params.channel] != channel) {
					//other channel selected: show its values
					select('channel', CHANNEL_TITLES[params.channel]);
					return;
				}
				if (params.range != undefined && RANGE_TITLES[params.range] != range) {
					select('range', RANGE_TITLES[params.range]);
					return;
				}
				if (params.preview !== undefined && params.preview !== preview) {
					//without adjustment
					preview = params.preview;
					options.on_preview(preview ? get_result() : get_default_data(kind));
					return;
				}
				if (kind == 'hue_saturation' && params.colorize !== undefined && params.colorize !== data.colorize) {
					data.colorize = params.colorize;
					update_range_input();
				}
				var values = get_values();
				for (var name in values) {
					if (params[name] !== undefined && name != 'colorize') {
						values[name] = params[name];
					}
				}
				changed();
			},
			on_finish: function () {
				finished = true;
				options.on_finish(get_result());
			},
			on_cancel: function () {
				finished = true;
				options.on_cancel();
			},
			on_close: function () {
				picker.stop();
				if (!finished) {
					options.on_abort();
				}
			},
		};
		this.POP.show(settings);
	}

	/**
	 * returns dialog parameters
	 *
	 * @param {string} kind
	 * @param {object} values
	 * @returns {object[]}
	 */
	get_params(kind, values) {
		var range = (name, title, min, max, step) => ({
			name: name, title: title + ':', value: values[name], range: [min, max], step: step || 1,
		});
		var channel = { name: 'channel', title: 'Channel:', type: 'select', value: 'RGB', values: Object.keys(CHANNEL_TITLES) };

		if (kind == 'levels') {
			var buttons = '<button type="button" class="button trn" id="adjustment_auto">Auto</button>';
			for (var mode in LEVELS_PICKERS) {
				buttons += ' <button type="button" class="button trn adjustment_pick" data-pick="' + mode + '">'
					+ LEVELS_PICKERS[mode] + '</button>';
			}
			return [
				channel,
				{ function: () => '<canvas id="adjustment_histogram" class="adjustment_histogram" width="256" height="100"></canvas>' },
				{ title: '', html: buttons },
				range('in_black', 'Input black', 0, 253),
				range('gamma', 'Gamma', 0.1, 5, 0.01),
				range('in_white', 'Input white', 2, 255),
				range('out_black', 'Output black', 0, 255),
				range('out_white', 'Output white', 0, 255),
			];
		}
		if (kind == 'curves') {
			return [
				channel,
				{ function: () => '<canvas id="adjustment_curve" class="adjustment_curve" width="' + CURVE_SIZE
					+ '" height="' + CURVE_SIZE + '"></canvas><div id="adjustment_info" class="adjustment_info"></div>'
					+ '<div class="trn">Click to add point, double click to remove it.</div>' },
			];
		}
		if (kind == 'hue_saturation') {
			return [
				{ name: 'range', title: 'Range:', type: 'select', value: 'Master', values: Object.keys(RANGE_TITLES) },
				{ function: () => '<canvas id="adjustment_hue_bar" class="adjustment_hue_bar" width="256" height="26"></canvas>' },
				{ title: '', html: '<button type="button" class="button trn adjustment_pick" data-pick="range">Pick range</button>' },
				range('hue', 'Hue', -180, 180),
				range('saturation', 'Saturation', -100, 100),
				range('lightness', 'Lightness', -100, 100),
				{ name: 'colorize', title: 'Colorize:', value: values.colorize },
			];
		}
		if (kind == 'exposure') {
			return [
				range('exposure', 'Exposure', -5, 5, 0.05),
				range('offset', 'Offset', -0.5, 0.5, 0.005),
				range('gamma', 'Gamma', 0.1, 5, 0.01),
			];
		}
		//color balance
		var params = [];
		for (var [tone, title] of [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights']]) {
			params.push({ title: title, html: '' });
			params.push(range(tone + '_red', 'Cyan - Red', -100, 100));
			params.push(range(tone + '_green', 'Magenta - Green', -100, 100));
			params.push(range(tone + '_blue', 'Yellow - Blue', -100, 100));
		}
		params.push({ name: 'preserve_luminosity', title: 'Preserve luminosity:', value: values.preserve_luminosity });
		return params;
	}

	/**
	 * sets values of dialog inputs
	 */
	set_inputs(values) {
		for (var name in values) {
			var input = this.POP.el.querySelector('#pop_data_' + name);
			if (input == null) {
				continue;
			}
			if (input.type == 'checkbox') {
				input.checked = values[name];
				continue;
			}
			input.value = values[name];
			var value_cell = input.parentNode.nextElementSibling;
			if (value_cell != null) {
				value_cell.innerHTML = values[name];
			}
		}
	}

	/**
	 * returns colors that adjustment layer changes: layers below it, in smaller size
	 *
	 * @param {object} layer
	 * @returns {Uint8ClampedArray} RGBA
	 */
	get_pixels_below(layer) {
		var scale = Math.min(1, 512 / Math.max(config.WIDTH, config.HEIGHT));
		var canvas = this.Base_layers.create_new_canvas(null, Math.max(1, Math.round(config.WIDTH * scale)),
			Math.max(1, Math.round(config.HEIGHT * scale)));
		var ctx = canvas.getContext('2d');
		ctx.scale(scale, scale);
		this.Base_layers.render_objects(ctx, null, this.get_adjusted_layers(layer), () => ctx.save());
		return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	}

	/**
	 * returns color that adjustment layer changes at this place of document
	 *
	 * @param {object} layer
	 * @param {number} x
	 * @param {number} y
	 * @returns {int[]|null} [r, g, b], null if transparent
	 */
	get_color_below(layer, x, y) {
		var canvas = this.Base_layers.create_new_canvas(null, 1, 1);
		var ctx = canvas.getContext('2d');
		ctx.translate(-Math.floor(x), -Math.floor(y));
		this.Base_layers.render_objects(ctx, null, this.get_adjusted_layers(layer), () => ctx.save());
		var pixel = ctx.getImageData(0, 0, 1, 1).data;
		return pixel[3] == 0 ? null : [pixel[0], pixel[1], pixel[2]];
	}

	/**
	 * returns layers that adjustment layer changes
	 */
	get_adjusted_layers(layer) {
		var below = this.Base_layers.get_layers_below(layer);
		if (layer.composition === 'source-atop') {
			//only layer it is clipped to
			var siblings = this.Base_layers.get_siblings(layer);
			siblings = siblings.slice(siblings.indexOf(layer) + 1);
			var base = siblings.findIndex((item) => item.composition !== 'source-atop');
			below = siblings.slice(0, base + 1);
			if (base != -1) {
				below.push(...this.Base_layers.get_group_layers(siblings[base]));
			}
		}
		return below;
	}

}

/**
 * Levels eyedropper: changes levels of red, green and blue channels, so that color becomes black, white or neutral gray.
 * Levels of RGB channel do not change.
 *
 * @param {object} data levels data, changed in place
 * @param {string} mode black, gray or white
 * @param {int[]} color [r, g, b]
 */
export function set_level_point(data, mode, color) {
	var channels = ['red', 'green', 'blue'];
	if (mode == 'black') {
		channels.forEach((name, i) => {
			data[name].in_black = Math.max(0, Math.min(color[i], data[name].in_white - 2, 253));
		});
		return;
	}
	if (mode == 'white') {
		channels.forEach((name, i) => {
			data[name].in_white = Math.min(255, Math.max(color[i], data[name].in_black + 2, 2));
		});
		return;
	}
	//gray: gamma of each channel is changed, so that all channels get same value, with same luminosity
	var get_input = (values, value) => (value - values.in_black) / (values.in_white - values.in_black);
	var get_output = (values, value) => {
		var t = Math.min(1, Math.max(0, get_input(values, value)));
		return values.out_black + Math.pow(t, 1 / values.gamma) * (values.out_white - values.out_black);
	};
	var outputs = channels.map((name, i) => get_output(data[name], color[i]));
	var target = 0.3 * outputs[0] + 0.59 * outputs[1] + 0.11 * outputs[2];
	channels.forEach((name, i) => {
		var values = data[name];
		var t = get_input(values, color[i]);
		var u = (target - values.out_black) / (values.out_white - values.out_black);
		if (!(t > 0 && t < 1 && u > 0 && u < 1)) {
			//black or white in this channel, gamma does not change it
			return;
		}
		var gamma = Math.log(t) / Math.log(u);
		values.gamma = Math.round(Math.min(5, Math.max(0.1, gamma)) * 100) / 100;
	});
}

/**
 * Hue / Saturation dialog: hues before (top) and after adjustment (bottom), with strength of selected range between them
 *
 * @param {HTMLCanvasElement} canvas
 * @param {object} data
 * @param {string} range key of color range, or master
 */
function draw_hue_bar(canvas, data, range) {
	var ctx = canvas.getContext('2d');
	var width = canvas.width;
	var image = ctx.createImageData(width, 1);
	for (var x = 0; x < width; x++) {
		var color = hsl_to_rgb(x / width, 1, 0.5);
		image.data.set([color[0] * 255, color[1] * 255, color[2] * 255, 255], x * 4);
	}
	var adjusted = new ImageData(new Uint8ClampedArray(image.data), width, 1);
	var program = compile_adjustment(data);
	if (program != null) {
		apply_adjustment(adjusted.data, program);
	}
	ctx.clearRect(0, 0, width, canvas.height);
	for (var y = 0; y < 10; y++) {
		ctx.putImageData(image, 0, y);
		ctx.putImageData(adjusted, 0, canvas.height - 1 - y);
	}
	var index = HUE_RANGES.indexOf(range);
	ctx.fillStyle = '#808080';
	for (var x = 0; x < width; x++) {
		var weight = index == -1 || data.colorize ? 1 : hue_range_weight(x / width, index);
		ctx.globalAlpha = weight;
		ctx.fillRect(x, 11, 1, 4);
	}
	ctx.globalAlpha = 1;
}

/**
 * Lets user click on canvas to pick a color, tools do not get these clicks
 */
class Canvas_picker {

	constructor() {
		this.callback = null;
		this.handler = (event) => this.on_event(event);
	}

	/**
	 * @param {function} callback called with (x, y) in document
	 */
	start(callback) {
		this.stop();
		this.callback = callback;
		for (var type of PICK_EVENTS) {
			window.addEventListener(type, this.handler, { capture: true, passive: false });
		}
		document.body.classList.add('picking_color');
	}

	stop() {
		if (this.callback == null) {
			return;
		}
		this.callback = null;
		for (var type of PICK_EVENTS) {
			window.removeEventListener(type, this.handler, { capture: true });
		}
		document.body.classList.remove('picking_color');
	}

	on_event(event) {
		var target = event.target;
		if (target == null || (target.id != 'canvas_minipaint' && target.id != 'main_wrapper')) {
			return;
		}
		event.stopImmediatePropagation();
		event.preventDefault();
		if (event.type != 'pointerdown' || event.button != 0) {
			return;
		}
		var canvas = document.getElementById('canvas_minipaint');
		var rect = canvas.getBoundingClientRect();
		var point = app.Layers.get_world_coords(event.clientX - rect.left - canvas.clientLeft, event.clientY - rect.top - canvas.clientTop);
		if (point.x < 0 || point.y < 0 || point.x >= config.WIDTH || point.y >= config.HEIGHT) {
			return;
		}
		this.callback(point.x, point.y);
	}

}

/**
 * curve on canvas: click adds point, drag moves it, double click removes it
 */
class Curve_editor {

	/**
	 * @param {HTMLCanvasElement} canvas
	 * @param {HTMLElement} info shows values of point
	 * @param {object} options
	 * @param {function} options.get_channel
	 * @param {function} options.get_data adjustment data, points of channel are changed in place
	 * @param {function} options.draw_histogram
	 * @param {function} options.on_change
	 */
	constructor(canvas, info, options) {
		this.canvas = canvas;
		this.info = info;
		this.options = options;
		this.dragged = null; //point

		canvas.addEventListener('pointerdown', (event) => this.pointerdown(event));
		canvas.addEventListener('pointermove', (event) => this.pointermove(event));
		canvas.addEventListener('pointerup', () => this.pointerup());
		canvas.addEventListener('pointercancel', () => this.pointerup());
		canvas.addEventListener('dblclick', (event) => this.remove(event));
	}

	get_points() {
		return this.options.get_data()[this.options.get_channel()];
	}

	/**
	 * returns mouse position as curve values (not limited to 0-255)
	 */
	get_position(event) {
		var rect = this.canvas.getBoundingClientRect();
		var x = (event.clientX - rect.left - this.canvas.clientLeft) * CURVE_SIZE / this.canvas.clientWidth;
		var y = (event.clientY - rect.top - this.canvas.clientTop) * CURVE_SIZE / this.canvas.clientHeight;
		return [Math.round(x - CURVE_PADDING), Math.round(255 - (y - CURVE_PADDING))];
	}

	find_point(position) {
		var nearest = null;
		var min_distance = POINT_DISTANCE;
		for (var point of this.get_points()) {
			var distance = Math.hypot(point[0] - position[0], point[1] - position[1]);
			if (distance <= min_distance) {
				min_distance = distance;
				nearest = point;
			}
		}
		return nearest;
	}

	pointerdown(event) {
		if (event.button != 0) {
			return;
		}
		event.preventDefault();
		var position = this.get_position(event);
		var points = this.get_points();
		var point = this.find_point(position);
		if (point == null) {
			var x = Math.min(255, Math.max(0, position[0]));
			if (points.some((item) => item[0] == x)) {
				return;
			}
			point = [x, Math.min(255, Math.max(0, position[1]))];
			points.push(point);
			points.sort((a, b) => a[0] - b[0]);
			this.options.on_change();
		}
		this.dragged = point;
		this.canvas.setPointerCapture(event.pointerId);
		this.draw();
	}

	pointermove(event) {
		if (this.dragged == null) {
			return;
		}
		var position = this.get_position(event);
		var points = this.get_points();
		var index = points.indexOf(this.dragged);
		//point stays between its neighbours
		var min = index > 0 ? points[index - 1][0] + 1 : 0;
		var max = index < points.length - 1 ? points[index + 1][0] - 1 : 255;
		this.dragged[0] = Math.min(max, Math.max(min, position[0]));
		this.dragged[1] = Math.min(255, Math.max(0, position[1]));
		this.options.on_change();
		this.draw();
	}

	pointerup() {
		this.dragged = null;
		this.draw();
	}

	remove(event) {
		var points = this.get_points();
		var point = this.find_point(this.get_position(event));
		if (point == null || points.length <= 2) {
			return;
		}
		points.splice(points.indexOf(point), 1);
		this.options.on_change();
		this.draw();
	}

	draw() {
		var ctx = this.canvas.getContext('2d');
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, CURVE_SIZE, CURVE_SIZE);
		ctx.translate(CURVE_PADDING, CURVE_PADDING);

		this.options.draw_histogram(ctx);

		//grid and diagonal
		ctx.strokeStyle = '#c0c0c0';
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (var i = 0; i <= 4; i++) {
			ctx.moveTo(i * 64 + 0.5, 0);
			ctx.lineTo(i * 64 + 0.5, 256);
			ctx.moveTo(0, i * 64 + 0.5);
			ctx.lineTo(256, i * 64 + 0.5);
		}
		ctx.moveTo(0, 256);
		ctx.lineTo(256, 0);
		ctx.stroke();

		//curve
		var points = this.get_points();
		var curve = curve_function(points);
		ctx.strokeStyle = CHANNEL_COLORS[this.options.get_channel()];
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		for (var x = 0; x <= 255; x++) {
			ctx.lineTo(x + 0.5, 255.5 - curve(x / 255) * 255);
		}
		ctx.stroke();

		for (var point of points) {
			ctx.beginPath();
			ctx.arc(point[0] + 0.5, 255.5 - point[1], 4, 0, Math.PI * 2);
			ctx.fillStyle = point === this.dragged ? '#000000' : '#ffffff';
			ctx.strokeStyle = '#000000';
			ctx.fill();
			ctx.stroke();
		}
		this.info.textContent = this.dragged != null ? this.dragged[0] + ' → ' + this.dragged[1] : '';
	}

}

export default Layer_adjustment_class;
