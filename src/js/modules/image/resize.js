import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_gui_class from './../../core/base-gui.js';
import Dialog_class from './../../libs/popup.js';
import ImageFilters_class from './../../libs/imagefilters.js';
import { scale_styles } from './../../libs/layer-styles.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Helper_class from './../../libs/helpers.js';
import Tools_settings_class from './../tools/settings.js';
import { metaDefaults as textMetaDefaults } from '../../tools/text.js';

var instance = null;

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
				{name: "width_percent", title: "Width (%):", value: '', placeholder: 100, comment: "%"},
				{name: "height_percent", title: "Height (%):", value: '', placeholder: 100, comment: "%"},
				{name: "mode", title: "Mode:", values: ["Lanczos", "Basic"]},

				{name: "sharpen", title: "Sharpen:", value: false},
				{name: "layers", title: "Layers:", values: ["All", "Active"], value: "All"},
			],
			on_finish: function (params) {
				_this.do_resize(params);
			},
		};
		this.POP.show(settings);

		document.getElementById("pop_data_width").select();
	}

	async do_resize(params) {
		//validate
		var new_size = this.get_document_size(params);
		if (isNaN(new_size.width) || isNaN(new_size.height)) {
			alertify.error('Missing at least 1 size parameter.');
			return false;
		}

		// Build a list of actions to execute for resize
		let actions = [];

		//selection follows document, or active layer
		var selection_action = null;
		if (params.layers == 'All') {
			selection_action = app.Selection.get_transform_action(
				new DOMMatrix().scaleSelf(new_size.width / config.WIDTH, new_size.height / config.HEIGHT),
				new_size.width, new_size.height);
		}
		else if (config.layer.width && config.layer.height) {
			var layer_size = this.get_new_size(params, config.layer.width, config.layer.height);
			selection_action = app.Selection.get_layer_transform_action(config.layer, layer_size);
		}

		if (params.layers == 'All') {
			//resize all layers
			var skips = 0;
			var styles_ratio = Math.sqrt(new_size.width * new_size.height / (config.WIDTH * config.HEIGHT));
			for (var i in config.layers) {
				try {
					actions = actions.concat(await this.resize_layer(config.layers[i], params));
					if (config.layers[i].styles) {
						actions.push(new app.Actions.Update_layer_action(config.layers[i].id, {
							styles: scale_styles(config.layers[i].styles, styles_ratio),
						}));
					}
				} catch (error) {
					skips++;
				}
			}
			if (skips > 0) {
				alertify.error(skips + ' layer(s) were skipped.');
			}
			actions = actions.concat(this.resize_gui(params));
		}
		else {
			//only active
			actions = actions.concat(await this.resize_layer(config.layer, params));
		}
		if (selection_action) {
			actions.push(selection_action);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('resize_layers', 'Resize Layers', actions),
			{ ignore_locks: params.layers == 'All' }
		);
	}

	/**
	 * Generates actions that will resize layer (image, text, vector), returns a promise that rejects on failure.
	 * 
	 * @param {object} layer
	 * @param {object} params
	 * @returns {Promise<object>} Returns array of actions to perform
	 */
	async resize_layer(layer, params) {
		var mode = params.mode;
		var sharpen = params.sharpen;
		var _this = this;

		//all layers: they change together with document. Active layer: given size is size of layer
		var resize_all = params.layers == 'All';
		var old_size = resize_all ? { width: config.WIDTH, height: config.HEIGHT } : layer;
		var new_size = this.get_new_size(params, old_size.width, old_size.height);
		let xratio = old_size.width ? new_size.width / old_size.width : 1; //straight line has no width or height
		let yratio = old_size.height ? new_size.height / old_size.height : 1;
		let new_x = resize_all ? Math.round(layer.x * xratio) : layer.x;
		let new_y = resize_all ? Math.round(layer.y * yratio) : layer.y;
		var width = Math.max(1, Math.round(layer.width * xratio));
		var height = Math.max(1, Math.round(layer.height * yratio));

		//mask of text, vector or group layer has own position
		var mask_matrix = resize_all ? new DOMMatrix().scaleSelf(xratio, yratio)
			: new DOMMatrix().translateSelf(layer.x, layer.y).scaleSelf(xratio, yratio).translateSelf(-layer.x, -layer.y);
		var mask_action = this.Base_layers.get_mask_frame_transform_action(layer, mask_matrix, { x: new_x, y: new_y });
		var with_mask = (actions) => mask_action ? actions.concat(mask_action) : actions;

		if (this.Base_layers.is_group(layer) && params.layers == 'All') {
			//its layers are resized
			return with_mask([]);
		}

		//adjustment layer: only position and size of its mask
		if (this.Base_layers.is_adjustment(layer)) {
			if (layer.mask == null) {
				return [];
			}
			return [
				new app.Actions.Update_layer_action(layer.id, {
					x: new_x,
					y: new_y,
					width: layer.width * xratio,
					height: layer.height * yratio
				})
			];
		}

		//is text
		if (layer.type == 'text') {
			let data = JSON.parse(JSON.stringify(layer.data));
			for (let line of data) {
				for (let span of line) {
					span.meta.size = Math.ceil((span.meta.size || textMetaDefaults.size) * xratio);
					span.meta.stroke_size = parseFloat((0.1 * Math.round((span.meta.stroke_size != null ? span.meta.stroke_size : textMetaDefaults.stroke_size) * xratio / 0.1)).toFixed(1));
					span.meta.kerning = Math.ceil((span.meta.kerning || textMetaDefaults.kerning) * xratio);
				}
			}

			// Return actions
			return with_mask([
				new app.Actions.Update_layer_action(layer.id, {
					x: new_x, 
					y: new_y,
					data,
					width: layer.width * xratio,
					height: layer.height * yratio
				})
			]);
		}
		
		//is vector
		else if (layer.is_vector == true && layer.width != null && layer.height != null) {
			// Return actions
			return with_mask([
				new app.Actions.Update_layer_action(layer.id, {
					x: new_x, 
					y: new_y,
					width: layer.width * xratio,
					height: layer.height * yratio
				})
			]);
		}
		
		//only images supported at this point
		else if (layer.type != 'image') {
			//error - no support
			alertify.error('Layer must be vector or image (convert it to raster).');
			throw new Error('Layer is not compatible with resize');
		}
		
		//get canvas from layer
		//layer pixels (not mask, even if mask is edited)
		var canvas = document.createElement('canvas');
		canvas.width = layer.width_original;
		canvas.height = layer.height_original;
		var ctx = canvas.getContext("2d");
		ctx.drawImage(layer.link, 0, 0);

		//resize
		if (mode == "Lanczos") {
			//Pica resize with max quality
			
			var tmp_data = document.createElement("canvas");
			tmp_data.width = width;
			tmp_data.height = height;
			
			var pica = await this.get_pica();
			await pica.resize(canvas, tmp_data, {
				alpha: true,
			})
			.then((result) => {
				ctx.clearRect(0, 0, canvas.width, canvas.height);
				canvas.width = width;
				canvas.height = height;
				ctx.drawImage(tmp_data, 0, 0, width, height);
			});
		}
		else {
			//simple resize
			var tmp_data = document.createElement("canvas");
			tmp_data.width = canvas.width;
			tmp_data.height = canvas.height;
			tmp_data.getContext("2d").drawImage(canvas, 0, 0);
			
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			canvas.width = width;
			canvas.height = height;
			
			ctx.drawImage(tmp_data, 0, 0, width, height);
		}

		if (sharpen == true) {
			var imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
			var filtered = _this.ImageFilters.Sharpen(imageData, 1);	//add effect
			ctx.putImageData(filtered, 0, 0);
		}

		// Return actions
		var mask_action = this.Base_layers.get_mask_transform_action(layer, canvas.width, canvas.height, (mask_ctx, mask) => {
			mask_ctx.imageSmoothingQuality = 'high';
			mask_ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
		});
		return [
			new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
			...(mask_action ? [mask_action] : []),
			new app.Actions.Update_layer_action(layer.id, {
				x: new_x, 
				y: new_y,
				width: canvas.width,
				height: canvas.height,
				width_original: canvas.width,
				height_original: canvas.height
			})
		];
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
	 * returns size entered by user. If only 1 dimension is given, proportions are kept.
	 *
	 * @param {object} params
	 * @param {number} old_width
	 * @param {number} old_height
	 * @returns {{width: int, height: int}} NaN if no size is given
	 */
	get_new_size(params, old_width, old_height) {
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		var width = parseFloat(params.width);
		var height = parseFloat(params.height);
		var width_100 = parseInt(params.width_percent);
		var height_100 = parseInt(params.height_percent);

		//convert units
		if (isNaN(width) == false){
			width = this.Helper.get_internal_unit(width, units, resolution);
		}
		if (isNaN(height) == false){
			height = this.Helper.get_internal_unit(height, units, resolution);
		}

		//if dimension with percent provided
		if (isNaN(width) && isNaN(height)) {
			if (isNaN(width_100) == false) {
				width = Math.round(old_width * width_100 / 100);
			}
			if (isNaN(height_100) == false) {
				height = Math.round(old_height * height_100 / 100);
			}
		}

		//if only 1 dimension was provided
		if (isNaN(width) || isNaN(height)) {
			var ratio = old_width / old_height;
			if (isNaN(width))
				width = Math.round(height * ratio);
			if (isNaN(height))
				height = Math.round(width / ratio);
		}

		return { width: Math.max(1, parseInt(width)), height: Math.max(1, parseInt(height)) };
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