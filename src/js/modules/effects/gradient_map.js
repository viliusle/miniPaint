import { Pixel_effect_class } from './abstract/effect.js';
import Helper_class from './../../libs/helpers.js';

const Helper = new Helper_class();

/**
 * Gradient Map: brightness of pixel selects color of gradient from shadows to highlights color
 */
class Effects_gradientMap_class extends Pixel_effect_class {

	constructor() {
		super('Gradient Map', [
			{name: "shadows", title: "Shadows:", value: "#1d1a5c", type: 'color'},
			{name: "highlights", title: "Highlights:", value: "#ffc04d", type: 'color'},
			{name: "reverse", title: "Reverse:", value: false},
		]);
	}

	gradient_map() {
		return this.start();
	}

	change(data, params) {
		var from = Helper.hexToRgb(params.shadows);
		var to = Helper.hexToRgb(params.highlights);
		if (params.reverse === true) {
			[from, to] = [to, from];
		}
		//color for each brightness
		var map = new Uint8ClampedArray(256 * 3);
		for (var i = 0; i < 256; i++) {
			map[i * 3] = from.r + (to.r - from.r) * i / 255;
			map[i * 3 + 1] = from.g + (to.g - from.g) * i / 255;
			map[i * 3 + 2] = from.b + (to.b - from.b) * i / 255;
		}
		var pixels = data.data;
		for (var i = 0; i < pixels.length; i += 4) {
			var grey = Math.round(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) * 3;
			pixels[i] = map[grey];
			pixels[i + 1] = map[grey + 1];
			pixels[i + 2] = map[grey + 2];
		}
		return data;
	}

}

export default Effects_gradientMap_class;
