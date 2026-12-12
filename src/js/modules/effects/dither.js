import { Filter_effect_class } from './abstract/effect.js';

class Effects_dither_class extends Filter_effect_class {

	constructor() {
		super('Dither', 'Dither', [
			{name: "param1", title: "Levels:", value: 8, range: [2, 32]},
		]);
	}

	dither() {
		return this.start();
	}

	filter_args(data, params) {
		return [parseFloat(params.param1)];
	}

}

export default Effects_dither_class;
