import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import Layer_mask_class, { NO_POSITION } from './mask.js';
import { get_default_data, curve_function, get_auto_levels, compile_adjustment, apply_adjustment, HUE_RANGES,
	hue_range_weight, get_gradient_colors, get_valid_stops, parse_hex } from './../../libs/adjustments.js';
import { parse_cube } from './../../libs/cube-lut.js';
import { rgb_to_hsl, hsl_to_rgb } from './../../libs/hsl.js';
import { Live_histogram, CHANNEL_TITLES, CHANNEL_COLORS } from './../../libs/live-histogram.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const TITLES = {
	levels: 'Levels',
	curves: 'Curves',
	hue_saturation: 'Hue / Saturation',
	exposure: 'Exposure',
	color_balance: 'Color Balance',
	brightness_contrast: 'Brightness / Contrast',
	vibrance: 'Vibrance',
	black_white: 'Black and White',
	channel_mixer: 'Channel Mixer',
	selective_color: 'Selective Color',
	gradient_map: 'Gradient Map',
	color_lookup: 'Color Lookup (LUT)',
};

//select value in Hue / Saturation dialog -> color range key
const RANGE_TITLES = { 'Master': 'master', 'Reds': 'reds', 'Yellows': 'yellows', 'Greens': 'greens', 'Cyans': 'cyans',
	'Blues': 'blues', 'Magentas': 'magentas' };

const INK_TITLES = { 'Reds': 'reds', 'Yellows': 'yellows', 'Greens': 'greens', 'Cyans': 'cyans', 'Blues': 'blues',
	'Magentas': 'magentas', 'Whites': 'whites', 'Neutrals': 'neutrals', 'Blacks': 'blacks' };
const OUTPUT_TITLES = { 'Red': 'red', 'Green': 'green', 'Blue': 'blue', 'Gray': 'gray' };

//Kinds with several groups of same sliders. name: select that switches between them, titles: value of select -> key of
//data with values of sliders ('master' - data itself). First one is selected when dialog is opened.
const SECTIONS = {
	levels: { name: 'channel', titles: CHANNEL_TITLES },
	curves: { name: 'channel', titles: CHANNEL_TITLES },
	hue_saturation: { name: 'range', titles: RANGE_TITLES },
	channel_mixer: { name: 'output', titles: OUTPUT_TITLES },
	selective_color: { name: 'range', titles: INK_TITLES },
};

//checkboxes that belong to data itself, not to selected section
const FLAGS = ['colorize', 'monochrome', 'absolute'];

//eyedroppers of Levels dialog
const LEVELS_PICKERS = { black: 'Black point', gray: 'Gray point', white: 'White point' };

//canvas events that are not passed to tools while color is picked from canvas
const PICK_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend'];

//curve editor: canvas size is 256 + padding on each side
const CURVE_PADDING = 8;
const CURVE_SIZE = 256 + CURVE_PADDING * 2;
const POINT_DISTANCE = 10;

//gradient editor: gradient is 256 px wide, with padding on each side, markers of colors are below it
const GRADIENT_HEIGHT = 24;
const GRADIENT_MARKER = 14;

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

	levels(parameter, params) {
		return this.add('levels', params);
	}

	curves(parameter, params) {
		return this.add('curves', params);
	}

	hue_saturation(parameter, params) {
		return this.add('hue_saturation', params);
	}

	exposure(parameter, params) {
		return this.add('exposure', params);
	}

	color_balance(parameter, params) {
		return this.add('color_balance', params);
	}

	brightness_contrast(parameter, params) {
		return this.add('brightness_contrast', params);
	}

	vibrance(parameter, params) {
		return this.add('vibrance', params);
	}

	black_white(parameter, params) {
		return this.add('black_white', params);
	}

	channel_mixer(parameter, params) {
		return this.add('channel_mixer', params);
	}

	selective_color(parameter, params) {
		return this.add('selective_color', params);
	}

	gradient_map(parameter, params) {
		return this.add('gradient_map', params);
	}

	color_lookup(parameter, params) {
		return this.add('color_lookup', params);
	}

	/**
	 * Adds adjustment layer above active layer and opens its settings. If something is selected, layer gets mask
	 * from selection.
	 *
	 * @param {string} kind
	 * @param {object} [params] values of recorded action, then dialog is not shown
	 * @param {object} [params.data]
	 * @returns {Promise<object>} result of State.do_action()
	 */
	async add(kind, params) {
		//layer is added first, dialog is shown later
		var show_dialog = app.Recorder.keep_command((layer) => this.show_dialog(layer, true));
		var settings = {
			type: 'adjustment',
			name: TITLES[kind] + ' #' + this.Base_layers.auto_increment,
			data: params?.data ? JSON.parse(JSON.stringify(params.data)) : get_default_data(kind),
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
		if (result.status == 'completed' && !app.Recorder.is_playing()) {
			show_dialog(config.layer);
		}
		return result;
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
				if (data.kind != original.kind) {
					//recorded action
					alertify.error('Active layer is other type of adjustment layer.');
					return;
				}
				return app.State.do_action(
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
	 * @param {function} options.on_finish called with new data object, returns result of State.do_action()
	 * @param {function} options.on_cancel
	 * @param {function} options.on_abort dialog was closed without Ok or Cancel
	 */
	open_dialog(options) {
		var _this = this;
		var kind = options.data.kind;
		var finished = false;
		//changed copy, channels are edited separately
		var data = JSON.parse(JSON.stringify(options.data));
		//old data can be without some values
		for (var [key, value] of Object.entries(get_default_data(kind))) {
			if (data[key] === undefined) {
				data[key] = value;
			}
		}
		if (kind == 'gradient_map') {
			data.stops = get_valid_stops(data.stops);
		}
		var sections = SECTIONS[kind] || null;
		var section = sections != null ? Object.values(sections.titles)[0] : 'master';
		var preview = true;
		var histogram = null;
		var curve_editor = null;
		var gradient_editor = null;
		var picker = new Canvas_picker();
		var popup_el = null;

		//new object each time: it is used to detect changes
		var get_result = () => JSON.parse(JSON.stringify(data));
		//object that has values of sliders
		var get_values = () => section == 'master' ? data : data[section];
		var draw = () => {
			if (kind == 'levels') {
				histogram.draw_canvas(popup_el.querySelector('#adjustment_histogram'), section);
			}
			else if (kind == 'curves') {
				curve_editor.draw();
			}
			else if (kind == 'hue_saturation') {
				draw_hue_bar(popup_el.querySelector('#adjustment_hue_bar'), data, section);
			}
			else if (kind == 'gradient_map') {
				gradient_editor.draw();
			}
			else if (kind == 'color_lookup') {
				//name is from file
				popup_el.querySelector('#adjustment_lut_name').textContent = data.name;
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
		var select = (value) => {
			section = value;
			popup_el.querySelector('#pop_data_' + sections.name).value = Object.keys(sections.titles)
				.find((title) => sections.titles[title] == value);
			_this.set_inputs(get_values());
			draw();
		};
		var update_section_input = () => {
			if (kind == 'hue_saturation') {
				//color ranges are not used with colorize
				if (data.colorize && section != 'master') {
					select('master');
				}
				popup_el.querySelector('#pop_data_range').disabled = data.colorize === true;
			}
			else if (kind == 'channel_mixer') {
				//gray is the only output of monochrome, and is not used without it
				if (data.monochrome != (section == 'gray')) {
					select(data.monochrome ? 'gray' : 'red');
				}
				var input = popup_el.querySelector('#pop_data_output');
				input.disabled = data.monochrome === true;
				input.querySelector('option[value="Gray"]').hidden = data.monochrome !== true;
			}
		};
		var load_lut = async (file) => {
			try {
				var lut = parse_cube(await file.text());
			}
			catch {
				alertify.error('LUT file could not be read. Only .cube files are supported.');
				return;
			}
			if (finished || !popup_el.isConnected) {
				return;
			}
			Object.assign(data, lut, { name: file.name.replace(/\.cube$/i, '') });
			changed();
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
					select(HUE_RANGES[Math.round(hue * 6) % 6]);
				}
			});
		};

		var params = this.get_params(kind, get_values(), data);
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
							get_channel: () => section,
							get_data: () => data,
							draw_histogram: (ctx) => histogram.draw(ctx, section, 256, 256),
							on_change: changed,
						});
				}
				if (kind == 'gradient_map') {
					gradient_editor = new Gradient_editor(popup.el.querySelector('#adjustment_gradient'), {
						get_stops: () => data.stops,
						on_select: (color) => _this.set_inputs({ stop_color: color }),
						on_change: changed,
					});
				}
				if (kind == 'color_lookup') {
					var file_input = popup.el.querySelector('#adjustment_lut_file');
					popup.el.querySelector('#adjustment_lut_load').addEventListener('click', () => file_input.click());
					file_input.addEventListener('change', () => {
						if (file_input.files.length > 0) {
							load_lut(file_input.files[0]);
						}
						//same file can be selected again
						file_input.value = '';
					});
				}
				popup.el.querySelector('#adjustment_reset').addEventListener('click', () => {
					data = get_default_data(kind);
					_this.set_inputs(data);
					_this.set_inputs(get_values());
					update_section_input();
					if (gradient_editor != null) {
						gradient_editor.select(0);
					}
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
				update_section_input();
				draw();
			},
			on_change: function (params) {
				if (sections != null && sections.titles[params[sections.name]] != section) {
					//other channel or range selected: show its values
					select(sections.titles[params[sections.name]]);
					return;
				}
				if (params.preview !== undefined && params.preview !== preview) {
					//without adjustment
					preview = params.preview;
					//default curves change nothing
					options.on_preview(preview ? get_result() : get_default_data('curves'));
					return;
				}
				var old_section = section;
				for (var flag of FLAGS) {
					if (data[flag] !== undefined && params[flag] !== undefined && params[flag] !== data[flag]) {
						data[flag] = params[flag];
						update_section_input();
					}
				}
				if (section != old_section) {
					//params are values of other section
					changed();
					return;
				}
				var values = get_values();
				for (var name in values) {
					if (params[name] !== undefined && !FLAGS.includes(name)) {
						values[name] = params[name];
					}
				}
				if (gradient_editor != null) {
					gradient_editor.set_color(params.stop_color);
				}
				changed();
			},
			on_finish: function (params) {
				finished = true;
				if (params.data !== undefined) {
					//recorded action, dialog was not shown
					data = params.data;
				}
				return options.on_finish(get_result());
			},
			on_record: () => ({ data: get_result() }),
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
	 * @param {object} values values of sliders, of first section
	 * @param {object} data all values
	 * @returns {object[]}
	 */
	get_params(kind, values, data) {
		//values can be from any file and are written into HTML
		var range = (name, title, min, max, step) => ({
			name: name, title: title + ':', value: Number(values[name]) || 0, range: [min, max], step: step || 1,
		});
		var checkbox = (name, title) => ({ name: name, title: title + ':', value: data[name] === true });
		var color = (name, title, value) => ({ name: name, title: title + ':', type: 'color', value: to_hex(value) });
		var get_section_select = (title) => {
			var titles = Object.keys(SECTIONS[kind].titles);
			return { name: SECTIONS[kind].name, title: title + ':', type: 'select', value: titles[0], values: titles };
		};
		var channel = SECTIONS[kind] && SECTIONS[kind].name == 'channel' ? get_section_select('Channel') : null;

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
				get_section_select('Range'),
				{ function: () => '<canvas id="adjustment_hue_bar" class="adjustment_hue_bar" width="256" height="26"></canvas>' },
				{ title: '', html: '<button type="button" class="button trn adjustment_pick" data-pick="range">Pick range</button>' },
				range('hue', 'Hue', -180, 180),
				range('saturation', 'Saturation', -100, 100),
				range('lightness', 'Lightness', -100, 100),
				checkbox('colorize', 'Colorize'),
			];
		}
		if (kind == 'exposure') {
			return [
				range('exposure', 'Exposure', -5, 5, 0.05),
				range('offset', 'Offset', -0.5, 0.5, 0.005),
				range('gamma', 'Gamma', 0.1, 5, 0.01),
			];
		}
		if (kind == 'brightness_contrast') {
			return [
				range('brightness', 'Brightness', -150, 150),
				range('contrast', 'Contrast', -100, 100),
				checkbox('legacy', 'Legacy'),
			];
		}
		if (kind == 'vibrance') {
			return [
				range('vibrance', 'Vibrance', -100, 100),
				range('saturation', 'Saturation', -100, 100),
			];
		}
		if (kind == 'black_white') {
			return [
				range('reds', 'Reds', -200, 300),
				range('yellows', 'Yellows', -200, 300),
				range('greens', 'Greens', -200, 300),
				range('cyans', 'Cyans', -200, 300),
				range('blues', 'Blues', -200, 300),
				range('magentas', 'Magentas', -200, 300),
				checkbox('tint', 'Tint'),
				color('tint_color', 'Tint color', data.tint_color),
			];
		}
		if (kind == 'channel_mixer') {
			return [
				get_section_select('Output channel'),
				range('red', 'Red', -200, 200),
				range('green', 'Green', -200, 200),
				range('blue', 'Blue', -200, 200),
				range('constant', 'Constant', -200, 200),
				checkbox('monochrome', 'Monochrome'),
			];
		}
		if (kind == 'selective_color') {
			return [
				get_section_select('Range'),
				range('cyan', 'Cyan', -100, 100),
				range('magenta', 'Magenta', -100, 100),
				range('yellow', 'Yellow', -100, 100),
				range('black', 'Black', -100, 100),
				checkbox('absolute', 'Absolute'),
			];
		}
		if (kind == 'gradient_map') {
			return [
				{ function: () => '<canvas id="adjustment_gradient" class="adjustment_gradient" width="' + CURVE_SIZE
					+ '" height="' + (GRADIENT_HEIGHT + GRADIENT_MARKER) + '"></canvas>'
					+ '<div class="trn">Click to add color, double click to remove it.</div>' },
				color('stop_color', 'Color', data.stops[0][1]),
				checkbox('reverse', 'Reverse'),
			];
		}
		if (kind == 'color_lookup') {
			return [
				{ title: 'File:', html: '<div id="adjustment_lut_name" class="adjustment_lut_name"></div>' },
				{ title: '', html: '<button type="button" class="button trn" id="adjustment_lut_load">Load .cube file</button>'
					+ '<input type="file" id="adjustment_lut_file" accept=".cube" hidden>' },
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
		params.push(checkbox('preserve_luminosity', 'Preserve luminosity'));
		return params;
	}

	/**
	 * sets values of dialog inputs
	 */
	set_inputs(values) {
		for (var name in values) {
			var input = this.POP.el.querySelector('#pop_data_' + name);
			if (input == null || (typeof values[name] == 'object')) {
				//object: values of section with same name as slider
				continue;
			}
			if (input.type == 'checkbox') {
				input.checked = values[name];
				continue;
			}
			if (input.type == 'color') {
				$(input.closest('.ui_color_input')).uiColorInput('set_value', to_hex(values[name]));
				continue;
			}
			input.value = values[name];
			var value_cell = input.parentNode.nextElementSibling;
			if (value_cell != null) {
				value_cell.textContent = values[name];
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
		if (layer.clipped) {
			//only layer it is clipped to
			var siblings = this.Base_layers.get_siblings(layer);
			siblings = siblings.slice(siblings.indexOf(layer) + 1);
			var base = siblings.findIndex((item) => !item.clipped);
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
 * returns valid color #rrggbb, black if it was not valid
 */
function to_hex(color) {
	return '#' + parse_hex(color).map((value) => value.toString(16).padStart(2, '0')).join('');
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

/**
 * gradient on canvas: click adds color, drag moves it, double click removes it
 */
class Gradient_editor {

	/**
	 * @param {HTMLCanvasElement} canvas
	 * @param {object} options
	 * @param {function} options.get_stops array of [position, color], changed in place
	 * @param {function} options.on_select called with color of selected stop
	 * @param {function} options.on_change
	 */
	constructor(canvas, options) {
		this.canvas = canvas;
		this.options = options;
		this.selected = options.get_stops()[0];
		this.is_dragged = false;

		canvas.addEventListener('pointerdown', (event) => this.pointerdown(event));
		canvas.addEventListener('pointermove', (event) => this.pointermove(event));
		canvas.addEventListener('pointerup', () => { this.is_dragged = false; });
		canvas.addEventListener('pointercancel', () => { this.is_dragged = false; });
		canvas.addEventListener('dblclick', (event) => this.remove(event));
	}

	select(index) {
		this.selected = this.options.get_stops()[index];
		this.options.on_select(this.selected[1]);
		this.draw();
	}

	/**
	 * changes color of selected stop
	 */
	set_color(color) {
		this.selected[1] = to_hex(color);
	}

	/**
	 * returns mouse position 0-255
	 */
	get_position(event) {
		var rect = this.canvas.getBoundingClientRect();
		var x = (event.clientX - rect.left - this.canvas.clientLeft) * CURVE_SIZE / this.canvas.clientWidth;
		return Math.min(255, Math.max(0, Math.round(x - CURVE_PADDING)));
	}

	/**
	 * returns index of nearest stop, -1 if it is too far
	 */
	find_stop(position) {
		var stops = this.options.get_stops();
		var distances = stops.map((stop) => Math.abs(stop[0] - position));
		var min_distance = Math.min(...distances);
		return min_distance <= POINT_DISTANCE ? distances.indexOf(min_distance) : -1;
	}

	pointerdown(event) {
		if (event.button != 0) {
			return;
		}
		event.preventDefault();
		var position = this.get_position(event);
		var stops = this.options.get_stops();
		var index = this.find_stop(position);
		if (index == -1) {
			var color = get_gradient_colors(stops).subarray(position * 3, position * 3 + 3);
			index = stops.findIndex((stop) => stop[0] > position);
			index = index == -1 ? stops.length : index;
			stops.splice(index, 0, [position, '#' + Array.from(color, (value) => value.toString(16).padStart(2, '0')).join('')]);
			this.options.on_change();
		}
		this.select(index);
		this.is_dragged = true;
		this.canvas.setPointerCapture(event.pointerId);
	}

	pointermove(event) {
		if (!this.is_dragged) {
			return;
		}
		//stop stays between its neighbours
		var stops = this.options.get_stops();
		var index = stops.indexOf(this.selected);
		var min = index > 0 ? stops[index - 1][0] : 0;
		var max = index < stops.length - 1 ? stops[index + 1][0] : 255;
		this.selected[0] = Math.min(max, Math.max(min, this.get_position(event)));
		this.options.on_change();
	}

	remove(event) {
		var stops = this.options.get_stops();
		var index = this.find_stop(this.get_position(event));
		if (index == -1 || stops.length <= 2) {
			return;
		}
		stops.splice(index, 1);
		this.select(0);
		this.options.on_change();
	}

	draw() {
		var ctx = this.canvas.getContext('2d');
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		ctx.translate(CURVE_PADDING, 0);

		var stops = this.options.get_stops();
		var colors = get_gradient_colors(stops);
		for (var x = 0; x < 256; x++) {
			ctx.fillStyle = 'rgb(' + colors.subarray(x * 3, x * 3 + 3).join(',') + ')';
			ctx.fillRect(x, 0, 1, GRADIENT_HEIGHT);
		}
		for (var stop of stops) {
			ctx.beginPath();
			ctx.moveTo(stop[0] + 0.5, GRADIENT_HEIGHT - 3);
			ctx.lineTo(stop[0] + 6, GRADIENT_HEIGHT + 4);
			ctx.lineTo(stop[0] + 6, GRADIENT_HEIGHT + GRADIENT_MARKER - 2);
			ctx.lineTo(stop[0] - 5, GRADIENT_HEIGHT + GRADIENT_MARKER - 2);
			ctx.lineTo(stop[0] - 5, GRADIENT_HEIGHT + 4);
			ctx.closePath();
			ctx.fillStyle = to_hex(stop[1]);
			ctx.fill();
			//white line is visible on dark theme and dark colors, selected one is thicker
			ctx.strokeStyle = '#ffffff';
			ctx.lineWidth = stop === this.selected ? 4 : 2.5;
			ctx.stroke();
			ctx.strokeStyle = '#000000';
			ctx.lineWidth = stop === this.selected ? 2 : 1;
			ctx.stroke();
		}
	}

}

export default Layer_adjustment_class;
