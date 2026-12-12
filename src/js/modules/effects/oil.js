import { Filter_effect_class } from './abstract/effect.js';

class Effects_oil_class extends Filter_effect_class {

	constructor() {
		super('Oil', 'Oil', [
			{name: "param1", title: "Range:", value: 2, range: [1, 10]},
			{name: "param2", title: "Levels:", value: 32, range: [1, 256]},
		]);
	}

	oil() {
		return this.start();
	}

	filter_args(data, params) {
		return [parseFloat(params.param1), parseInt(params.param2)];
	}

}

export default Effects_oil_class;
