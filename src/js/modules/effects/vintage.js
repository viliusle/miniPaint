import config from './../../config.js';
import Base_effect_class from './abstract/effect.js';
import Vintage_class from './../../libs/vintage.js';

class Effects_vintage_class extends Base_effect_class {

	constructor() {
		super('Vintage', [
			{name: "level", title: "Level:", value: 50, range: [0, 100]},
		]);
		this.Vintage = new Vintage_class(config.WIDTH, config.HEIGHT);
	}

	vintage() {
		//preview and result have the same random values
		this.Vintage.reset_random_values(config.WIDTH, config.HEIGHT);
		return this.start();
	}

	change(canvas, params, place) {
		this.Vintage.apply_all(canvas, parseInt(params.level), place);
		return canvas;
	}

}

export default Effects_vintage_class;
