import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Layer_adjustment_class from './../layer/adjustment.js';
import { get_default_data, multiply_alpha } from './../../libs/adjustments.js';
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
		var target = config.layer;
		var layer = this.Base_layers.get_pixel_layer(target);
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
		var is_valid = () => this.Base_layers.get_layer(layer.id) === target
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
			//without smoothing: histogram and its Auto button need the darkest and the brightest pixels, not averages
			get_pixels: () => this.get_small_pixels(source, canvas.width, canvas.height, { smoothing: false }),
			pick_color: (x, y) => is_valid() ? this.get_color(layer, source, x, y) : null,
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
				return app.State.do_action(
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
	 * returns color of layer pixels (before changes) at this place of document
	 *
	 * @param {object} layer
	 * @param {CanvasImageSource} source pixels of layer, or its mask
	 * @param {number} x
	 * @param {number} y
	 * @returns {int[]|null} [r, g, b], null if transparent
	 */
	get_color(layer, source, x, y) {
		var canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		var ctx = canvas.getContext('2d');
		ctx.translate(-Math.floor(x), -Math.floor(y));
		//same as layer, without its effects
		this.Base_layers.render_object(ctx, Object.assign({}, layer, {
			type: 'image', //can be mask of adjustment layer
			visible: true,
			opacity: 100,
			composition: 'source-over',
			link: source,
			link_canvas: null,
			mask: null,
			filters: [],
			styles: null,
		}));
		var pixel = ctx.getImageData(0, 0, 1, 1).data;
		return pixel[3] == 0 ? null : [pixel[0], pixel[1], pixel[2]];
	}

	/**
	 * returns pixels of image for histogram, only selected part if something is selected
	 *
	 * @param {CanvasImageSource} source pixels of active layer
	 * @param {int} width
	 * @param {int} height
	 * @param {object} [options]
	 * @param {int} [options.size] max size of result, bigger image is reduced
	 * @param {boolean} [options.smoothing] false: reduced image has only colors of original
	 * @returns {Uint8ClampedArray} RGBA
	 */
	get_small_pixels(source, width, height, { size = HISTOGRAM_SIZE, smoothing = true } = {}) {
		var selection = app.Selection.get_layer_selection(config.layer, width, height);
		var rect = selection != null && selection.rect != null ? selection.rect : { x: 0, y: 0, width: width, height: height };
		var scale = Math.min(1, size / Math.max(rect.width, rect.height));
		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(rect.width * scale));
		canvas.height = Math.max(1, Math.round(rect.height * scale));
		var ctx = canvas.getContext('2d');
		ctx.imageSmoothingEnabled = smoothing;
		ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
		var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		if (selection != null && selection.rect != null) {
			//alpha is multiplied here, not with 'destination-in': canvas stores premultiplied colors, so partly
			//selected pixels (feather) would lose their colors
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(selection.canvas, 0, 0, canvas.width, canvas.height);
			multiply_alpha(pixels, ctx.getImageData(0, 0, canvas.width, canvas.height).data);
		}
		return pixels;
	}

}

export default Image_adjust_class;
