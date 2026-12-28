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
				canvas_preview.putImageData(_this.change(img, params), 0, 0);
			},
			params: [
				{name: "color", title: "Color:", value: config.COLOR, type: 'color'},
				{name: "transparency", title: "Transparency threshold:", value: 0, range: [0, 100], comment: '%'},
				{name: "opacity", title: "Opacity threshold:", value: 100, range: [0, 100], comment: '%'},
				{name: "keep_colors", title: "Keep original colors:", value: false},
				{
					title: "Tip:",
					html: '<span class="trn">To keep the original pixels, use a mask instead: Select → Color Range, then Layer → Mask → Add Mask: Hide.</span>',
				},
			],
			on_finish: function (params) {
				return _this.save(params);
			},
		};
		this.POP.show(settings);
	}

	/**
	 * @param {object} params color, transparency and opacity thresholds in %, keep_colors - change only alpha
	 */
	save(params) {
		return apply_pixel_effect_to_layer((data) => this.change(data, params), { description: 'Color to Alpha' });
	}

	/**
	 * same as GIMP: pixels closer to color than transparency threshold become transparent, pixels farther than opacity
	 * threshold stay opaque, opacity of others grows between them.
	 */
	change(data, params) {
		var pixels = data.data;
		var rgb = this.Helper.hexToRgb(params.color);
		var removed = [rgb.r, rgb.g, rgb.b];
		var transparency = (parseFloat(params.transparency) || 0) * 2.55;
		var opacity_threshold = isNaN(parseFloat(params.opacity)) ? 255 : parseFloat(params.opacity) * 2.55;
		var EPSILON = 1e-4;

		for (var i = 0; i < pixels.length; i += 4) {
			if (pixels[i + 3] == 0) {
				continue;
			}
			//smallest opacity that still can give this pixel
			var opacity = 0;
			var opacity_distance = 0;
			for (var c = 0; c < 3; c++) {
				var difference = pixels[i + c] - removed[c];
				var distance = Math.abs(difference);
				var limit = Math.min(opacity_threshold, difference > 0 ? 255 - removed[c] : removed[c]);
				var channel;
				if (distance < transparency + EPSILON) {
					channel = 0;
				}
				else if (distance > opacity_threshold - EPSILON) {
					channel = 1;
				}
				else {
					channel = (distance - transparency) / (limit - transparency);
				}
				if (channel > opacity) {
					opacity = channel;
					opacity_distance = distance;
				}
			}
			if (opacity > 0 && !params.keep_colors) {
				//part of distance below transparency threshold does not count, otherwise colors would be shifted too far
				var scale = transparency / opacity_distance;
				scale += (1 - scale) / opacity;
				for (var c = 0; c < 3; c++) {
					pixels[i + c] = removed[c] + (pixels[i + c] - removed[c]) * scale;
				}
			}
			pixels[i + 3] = Math.round(pixels[i + 3] * opacity);
		}
		return data;
	}

}

export default Tools_colorToAlpha_class;
