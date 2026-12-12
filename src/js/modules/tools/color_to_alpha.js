import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import { apply_pixel_effect_to_layer } from './../../libs/filters/effect-area.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Tools > Color to Alpha: removes color, as if image was painted over it. Image placed on background of this color looks
 * the same as before.
 */
class Tools_colorToAlpha_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
	}

	color_to_alpha() {
		var _this = this;

		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var settings = {
			title: 'Color to Alpha',
			preview: true,
			on_change: function (params, canvas_preview, w, h) {
				var img = canvas_preview.getImageData(0, 0, w, h);
				canvas_preview.putImageData(_this.change(img, params.color), 0, 0);
			},
			params: [
				{name: "color", title: "Color:", value: config.COLOR, type: 'color'},
			],
			on_finish: function (params) {
				return _this.save(params.color);
			},
		};
		this.POP.show(settings);
	}

	save(color) {
		return apply_pixel_effect_to_layer((data) => this.change(data, color), { description: 'Color to Alpha' });
	}

	change(data, color) {
		var pixels = data.data;
		var rgb = this.Helper.hexToRgb(color);
		var removed = [rgb.r, rgb.g, rgb.b];

		for (var i = 0; i < pixels.length; i += 4) {
			if (pixels[i + 3] == 0) {
				continue;
			}
			//smallest opacity that still can give this pixel
			var opacity = 0;
			for (var c = 0; c < 3; c++) {
				var difference = pixels[i + c] - removed[c];
				var limit = difference > 0 ? 255 - removed[c] : removed[c];
				if (difference != 0) {
					opacity = Math.max(opacity, Math.abs(difference) / limit);
				}
			}
			if (opacity > 0) {
				for (var c = 0; c < 3; c++) {
					pixels[i + c] = removed[c] + (pixels[i + c] - removed[c]) / opacity;
				}
			}
			pixels[i + 3] = Math.round(pixels[i + 3] * opacity);
		}
		return data;
	}

}

export default Tools_colorToAlpha_class;
