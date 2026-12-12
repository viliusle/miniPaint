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

	preview(params, ctx, width, height, canvas) {
		document.getElementById("pop_data_level").disabled = params.dithering != false;
		super.preview(params, ctx, width, height, canvas);
	}

	change(data, params) {
		var W = data.width;
		var H = data.height;

		var imgData = data.data;
		var grey, c, quant_error, m;
		if (params.dithering !== true) {
			//no differing
			for (var i = 0; i < imgData.length; i += 4) {
				if (imgData[i + 3] == 0)
					continue;	//transparent
				grey = Math.round(0.2126 * imgData[i] + 0.7152 * imgData[i + 1] + 0.0722 * imgData[i + 2]);
				if (grey <= params.level)
					c = 0;
				else
					c = 255;
				imgData[i] = c;
				imgData[i + 1] = c;
				imgData[i + 2] = c;
			}
		}
		else {
			//Floyd–Steinberg dithering
			var imgData2 = new Uint8ClampedArray(imgData.length);
			for (var j = 0; j < H; j++) {
				for (var i = 0; i < W; i++) {
					var k = ((j * (W * 4)) + (i * 4));
					if (imgData[k + 3] == 0)
						continue;	//transparent

					grey = Math.round(0.2126 * imgData[k] + 0.7152 * imgData[k + 1] + 0.0722 * imgData[k + 2]);
					grey = grey + imgData2[k]; //add data shft from previous iterations
					c = Math.floor(grey / 256);
					if (c == 1)
						c = 255;
					imgData[k] = c;
					imgData[k + 1] = c;
					imgData[k + 2] = c;
					quant_error = grey - c;
					if (i + 1 < W) {
						m = k + 4;
						imgData2[m] += Math.round(quant_error * 7 / 16);
					}
					if (i - 1 > 0 && j + 1 < H) {
						m = k - 4 + W * 4;
						imgData2[m] += Math.round(quant_error * 3 / 16);
					}
					if (j + 1 < H) {
						m = k + W * 4;
						imgData2[m] += Math.round(quant_error * 5 / 16);
					}
					if (i + 1 < W && j + 1 < H) {
						m = k + 4 + W * 4;
						imgData2[m] += Math.round(quant_error * 1 / 16);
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
