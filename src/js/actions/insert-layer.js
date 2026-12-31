import app from './../app.js';
import config from './../config.js';
import { Base_action } from './base.js';
import Helper_class from './../libs/helpers.js';
import notify from './../libs/notify.js';
import { copy_to_layer_canvas, is_canvas_source, is_image_element, decode_image } from './../libs/layer-image.js';
import { mask_from_alpha } from './../libs/layer-mask.js';
import { get_valid_params } from './../libs/gradient.js';
import { normalize_composition } from './../modules/layer/composition.js';

/**
 * loads layer mask from data URL (PNG, alpha = mask)
 *
 * @param {string} url
 * @returns {Promise<HTMLCanvasElement|null>}
 */
function load_mask(url) {
	return new Promise((resolve) => {
		var image = new Image();
		image.onload = () => {
			resolve(mask_from_alpha(image, image.width, image.height));
		};
		image.onerror = () => {
			notify.error('Sorry, layer mask could not be loaded.');
			resolve(null);
		};
		image.src = url;
	});
}

export class Insert_layer_action extends Base_action {
	/**
	 * Creates new layer
	 *
	 * @param {object} settings
	 * @param {boolean} can_automate
	 */
	constructor(settings, can_automate = true) {
		super('insert_layer', 'Insert Layer');
		if (settings != null && settings.type == 'image' && is_canvas_source(settings.data)) {
			// Canvas or ImageBitmap: copy pixels now, so caller can change or free it right after
			settings = Object.assign({}, settings, { data: copy_to_layer_canvas(settings.data) });
		}
		if (settings != null && is_canvas_source(settings.mask)) {
			// Layer mask canvas: private copy, like data
			settings = Object.assign({}, settings, { mask: copy_to_layer_canvas(settings.mask) });
		}
		this.settings = settings;
		this.can_automate = can_automate;
		this.previous_auto_increment = null;
		this.previous_selected_layer = null;
		this.inserted_layer_id = null;
		this.update_layer_action = null;
		this.delete_layer_action = null;
		this.autoresize_canvas_action = null;
	}

	async do() {
		super.do();

		this.previous_auto_increment = app.Layers.auto_increment;
		this.previous_selected_layer = config.layer;
		let autoresize_as = null;

		// Default data
		const layer = {
			id: app.Layers.auto_increment,
			parent_id: 0,
			name: config.TOOL.name.charAt(0).toUpperCase() + config.TOOL.name.slice(1) + ' #' + app.Layers.auto_increment,
			type: null,
			link: null,
			x: 0,
			y: 0,
			width: null,
			width_original: null,
			height: null,
			height_original: null,
			visible: true,
			locked: false,
			is_vector: false,
			hide_selection_if_active: false,
			opacity: 100,
			order: app.Layers.auto_increment,
			composition: 'source-over',
			clipped: false,
			rotate: 0,
			data: null,
			params: {},
			status: null,
			color: config.COLOR,
			filters: [],
			styles: null,
			effects_collapsed: false,
			render_function: null,
			mask: null,
			mask_enabled: true,
			mask_x: null,
			mask_y: null,
		};

		// Build data
		for (let i in this.settings) {
			if (typeof layer[i] == "undefined" && !i.startsWith('_')) {
				notify.error('Error: wrong key: ' + new Helper_class().escapeHtml(i));
				continue;
			}
			layer[i] = this.settings[i];
		}
		// Files of older versions
		if (layer.composition === 'source-atop') {
			// Was used for clipping before layers had "clipped"
			layer.clipped = true;
		}
		if (layer.type === 'gradient') {
			// Had only 2 colors
			layer.params = get_valid_params(layer.params);
		}
		layer.composition = normalize_composition(layer.composition);
		if (typeof layer.mask == 'string') {
			// Layer mask as data URL (JSON file), loaded before layer is added
			layer.mask = await load_mask(layer.mask);
		}
		else if (layer.mask != null && !is_canvas_source(layer.mask)) {
			layer.mask = null;
		}

		// Group of active layer by default
		if (this.settings == null || this.settings.parent_id === undefined) {
			layer.parent_id = app.Layers.get_insert_parent_id();
		}
		if (this.settings == null || this.settings.order === undefined) {
			// On top of layers in the same group
			for (const item of config.layers) {
				if ((item.parent_id || 0) == layer.parent_id) {
					layer.order = Math.max(layer.order, Math.floor(item.order) + 1);
				}
			}
		}

		// Prepare image
		let image_load_promise;
		if (layer.type == 'image') {
			
			if(layer.name.toLowerCase().indexOf('.svg') == layer.name.length - 4){
				// We have svg
				layer.is_vector = true;
			}

			if (layer.link == null) {
				if (is_canvas_source(layer.data)) {
					// Canvas (private copy made in constructor), no encoding needed.
					// Layer canvas is never changed, so it is used directly.
					layer.link = layer.data;
					if (layer.width == 0 || layer.width === null)
						layer.width = layer.link.width;
					if (layer.height == 0 || layer.height === null)
						layer.height = layer.link.height;
					if (layer.width_original == null)
						layer.width_original = layer.link.width;
					if (layer.height_original == null)
						layer.height_original = layer.link.height;
					layer.data = null;
					autoresize_as = [layer.width, layer.height, layer.id, this.can_automate, true];
					config.need_render = true;
				}
				else if (typeof layer.data == 'object') {
					// Load actual image
					if (layer.width == 0 || layer.width === null)
						layer.width = layer.data.width;
					if (layer.height == 0 || layer.height === null)
						layer.height = layer.data.height;
					layer.link = layer.data.cloneNode(true);
					layer.link.onload = function () {
						config.need_render = true;
					};
					layer.data = null;
					autoresize_as = [layer.width, layer.height, null, true, true];
					//need_autoresize = true;
				}
				else if (typeof layer.data == 'string') {
					image_load_promise = new Promise((resolve, reject) => {
						// Try loading as imageData
						layer.link = new Image();
						layer.link.onload = () => {
							// Update dimensions
							if (layer.width == 0 || layer.width === null)
								layer.width = layer.link.width;
							if (layer.height == 0 || layer.height === null)
								layer.height = layer.link.height;
							if (layer.width_original == null)
								layer.width_original = layer.width;
							if (layer.height_original == null)
								layer.height_original = layer.height;
							// Free data
							layer.data = null;
							autoresize_as = [layer.width, layer.height, layer.id, this.can_automate, true];
							config.need_render = true;
							resolve();
						};
						layer.link.onerror = (error) => {
							resolve(error);
							notify.error('Sorry, image could not be loaded.');
						};
						layer.link.src = layer.data;
						layer.link.crossOrigin = "Anonymous";
					});
				}
				else {
					notify.error('Error: can not load image.');
				}
			}

			// Wait for decoded pixels before layer is added: rendering of loading image (and render cache of layers
			// below it) would be wasted
			if (image_load_promise) {
				await image_load_promise;
				image_load_promise = null;
			}
			if (is_image_element(layer.link)) {
				// Only <img> needs it: canvas layer is added without waiting, so callers that do not await
				// (e.g. raster() in clone tool) get the new layer at once
				await decode_image(layer.link);
			}

			if (config.layers.length == 1 && config.layer.type != 'group' && (config.layer.width == 0 || config.layer.width === null)
					&& (config.layer.height == 0 || config.layer.height === null) && config.layer.data == null) {
				// Remove first empty layer

				this.delete_layer_action = new app.Actions.Delete_layer_action(config.layer.id, true);
				await this.delete_layer_action.do();
			}
		}

		if (this.settings != undefined && config.layers.length > 0 && config.layer.type != 'group'
			&& (config.layer.width == 0 || config.layer.width === null) && (config.layer.height == 0 || config.layer.height === null)
			&& config.layer.data == null && layer.type != 'image' && this.can_automate !== false) {
			// Update existing layer, because it's empty
			this.update_layer_action = new app.Actions.Update_layer_action(config.layer.id, layer);
			await this.update_layer_action.do();
		}
		else {
			// Create new layer
			config.layers.push(layer);
			config.layer = app.Layers.get_layer(layer.id);
			app.Layers.auto_increment++;

			if (config.layer == null) {
				config.layer = config.layers[0];
			}

			this.inserted_layer_id = layer.id;
		}

		if (layer.id >= app.Layers.auto_increment)
			app.Layers.auto_increment = layer.id + 1;

		if (image_load_promise) {
			await image_load_promise;
		}
		if (autoresize_as) {
			this.autoresize_canvas_action = new app.Actions.Autoresize_canvas_action(...autoresize_as);
			try {
				await this.autoresize_canvas_action.do();
			} catch(error) {
				this.autoresize_canvas_action = null;
			}
		}

		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	async undo() {
		super.undo();
		app.Layers.auto_increment = this.previous_auto_increment;
		if (this.autoresize_canvas_action) {
			await this.autoresize_canvas_action.undo();
			this.autoresize_canvas_action = null;
		}
		if (this.inserted_layer_id) {
			config.layers.pop();
			this.inserted_layer_id = null;
		}
		if (this.update_layer_action) {
			await this.update_layer_action.undo();
			this.update_layer_action.free();
			this.update_layer_action = null;
		}
		if (this.delete_layer_action) {
			await this.delete_layer_action.undo();
			this.delete_layer_action.free();
			this.delete_layer_action = null;
		}
		config.layer = this.previous_selected_layer;
		this.previous_selected_layer = null;

		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	free() {
		if (this.delete_layer_action) {
			this.delete_layer_action.free();
			this.delete_layer_action = null;
		}
		if (this.update_layer_action) {
			this.update_layer_action.free();
			this.update_layer_action = null;
		}
		this.previous_selected_layer = null;
	}
}