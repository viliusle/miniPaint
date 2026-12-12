import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import Layer_mask_class, { NO_POSITION } from './mask.js';
import { get_default_data, curve_function, compile_adjustment, count_histogram } from './../../libs/adjustments.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const TITLES = {
	levels: 'Levels',
	curves: 'Curves',
	hue_saturation: 'Hue / Saturation',
	exposure: 'Exposure',
	color_balance: 'Color Balance',
};

//select value in dialog -> channel key
const CHANNEL_TITLES = { 'RGB': 'rgb', 'Red': 'red', 'Green': 'green', 'Blue': 'blue' };
const CHANNEL_COLORS = { rgb: '#404040', red: '#e00000', green: '#00a000', blue: '#0000e0' };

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
		var histogram = null;
		var curve_editor = null;

		//new object each time: it is used to detect changes
		var get_result = () => JSON.parse(JSON.stringify(data));
		//object that has values of sliders
		var get_values = () => kind == 'levels' ? data[channel] : data;
		var draw = () => {
			if (kind == 'levels') {
				histogram.draw_canvas(document.getElementById('adjustment_histogram'), channel);
			}
			else if (kind == 'curves') {
				curve_editor.draw();
			}
		};
		var changed = () => {
			if (histogram != null) {
				histogram.update(data);
			}
			options.on_preview(get_result());
			draw();
		};

		var params = this.get_params(kind, get_values());
		params.push({ title: '', html: '<button type="button" class="button trn" id="adjustment_reset">Reset</button>' });

		var settings = {
			title: TITLES[kind],
			className: 'side_panel',
			overlay: false,
			live: true,
			params: params,
			on_load: function (params, popup) {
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
					_this.set_inputs(get_values());
					changed();
				});
				draw();
			},
			on_change: function (params) {
				if (params.channel != undefined && CHANNEL_TITLES[params.channel] != channel) {
					//other channel selected: show its values
					channel = CHANNEL_TITLES[params.channel];
					if (kind == 'levels') {
						_this.set_inputs(get_values());
					}
					draw();
					return;
				}
				var values = get_values();
				for (var name in values) {
					if (params[name] !== undefined) {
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
			return [
				channel,
				{ function: () => '<canvas id="adjustment_histogram" class="adjustment_histogram" width="256" height="100"></canvas>' },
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
		var scale = Math.min(1, 512 / Math.max(config.WIDTH, config.HEIGHT));
		var canvas = this.Base_layers.create_new_canvas(null, Math.max(1, Math.round(config.WIDTH * scale)),
			Math.max(1, Math.round(config.HEIGHT * scale)));
		var ctx = canvas.getContext('2d');
		ctx.scale(scale, scale);
		this.Base_layers.render_objects(ctx, null, below, () => ctx.save());
		return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	}

}

/**
 * Histogram that follows changes of adjustment: colors before adjustment are drawn light, result over them.
 */
class Live_histogram {

	/**
	 * @param {Uint8ClampedArray} pixels RGBA
	 */
	constructor(pixels) {
		this.pixels = pixels;
		this.before = count_histogram(pixels);
		this.after = this.before;
	}

	/**
	 * counts colors after adjustment
	 *
	 * @param {object} data
	 */
	update(data) {
		var program = compile_adjustment(data);
		this.after = program == null ? this.before : count_histogram(this.pixels, program.lut);
	}

	draw_canvas(canvas, channel) {
		var ctx = canvas.getContext('2d');
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		this.draw(ctx, channel, canvas.width, canvas.height);
	}

	draw(ctx, channel, width, height) {
		//square root: single big peak (e.g. background) does not hide everything else. Same scale for both.
		var max = Math.sqrt(Math.max(1, ...this.before[channel]));
		ctx.save();
		ctx.fillStyle = CHANNEL_COLORS[channel];
		for (var [counts, alpha] of [[this.before, 0.2], [this.after, 0.5]]) {
			ctx.globalAlpha = alpha;
			for (var i = 0; i < 256; i++) {
				var value = Math.min(1, Math.sqrt(counts[channel][i]) / max) * height;
				ctx.fillRect(i * width / 256, height - value, width / 256, value);
			}
		}
		ctx.restore();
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
