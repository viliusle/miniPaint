import app from './../../app.js';
import config from './../../config.js';
import Image_adjust_class from './adjust.js';
import { compile_adjustment, count_histogram, get_auto_levels } from './../../libs/adjustments.js';
import { adjust_canvas } from './../../libs/adjustments-gl.js';
import { apply_effect_to_layer } from './../../libs/filters/effect-area.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Image > Auto Adjust Colors: levels calculated from histogram, so in each channel the darkest pixels become black and the
 * brightest white.
 */
class Image_autoAdjust_class {

	constructor() {
		this.Image_adjust = new Image_adjust_class();
	}

	auto_adjust() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var layer = app.Layers.get_pixel_layer();
		var pixels = this.Image_adjust.get_small_pixels(app.Layers.get_pixel_source(layer),
			layer.width_original, layer.height_original);
		var data = get_auto_levels(count_histogram(pixels));
		if (compile_adjustment(data) == null) {
			alertify.message('Colors already use full range, nothing to adjust.');
			return;
		}

		return apply_effect_to_layer(function (canvas) {
			adjust_canvas(canvas.getContext('2d'), data, { opacity: 1, mode: 'source-over' });
			return canvas;
		}, { description: 'Auto Adjust Colors' });
	}

}

export default Image_autoAdjust_class;
