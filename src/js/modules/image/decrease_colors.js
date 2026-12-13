import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Image_adjust_class from './adjust.js';
import ImageFilters from './../../libs/imagefilters.js';
import { build_palette } from './../../libs/quantize.js';
import { apply_filter_to_layer } from './../../libs/filters/filters.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

//longest side of image that is used to choose colors
const SAMPLE_SIZE = 1024;

/**
 * Image > Decrease Color Depth: replaces colors with limited count of colors that fit the image best
 */
class Image_decreaseColors_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Image_adjust = new Image_adjust_class();
	}

	decrease_colors() {
		var _this = this;

		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		//preview and result use the same colors
		var get_palette = this.create_palette_getter(config.layer);

		var settings = {
			title: 'Decrease Color Depth',
			preview: true,
			on_change: function (params, canvas_preview, w, h) {
				var img = canvas_preview.getImageData(0, 0, w, h);
				var [name, args] = _this.get_filter(params, get_palette(params));
				canvas_preview.putImageData(ImageFilters[name](img, ...args), 0, 0);
			},
			params: [
				{name: "colors", title: "Colors:", value: 10, range: [2, 256]},
				{name: "dithering", title: "Dithering:", value: false},
				{name: "greyscale", title: "Greyscale:", value: false},
			],
			on_finish: function (params) {
				//filter runs in workers, history action is done when it finishes
				var [name, args] = _this.get_filter(params, get_palette(params));
				return apply_filter_to_layer(name, args, null, 'Decrease Color Depth');
			},
		};
		this.POP.show(settings);
	}

	/**
	 * returns ImageFilters function and its arguments
	 */
	get_filter(params, palette) {
		return [params.dithering === true ? 'DitherColors' : 'MapColors', [palette, params.greyscale === true]];
	}

	/**
	 * returns function that returns palette for dialog parameters. Last one is remembered.
	 */
	create_palette_getter(layer) {
		layer = app.Layers.get_pixel_layer(layer);
		//without smoothing: it would add colors that image does not have
		var pixels = this.Image_adjust.get_small_pixels(app.Layers.get_pixel_source(layer),
			layer.width_original, layer.height_original, { size: SAMPLE_SIZE, smoothing: false });
		var last_key = null;
		var palette = null;

		return function (params) {
			var count = Math.min(256, Math.max(2, parseInt(params.colors) || 2));
			var greyscale = params.greyscale === true;
			var key = count + ',' + greyscale;
			if (key != last_key) {
				palette = build_palette(pixels, count, greyscale);
				last_key = key;
			}
			return palette;
		};
	}

}

export default Image_decreaseColors_class;
