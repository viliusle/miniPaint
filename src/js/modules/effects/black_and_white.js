import { Pixel_effect_class } from './abstract/effect.js';
import { get_effect_canvas } from './../../libs/filters/effect-area.js';

class Effects_backAndWhite_class extends Pixel_effect_class {

	constructor() {
		super('Black and White');
	}

	black_and_white() {
		return this.start();
	}

	get_dialog_params(canvas = get_effect_canvas()) {
		return [
			{name: "level", title: "Level:", value: this.get_default_level(canvas), range: [0, 255]},
			{name: "dithering", title: "Dithering:", value: false},
		];
	}

	change(data, params) {
		var W = data.width;
		var H = data.height;
		var imgData = data.data;
		var level = parseInt(params.level);
		var dithering = params.dithering === true;
		//Floyd–Steinberg dithering: error of each pixel is spread to neighbours not processed yet
		var errors = dithering ? new Float32Array(W * H) : null;
		for (var y = 0; y < H; y++) {
			for (var x = 0; x < W; x++) {
				var n = y * W + x;
				var k = n * 4;
				if (imgData[k + 3] == 0)
					continue;	//transparent
				var grey = 0.2126 * imgData[k] + 0.7152 * imgData[k + 1] + 0.0722 * imgData[k + 2];
				if (dithering) {
					grey += errors[n];
				}
				var c = grey <= level ? 0 : 255;
				imgData[k] = c;
				imgData[k + 1] = c;
				imgData[k + 2] = c;
				if (dithering) {
					var error = grey - c;
					if (x + 1 < W)
						errors[n + 1] += error * 7 / 16;
					if (y + 1 < H) {
						if (x > 0)
							errors[n + W - 1] += error * 3 / 16;
						errors[n + W] += error * 5 / 16;
						if (x + 1 < W)
							errors[n + W + 1] += error * 1 / 16;
					}
				}
			}
		}
		return data;
	}

	/**
	 * returns level that separates dark and bright pixels best
	 */
	get_default_level(canvas) {
		var pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
		var histogram = new Array(256).fill(0);
		for (var i = 0; i < pixels.length; i += 4) {
			histogram[Math.round(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2])]++;
		}
		return this.otsu(histogram, canvas.width * canvas.height);
	}

	//http://en.wikipedia.org/wiki/Otsu%27s_Method
	otsu(histogram, total) {
		var sum = 0;
		for (var i = 1; i < 256; ++i)
			sum += i * histogram[i];
		var mB, mF, between;
		var sumB = 0;
		var wB = 0;
		var wF = 0;
		var max = 0;
		var threshold = 0;
		for (var i = 0; i < 256; ++i) {
			wB += histogram[i];
			if (wB == 0)
				continue;
			wF = total - wB;
			if (wF == 0)
				break;
			sumB += i * histogram[i];
			mB = sumB / wB;
			mF = (sum - sumB) / wF;
			between = wB * wF * Math.pow(mB - mF, 2);
			if (between > max) {
				max = between;
				threshold = i;
			}
		}
		return threshold;
	}

}

export default Effects_backAndWhite_class;
