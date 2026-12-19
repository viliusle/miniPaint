import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import { apply_pixel_effect_to_layer } from './../../libs/filters/effect-area.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Tools_replaceColor_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
	}

	replace_color() {
		var _this = this;

		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var settings = {
			title: 'Replace Color',
			preview: true,
			on_change: function (params, canvas_preview, w, h) {
				var img = canvas_preview.getImageData(0, 0, w, h);
				var data = _this.do_replace(img, params);
				canvas_preview.putImageData(data, 0, 0);
			},
			params: [
				{name: "target", title: "Target:", value: config.COLOR, type: 'color'},
				{name: "replacement", title: "Replacement:", value: '#ff0000', type: 'color'},
				{name: "power", title: "Power:", value: "20", range: [0, 255]},
				{name: "alpha", title: "Alpha:", value: "255", range: [0, 255]},
				{name: "mode", title: "Mode:", values: ['Advanced', 'Simple']},
			],
			on_finish: function (params) {
				return _this.save(params);
			},
		};
		this.POP.show(settings);
	}

	save(params) {
		return apply_pixel_effect_to_layer((data) => this.do_replace(data, params), { description: 'Replace Color' });
	}

	/**
	 * lightness of replaced pixel: target lightness becomes replacement lightness, black and white stay the same (unless
	 * they are the target), so dark noise and shades of target keep their look
	 *
	 * @param {number} l lightness of pixel, 0-1
	 * @param {number} target lightness of target color
	 * @param {number} replacement lightness of replacement color
	 * @returns {number}
	 */
	map_lightness(l, target, replacement) {
		if (l <= target && target > 0)
			return l * replacement / target;
		if (target >= 1)
			return replacement;
		return replacement + (l - target) * (1 - replacement) / (1 - target);
	}

	do_replace(data, params) {
		var target = params.target;
		var replacement = params.replacement;
		var power = parseFloat(params.power);
		var alpha = parseFloat(params.alpha);
		var mode = params.mode;

		var imgData = data.data;
		var target_rgb = this.Helper.hexToRgb(target);
		var target_hsl = this.Helper.rgbToHsl(target_rgb.r, target_rgb.g, target_rgb.b);
		var target_normalized = this.Helper.hslToRgb(target_hsl.h, target_hsl.s, 0.5);

		var replacement_rgb = this.Helper.hexToRgb(replacement);
		var replacement_hsl = this.Helper.rgbToHsl(replacement_rgb.r, replacement_rgb.g, replacement_rgb.b);

		for (var i = 0; i < imgData.length; i += 4) {
			if (imgData[i + 3] == 0)
				continue;	//transparent

			if (mode == 'Simple') {
				//simple replace

				//calculate difference from requested color, and change alpha
				var diff = (Math.abs(imgData[i] - target_rgb.r)
					+ Math.abs(imgData[i + 1] - target_rgb.g)
					+ Math.abs(imgData[i + 2] - target_rgb.b)) / 3;
				if (diff > power)
					continue;

				imgData[i] = replacement_rgb.r;
				imgData[i + 1] = replacement_rgb.g;
				imgData[i + 2] = replacement_rgb.b;
				if (alpha < 255)
					imgData[i + 3] = Math.round(imgData[i + 3] * alpha / 255);
			}
			else {
				//advanced replace using HSL
				
				var hsl = this.Helper.rgbToHsl(imgData[i], imgData[i + 1], imgData[i + 2]);
				var normalized = this.Helper.hslToRgb(hsl.h, hsl.s, 0.5);
				var diff = (Math.abs(normalized.r - target_normalized.r)
					+ Math.abs(normalized.g - target_normalized.g)
					+ Math.abs(normalized.b - target_normalized.b)) / 3;
				if (diff > power)
					continue;

				//change to new color with existing luminance
				var normalized_final = this.Helper.hslToRgb(
					replacement_hsl.h,
					replacement_hsl.s,
					this.map_lightness(hsl.l, target_hsl.l, replacement_hsl.l)
				);

				imgData[i] = normalized_final.r;
				imgData[i + 1] = normalized_final.g;
				imgData[i + 2] = normalized_final.b;
				if (alpha < 255)
					imgData[i + 3] = Math.round(imgData[i + 3] * alpha / 255);
			}
		}
		return data;
	}

}

export default Tools_replaceColor_class;