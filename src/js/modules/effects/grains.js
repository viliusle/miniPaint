import { Pixel_effect_class } from './abstract/effect.js';

class Effects_grains_class extends Pixel_effect_class {

	constructor() {
		super('Add Noise', [
			{name: "level", title: "Level:", value: 30, range: [0, 100]},
			{name: "monochrome", title: "Monochrome:", value: true},
		]);
	}

	grains() {
		return this.start();
	}

	/**
	 * adds random noise: pixels get lighter or darker by up to level, in all channels equally if monochrome
	 */
	change(data, params) {
		var level = parseInt(params.level);
		if (level == 0)
			return data;
		var monochrome = params.monochrome !== false;
		var pixels = data.data;
		var random = () => Math.round((Math.random() * 2 - 1) * level);
		for (var i = 0; i < pixels.length; i += 4) {
			if (pixels[i + 3] == 0)
				continue;	//transparent
			var delta = random();
			pixels[i] += delta; //Uint8ClampedArray clamps to 0..255
			pixels[i + 1] += monochrome ? delta : random();
			pixels[i + 2] += monochrome ? delta : random();
		}
		return data;
	}

}

export default Effects_grains_class;
