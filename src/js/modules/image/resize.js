import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_gui_class from './../../core/base-gui.js';
import Dialog_class from './../../libs/popup.js';
import ImageFilters_class from './../../libs/imagefilters.js';
import { scale_styles } from './../../libs/layer-styles.js';
import { get_vector_changes, scale_text_data } from './../../libs/transform-layers.js';
import { is_path, get_path_bounds } from './../../libs/path.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Helper_class from './../../libs/helpers.js';
import Tools_settings_class from './../tools/settings.js';
import { check_canvas_size, MAX_CANVAS_SIZE } from './size.js';
import { metaDefaults as textMetaDefaults } from '../../tools/text.js';

//Lanczos resize of more pixels than this shows progress
const PROGRESS_PIXELS = 4 * 1000 * 1000;
const PROGRESS_MESSAGE_DELAY = 300;

var instance = null;

/**
 * Image > Resize: whole document with all layers, or selected layers.
 *
 * Change of layer is described by scale {ox, oy, xr, yr}: document point p becomes o + (p - o) * r. Whole document:
 * o = 0, selected layers: o is top left corner of their box, so they stay in place.
 */
class Image_resize_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.POP = new Dialog_class();
		this.ImageFilters = ImageFilters_class;
		this.Tools_settings = new Tools_settings_class();
		this.pica = null; //loaded on first use, see get_pica()
		this.Helper = new Helper_class();
	}

	/**
	 * pica is not part of main bundle, it is loaded on first Lanczos resize
	 */
	async get_pica() {
		if (this.pica == null) {
			var Pica = await import(/* webpackChunkName: "pica" */ './../../../../node_modules/pica/dist/pica.js');
			this.pica = (Pica.default || Pica)();
		}
		return this.pica;
	}

	resize() {
		var _this = this;
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		//convert units
		var width = this.Helper.get_user_unit(config.WIDTH, units, resolution);
		var height = this.Helper.get_user_unit(config.HEIGHT, units, resolution);

		var settings = {
			title: 'Resize',
			params: [
				{name: "width", title: "Width:", value: '', placeholder: width, comment: units},
				{name: "height", title: "Height:", value: '', placeholder: height, comment: units},
				{name: "width_percent", title: "Width:", value: '', placeholder: 100, comment: "%"},
				{name: "height_percent", title: "Height:", value: '', placeholder: 100, comment: "%"},
				{name: "keep_proportions", title: "Keep proportions:", value: true},
				{title: "New size:", html: '<span id="resize_info"></span> '
					+ '<span id="resize_warning" class="trn" hidden>Proportions will change.</span>'},
				{name: "mode", title: "Mode:", values: ["Lanczos", "Basic"]},

				{name: "sharpen", title: "Sharpen:", value: false},
				{name: "layers", title: "Layers:", values: ["All", "Active"], value: "All"},
			],
			on_load: function (params) {
				document.getElementById('pop_data_width').select();
				for (var name of ['width', 'height', 'width_percent', 'height_percent']) {
					let field = name;
					document.getElementById('pop_data_' + field).addEventListener('input', () => {
						_this.on_size_input(field);
					});
				}
				_this.update_dialog(params);
			},
			on_change: function (params) {
				_this.update_dialog(params);
			},
			on_finish: function (params) {
				return _this.do_resize(params);
			},
			on_record: (params) => ({
				...params,
				width: this.Helper.get_internal_unit(params.width, units, resolution),
				height: this.Helper.get_internal_unit(params.height, units, resolution),
				units: 'pixels',
			}),
		};
		this.POP.show(settings);
	}

	/**
	 * Only one value of each side is used. With "keep proportions" one value is enough for both sides, so other ones
	 * are cleared.
	 *
	 * @param {string} name of field that was typed in
	 */
	on_size_input(name) {
		var field = document.getElementById('pop_data_' + name);
		var keep = document.getElementById('pop_data_keep_proportions').checked;
		if (field.value !== '') {
			var others = keep ? ['width', 'height', 'width_percent', 'height_percent']
				: [name.includes('percent') ? name.replace('_percent', '') : name + '_percent'];
			for (var other of others) {
				if (other != name) {
					document.getElementById('pop_data_' + other).value = '';
				}
			}
		}
		this.update_dialog(this.POP.get_params());
	}

	/**
	 * shows size of what is resized (placeholders) and its new size
	 */
	update_dialog(params) {
		var info = document.getElementById('resize_info');
		if (params == null || info == null) {
			return;
		}
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');
		var box = this.get_target_box(params);
		if (box != null) {
			document.getElementById('pop_data_width').placeholder = this.Helper.get_user_unit(box.width, units, resolution);
			document.getElementById('pop_data_height').placeholder = this.Helper.get_user_unit(box.height, units, resolution);
		}

		var size = box != null ? this.get_new_size(params, box.width, box.height) : null;
		var warning = document.getElementById('resize_warning');
		if (size == null || isNaN(size.width) || isNaN(size.height)) {
			info.textContent = box != null ? Math.round(box.width) + ' x ' + Math.round(box.height) + ' px' : '-';
			warning.hidden = true;
			return;
		}
		info.textContent = size.width + ' x ' + size.height + ' px';
		var xratio = box.width ? size.width / box.width : 1;
		var yratio = box.height ? size.height / box.height : 1;
		warning.hidden = !(box.width && box.height) || Math.abs(xratio - yratio) <= Math.max(xratio, yratio) * 0.005
			+ 1 / Math.min(box.width, box.height);
	}

	/**
	 * returns layers that are resized: all, or selected ones with layers of selected groups
	 */
	get_target_layers(params) {
		if (params.layers == 'All') {
			return config.layers.slice();
		}
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length == 0 && config.layer != null) {
			selected = [config.layer];
		}
		var result = [];
		for (var layer of selected) {
			result.push(layer);
			if (this.Base_layers.is_group(layer)) {
				result.push(...this.Base_layers.get_group_layers(layer));
			}
		}
		return result;
	}

	/**
	 * returns box whose size is entered in dialog: document, or box around selected layers
	 *
	 * @returns {{x: number, y: number, width: number, height: number}|null}
	 */
	get_target_box(params) {
		if (params.layers == 'All') {
			return { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT };
		}
		var boxes = this.get_target_layers(params).map((layer) => this.get_layer_bounds(layer)).filter((box) => box != null);
		if (boxes.length == 0) {
			return null;
		}
		var left = Math.min(...boxes.map((box) => box.x));
		var top = Math.min(...boxes.map((box) => box.y));
		var right = Math.max(...boxes.map((box) => box.x + box.width));
		var bottom = Math.max(...boxes.map((box) => box.y + box.height));
		return { x: left, y: top, width: right - left, height: bottom - top };
	}

	/**
	 * @returns {{x: number, y: number, width: number, height: number}|null} rectangle of layer, without rotation
	 */
	get_layer_bounds(layer) {
		if (this.Base_layers.is_group(layer) || layer.x == null || layer.y == null
			|| (this.Base_layers.is_adjustment(layer) && layer.mask == null)) {
			return null;
		}
		if (layer.width != null && layer.height != null) {
			return {
				x: Math.min(layer.x, layer.x + layer.width),
				y: Math.min(layer.y, layer.y + layer.height),
				width: Math.abs(layer.width),
				height: Math.abs(layer.height),
			};
		}
		if (is_path(layer.data)) {
			var bounds = get_path_bounds(layer.data);
			return bounds && { ...bounds, x: layer.x + bounds.x, y: layer.y + bounds.y };
		}
		//polygon, bezier curve: points relative to layer position
		var data = layer.data;
		var points = Array.isArray(data) ? data : (data != null && typeof data == 'object' ? Object.values(data) : []);
		points = points.filter((point) => point != null && typeof point.x == 'number' && typeof point.y == 'number');
		if (points.length == 0) {
			return null;
		}
		var xs = points.map((point) => layer.x + point.x);
		var ys = points.map((point) => layer.y + point.y);
		return {
			x: Math.min(...xs),
			y: Math.min(...ys),
			width: Math.max(...xs) - Math.min(...xs),
			height: Math.max(...ys) - Math.min(...ys),
		};
	}

	async do_resize(params) {
		var resize_all = params.layers == 'All';

		//validate
		var box = this.get_target_box(params);
		if (box == null) {
			alertify.error('Layer can not be resized. Convert it to raster.');
			return false;
		}
		var new_size = this.get_new_size(params, box.width, box.height);
		if (isNaN(new_size.width) || isNaN(new_size.height)) {
			alertify.error('Missing at least 1 size parameter.');
			return false;
		}
		var ignore_locks = resize_all;
		if (!resize_all && this.is_canvas_enlarged(box, new_size)) {
			resize_all = true;
			params = Object.assign({}, params, { layers: 'All' });
			box = this.get_target_box(params);
			new_size = this.get_new_size(params, box.width, box.height);
		}
		if (resize_all && !check_canvas_size(new_size.width, new_size.height)) {
			return false;
		}
		var scale = {
			ox: box.x,
			oy: box.y,
			xr: box.width ? new_size.width / box.width : 1, //straight line has no width or height
			yr: box.height ? new_size.height / box.height : 1,
		};
		var layers = this.get_target_layers(params);

		//new images must not be too big
		var images = layers.filter((layer) => layer.type == 'image' && layer.link != null && layer.width && layer.height);
		for (var layer of images) {
			var rect = this.get_scaled_rect(layer, scale);
			if (rect.width > MAX_CANVAS_SIZE || rect.height > MAX_CANVAS_SIZE) {
				alertify.error('Maximum width and height is 16384 pixels.');
				return false;
			}
		}

		//any change made while images are resized cancels the result
		var get_last_step = () => app.State.action_history[app.State.action_history_index - 1];
		var last_step = get_last_step();

		var actions = [];
		var skips = 0;
		var styles_ratio = Math.sqrt(scale.xr * scale.yr);
		var progress = this.show_progress(params.mode == 'Lanczos' ? images : []);
		try {
			for (var layer of layers) {
				try {
					actions.push(...await this.resize_layer(layer, params, scale));
				}
				catch (error) {
					skips++;
					continue;
				}
				if (resize_all && layer.styles) {
					actions.push(new app.Actions.Update_layer_action(layer.id, {
						styles: scale_styles(layer.styles, styles_ratio),
					}));
				}
				progress.done(layer);
			}
		}
		finally {
			progress.close();
		}
		if (get_last_step() !== last_step) {
			alertify.error('Document was changed while processing, change was canceled.');
			return false;
		}

		if (skips > 0) {
			if (!resize_all && skips == layers.length) {
				alertify.error('Layer can not be resized. Convert it to raster.');
				return false;
			}
			alertify.error(skips + ' layer(s) were skipped.');
		}

		var matrix = new DOMMatrix().translateSelf(scale.ox, scale.oy).scaleSelf(scale.xr, scale.yr)
			.translateSelf(-scale.ox, -scale.oy);
		var selection_action = null;
		if (resize_all) {
			actions.push(...this.resize_gui(params));
			selection_action = app.Selection.get_transform_action(matrix, new_size.width, new_size.height);
		}
		else if (layers.length == 1 && layers[0].width && layers[0].height) {
			//follows rotated layer
			var changed = this.get_scaled_rect(layers[0], scale);
			selection_action = app.Selection.get_layer_transform_action(layers[0], changed);
		}
		else {
			selection_action = app.Selection.get_transform_action(matrix);
		}
		if (selection_action) {
			actions.push(selection_action);
		}
		if (actions.length == 0) {
			return false;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('resize_layers', 'Resize Layers', actions),
			{ ignore_locks: ignore_locks }
		);
	}

	/**
	 * "Active" layer is the only one and fills the canvas (e.g. after crop): when it is enlarged, canvas is enlarged
	 * too, otherwise only corner of result would be visible.
	 *
	 * @param {{x: number, y: number, width: number, height: number}} box current box of layer
	 * @param {{width: int, height: int}} new_size
	 * @returns {boolean}
	 */
	is_canvas_enlarged(box, new_size) {
		if (config.layers.length != 1 || config.layers[0].rotate) {
			return false;
		}
		//cropped layer can go over the edge of document by less than one of its own pixels (it can be stretched)
		var layer = config.layers[0];
		var pixel_width = Math.max(1, layer.width_original ? layer.width / layer.width_original : 1);
		var pixel_height = Math.max(1, layer.height_original ? layer.height / layer.height_original : 1);
		return Math.abs(box.x) <= pixel_width && Math.abs(box.y) <= pixel_height
			&& Math.abs(box.x + box.width - config.WIDTH) <= pixel_width
			&& Math.abs(box.y + box.height - config.HEIGHT) <= pixel_height
			&& (new_size.width > config.WIDTH || new_size.height > config.HEIGHT);
	}

	/**
	 * shows progress of Lanczos resize, if it can take some time
	 *
	 * @param {object[]} images image layers that will be resized
	 * @returns {{done: function(object), close: function()}}
	 */
	show_progress(images) {
		var pixels = (layer) => layer.width * layer.height;
		var total = images.reduce((sum, layer) => sum + pixels(layer), 0);
		if (total < PROGRESS_PIXELS) {
			return { done: () => {}, close: () => {} };
		}
		var done = 0;
		var message = null;
		var text = () => 'Resizing... ' + Math.round(done / total * 100) + '%';
		var timer = setTimeout(() => {
			message = alertify.message(text(), 0);
		}, PROGRESS_MESSAGE_DELAY);
		config.background_tasks++;
		return {
			done: (layer) => {
				if (images.includes(layer)) {
					done += pixels(layer);
					if (message != null) {
						message.setContent(text());
					}
				}
			},
			close: () => {
				config.background_tasks--;
				clearTimeout(timer);
				if (message != null) {
					message.dismiss();
				}
			},
		};
	}

	/**
	 * returns new rectangle of layer. Edges are rounded, not size, so neighbouring layers stay together.
	 *
	 * @param {object} layer
	 * @param {{ox: number, oy: number, xr: number, yr: number}} scale
	 * @param {boolean} [round] false: keep fractions (vector layers)
	 * @returns {{x: number, y: number, width: number, height: number}}
	 */
	get_scaled_rect(layer, scale, round = true) {
		var map_x = (x) => scale.ox + (x - scale.ox) * scale.xr;
		var map_y = (y) => scale.oy + (y - scale.oy) * scale.yr;
		if (!round) {
			var round2 = (value) => Math.round(value * 100) / 100;
			return {
				x: round2(map_x(layer.x)),
				y: round2(map_y(layer.y)),
				width: round2(layer.width * scale.xr),
				height: round2(layer.height * scale.yr),
			};
		}
		var x = Math.round(map_x(layer.x));
		var y = Math.round(map_y(layer.y));
		return {
			x: x,
			y: y,
			width: Math.max(1, Math.round(map_x(layer.x + layer.width)) - x),
			height: Math.max(1, Math.round(map_y(layer.y + layer.height)) - y),
		};
	}

	/**
	 * Generates actions that will resize layer (image, text, vector), returns a promise that rejects on failure.
	 *
	 * @param {object} layer
	 * @param {object} params dialog params: mode, sharpen, size (if scale is not given)
	 * @param {{ox: number, oy: number, xr: number, yr: number}} [scale] default: whole document, or layer itself
	 *     ("Active"), by size in params
	 * @returns {Promise<object[]>} Returns array of actions to perform
	 */
	async resize_layer(layer, params, scale) {
		if (scale == null) {
			var box = params.layers == 'All' ? { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT }
				: this.get_layer_bounds(layer);
			if (box == null) {
				throw new Error('Layer is not compatible with resize');
			}
			var size = this.get_new_size(params, box.width, box.height);
			scale = {
				ox: params.layers == 'All' ? 0 : box.x,
				oy: params.layers == 'All' ? 0 : box.y,
				xr: box.width ? size.width / box.width : 1,
				yr: box.height ? size.height / box.height : 1,
			};
		}
		var { xr, yr } = scale;
		var matrix = new DOMMatrix().translateSelf(scale.ox, scale.oy).scaleSelf(xr, yr).translateSelf(-scale.ox, -scale.oy);

		//mask of text, vector or group layer has own position
		var with_mask = (actions, changes) => {
			var mask_action = this.Base_layers.get_mask_frame_transform_action(layer, matrix, changes);
			return mask_action ? actions.concat(mask_action) : actions;
		};

		if (this.Base_layers.is_group(layer)) {
			//its layers are resized
			return with_mask([], {});
		}

		//adjustment layer: only position and size of its mask
		if (this.Base_layers.is_adjustment(layer)) {
			if (layer.mask == null || layer.x == null || layer.width == null) {
				return [];
			}
			return [new app.Actions.Update_layer_action(layer.id, this.get_scaled_rect(layer, scale))];
		}

		if (layer.type == 'image') {
			return this.resize_image_layer(layer, params, scale);
		}

		var changes = this.get_vector_layer_changes(layer, scale);
		if (changes == null) {
			throw new Error('Layer is not compatible with resize');
		}
		return with_mask([new app.Actions.Update_layer_action(layer.id, changes)], changes);
	}

	/**
	 * @returns {object|null} new properties of text or vector layer, null if it can not be resized
	 */
	get_vector_layer_changes(layer, scale) {
		var { xr, yr } = scale;
		if (layer.type == 'brush' || layer.type == 'pencil') {
			return this.get_strokes_changes(layer, scale);
		}

		var transform = app.GUI.GUI_tools.tools_modules.transform;
		var kind = transform != null ? transform.object.get_vector_kind(layer) : null;
		if (kind != null) {
			var m = [xr, 0, scale.ox - scale.ox * xr, 0, yr, scale.oy - scale.oy * yr, 0, 0, 1];
			var changes = get_vector_changes(layer, kind, m, { text_size: textMetaDefaults.size });
			if (changes != null) {
				return changes;
			}
		}

		//not the same scale in both directions on rotated or text layer: box is changed
		if (layer.x == null || layer.y == null || layer.width == null || layer.height == null) {
			return null;
		}
		var changes = this.get_scaled_rect(layer, scale, false);
		if (layer.type == 'text') {
			//letters must fit
			var data = scale_text_data(layer.data, Math.min(xr, yr), textMetaDefaults.size);
			if (data != null) {
				changes.data = data;
			}
		}
		return changes;
	}

	/**
	 * Brush: data is list of strokes, each list of [x, y, size, alpha?]. Pencil: list of [x, y, size], null between
	 * strokes. Points are relative to layer position.
	 */
	get_strokes_changes(layer, scale) {
		if (!Array.isArray(layer.data) || layer.x == null || layer.y == null) {
			return null;
		}
		var { xr, yr } = scale;
		var size_ratio = Math.sqrt(xr * yr);
		var round = (value) => Math.round(value * 64) / 64;
		var changes = {
			x: round(scale.ox + (layer.x - scale.ox) * xr),
			y: round(scale.oy + (layer.y - scale.oy) * yr),
		};
		if (layer.width != null && layer.height != null) {
			changes.width = round(layer.width * xr);
			changes.height = round(layer.height * yr);
		}
		if (layer.type == 'pencil') {
			//square pixels of whole size
			changes.data = layer.data.map((point) => point == null ? null
				: [round(point[0] * xr), round(point[1] * yr), Math.max(1, Math.round((point[2] || 1) * size_ratio))]);
			return changes;
		}
		var brush = app.GUI.GUI_tools.tools_modules.brush;
		var data = brush != null ? brush.object.check_legacy_format(layer.data) : layer.data;
		changes.data = data.map((stroke) => stroke.map(([x, y, size, ...rest]) =>
			[round(x * xr), round(y * yr), round(size * size_ratio), ...rest]));
		return changes;
	}

	/**
	 * returns actions that replace pixels of image layer (and its mask) with resized ones
	 */
	async resize_image_layer(layer, params, scale) {
		if (layer.link == null || !layer.width || !layer.height) {
			throw new Error('Layer is not compatible with resize');
		}
		var rect = this.get_scaled_rect(layer, scale);
		var canvas = document.createElement('canvas');
		canvas.width = rect.width;
		canvas.height = rect.height;

		//layer pixels (not mask, even if mask is edited)
		await this.resize_pixels(layer.link, canvas, params);

		var mask_action = this.Base_layers.get_mask_transform_action(layer, canvas.width, canvas.height, (mask_ctx, mask) => {
			mask_ctx.imageSmoothingQuality = 'high';
			mask_ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
		});
		return [
			new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
			...(mask_action ? [mask_action] : []),
			new app.Actions.Update_layer_action(layer.id, {
				x: rect.x,
				y: rect.y,
				width: canvas.width,
				height: canvas.height,
				width_original: canvas.width,
				height_original: canvas.height
			})
		];
	}

	/**
	 * draws resized image, does not use the document
	 *
	 * @param {HTMLImageElement|HTMLCanvasElement} source
	 * @param {HTMLCanvasElement} canvas empty, its size is the new size
	 * @param {object} params
	 *     mode: "Lanczos" (best quality) or "Basic"
	 *     sharpen: true to sharpen the result
	 */
	async resize_pixels(source, canvas, params) {
		var ctx = canvas.getContext("2d");
		if (params.mode == "Lanczos") {
			//Pica resize with max quality
			var pica = await this.get_pica();
			await pica.resize(source, canvas, { alpha: true });
		}
		else {
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
		}

		if (params.sharpen == true) {
			var imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
			var filtered = this.ImageFilters.Sharpen(imageData, 1);	//add effect
			ctx.putImageData(filtered, 0, 0);
		}
	}

	/**
	 * returns new size of document
	 *
	 * @param {object} params
	 * @returns {{width: int, height: int}}
	 */
	get_document_size(params) {
		return this.get_new_size(params, config.WIDTH, config.HEIGHT);
	}

	/**
	 * Returns size entered by user. Each side is given in units or percent (units are used if both are given).
	 * keep_proportions: true - one side is used, other follows it (width, if both are given); false - side that is not
	 * given stays the same; not set - one given side keeps proportions, two given sides are used.
	 * units: units of width and height, default from settings.
	 *
	 * @param {object} params
	 * @param {number} old_width
	 * @param {number} old_height
	 * @returns {{width: int, height: int}} NaN if no size is given
	 */
	get_new_size(params, old_width, old_height) {
		var units = params.units || this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');
		var get_side = (value, percent, old_value) => {
			value = parseFloat(value);
			if (!isNaN(value)) {
				return this.Helper.get_internal_unit(value, units, resolution);
			}
			percent = parseFloat(percent);
			return isNaN(percent) ? NaN : old_value * percent / 100;
		};
		var width = get_side(params.width, params.width_percent, old_width);
		var height = get_side(params.height, params.height_percent, old_height);
		if (isNaN(width) && isNaN(height)) {
			return { width: NaN, height: NaN };
		}

		if (params.keep_proportions === true && !isNaN(width)) {
			height = NaN;
		}
		if (params.keep_proportions === false) {
			width = isNaN(width) ? old_width : width;
			height = isNaN(height) ? old_height : height;
		}
		//only 1 dimension: keep proportions
		if (isNaN(height)) {
			height = old_width ? old_height * width / old_width : old_height;
		}
		if (isNaN(width)) {
			width = old_height ? old_width * height / old_height : old_width;
		}

		return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
	}

	resize_gui(params) {
		var size = this.get_document_size(params);
		return [
			new app.Actions.Prepare_canvas_action('undo'),
			new app.Actions.Update_config_action({
				WIDTH: size.width,
				HEIGHT: size.height,
				SIZE_LOCKED: true,
			}),
			new app.Actions.Prepare_canvas_action('do')
		];
	}

}

export default Image_resize_class;
