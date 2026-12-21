import { Filter_effect_class } from './abstract/effect.js';

class Effects_mosaic_class extends Filter_effect_class {

	constructor() {
		super('Mosaic', 'Mosaic', [
			{name: "size", title: "Size:", value: 10, range: [1, 100]},
		]);
	}

	mosaic() {
		return this.start();
	}

	filter_args(data, params) {
		//convert % to px
		return [Math.round(Math.min(data.width, data.height) * parseFloat(params.size) / 100)];
	}

}

export default Effects_mosaic_class;
