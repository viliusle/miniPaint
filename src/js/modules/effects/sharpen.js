import { Filter_effect_class } from './abstract/effect.js';

class Effects_sharpen_class extends Filter_effect_class {

	constructor() {
		super('Sharpen', 'Sharpen', [
			{name: "param1", title: "Factor:", value: 3, range: [1, 10], step: 0.1},
		]);
	}

	sharpen() {
		return this.start();
	}

	filter_args(data, params) {
		return [parseFloat(params.param1)];
	}

}

export default Effects_sharpen_class;
