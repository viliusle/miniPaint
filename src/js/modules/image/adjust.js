import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Layer_adjustment_class from './../layer/adjustment.js';
import Helper_class from './../../libs/helpers.js';
import { get_default_data } from './../../libs/adjustments.js';
import { adjust_canvas } from './../../libs/adjustments-gl.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const ACTIONS = {
	levels: 'Levels',
	curves: 'Curves',
};

//longest side of image that is used for histogram
const HISTOGRAM_SIZE = 512;

var instance = null;

/**
 * Image > Levels, Curves: same dialogs as adjustment layers, but pixels of active layer are changed (or its mask, if
 * mask is edited), only inside selection.
 */
class Image_adjust_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.Layer_adjustment = new Layer_adjustment_class();
		this.Helper = new Helper_class();

		this.set_events();
	}

	set_events() {
		document.addEventListener('keydown', (event) => {
			if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || this.Helper.is_input(event.target)) {
				return;
			}
			var key = (event.key || '').toLowerCase();
			if (key != 'l' && key != 'm') {
				return;
			}
			event.preventDefault();
			if (document.querySelectorAll('#popups .popup').length > 0) {
				//other dialog can be changing the same layer
				return;
			}
			if (key == 'l') {
				this.levels();
			}
			else {
				this.curves();
			}
		}, false);
	}

	levels() {
		this.show_dialog('levels');
	}

	curves() {
		this.show_dialog('curves');
	}

	show_dialog(kind) {
		if (!this.Base_layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		var layer = config.layer;
		//pixels, or gray view of layer mask
		var source = this.Base_layers.get_pixel_source(layer);
		var canvas = document.createElement('canvas');
		canvas.width = layer.width_original;
		canvas.height = layer.height_original;
		var ctx = canvas.getContext('2d');
		var data = null; //not yet drawn changes

		var draw = () => {
			if (data == null) {
				return;
			}
			ctx.globalCompositeOperation = 'copy';
			ctx.drawImage(source, 0, 0);
			ctx.globalCompositeOperation = 'source-over';
			adjust_canvas(ctx, data, { opacity: 1, mode: 'source-over' });
			data = null;
		};
		var is_valid = () => this.Base_layers.get_layer(layer.id) === layer
			&& this.Base_layers.get_pixel_source(layer) === source;
		var restore = () => {
			data = null;
			if (layer.link_canvas === canvas) {
				delete layer.link_canvas;
			}
			config.need_render = true;
		};

		this.Layer_adjustment.open_dialog({
			data: get_default_data(kind),
			get_pixels: () => this.get_small_pixels(source, canvas.width, canvas.height),
			on_preview: function (new_data) {
				//big image can be slower than mouse events: only last change of each frame is drawn
				var is_waiting = data != null;
				data = new_data;
				if (is_waiting) {
					return;
				}
				requestAnimationFrame(() => {
					if (data == null || !is_valid()) {
						return;
					}
					draw();
					layer.link_canvas = canvas;
					config.need_render = true;
				});
			},
			on_finish: function (new_data) {
				restore();
				if (JSON.stringify(new_data) == JSON.stringify(get_default_data(kind))) {
					return;
				}
				if (!is_valid()) {
					alertify.error('Layer was changed while dialog was open, changes were not applied.');
					return;
				}
				data = new_data;
				draw();
				app.State.do_action(
					new app.Actions.Bundle_action(kind, ACTIONS[kind], [
						new app.Actions.Update_layer_image_action(canvas, layer.id),
					])
				);
			},
			on_cancel: restore,
			on_abort: restore,
		});
	}

	/**
	 * returns pixels of image for histogram, only selected part if something is selected
	 *
	 * @returns {Uint8ClampedArray} RGBA
	 */
	get_small_pixels(source, width, height) {
		var selection = app.Selection.get_layer_selection(config.layer, width, height);
		var rect = selection != null && selection.rect != null ? selection.rect : { x: 0, y: 0, width: width, height: height };
		var scale = Math.min(1, HISTOGRAM_SIZE / Math.max(rect.width, rect.height));
		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(rect.width * scale));
		canvas.height = Math.max(1, Math.round(rect.height * scale));
		var ctx = canvas.getContext('2d');
		ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
		if (selection != null && selection.rect != null) {
			ctx.globalCompositeOperation = 'destination-in';
			ctx.drawImage(selection.canvas, 0, 0, canvas.width, canvas.height);
		}
		return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	}

}

export default Image_adjust_class;
