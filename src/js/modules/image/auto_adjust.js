import app from './../../app.js';
import config from './../../config.js';
import Image_adjust_class from './adjust.js';
import { compile_adjustment, count_histogram, get_auto_levels, get_histogram_total } from './../../libs/adjustments.js';
import { adjust_canvas } from './../../libs/adjustments-gl.js';
import { apply_effect_to_layer } from './../../libs/filters/effect-area.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Image > Auto Adjust Colors, Auto Contrast: levels calculated from histogram, so the darkest pixels become black and
 * the brightest white, and median brightness moves closer to the middle. Auto Adjust Colors does it in each channel
 * separately (removes color cast), Auto Contrast in all channels together (keeps colors).
 */
class Image_autoAdjust_class {

	constructor() {
		this.Image_adjust = new Image_adjust_class();
	}

	auto_adjust() {
		return this.apply({ per_channel: true }, 'Auto Adjust Colors');
	}

	auto_contrast() {
		return this.apply({ per_channel: false }, 'Auto Contrast');
	}

	apply(options, description) {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var layer = app.Layers.get_pixel_layer();
		var width = layer.width_original;
		var height = layer.height_original;
		var selection = app.Selection.get_layer_selection(layer, width, height);
		if (selection != null && selection.rect == null) {
			alertify.error('Selection does not cover the layer.');
			return;
		}

		//without smoothing: averaged pixels would hide the darkest and the brightest ones
		var pixels = this.Image_adjust.get_small_pixels(app.Layers.get_pixel_source(layer), width, height,
			{ smoothing: false });
		var histogram = count_histogram(pixels);
		if (get_histogram_total(histogram) == 0) {
			alertify.error('There are no visible pixels to adjust.');
			return;
		}
		var data = get_auto_levels(histogram, options);
		if (compile_adjustment(data) == null) {
			alertify.message('Colors already use full range, nothing to adjust.');
			return;
		}

		return apply_effect_to_layer(function (canvas) {
			adjust_canvas(canvas.getContext('2d'), data, { opacity: 1, mode: 'source-over' });
			return canvas;
		}, { description: description });
	}

}

export default Image_autoAdjust_class;
