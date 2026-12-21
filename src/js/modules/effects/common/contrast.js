import Effects_common_class from '../abstract/css.js';

class Effects_contrast_class extends Effects_common_class {

	constructor() {
		super('contrast', [
			{name: "value", title: "Percentage:", value: 40, range: [-100, 100]},
		]);
	}

	contrast(filter_id) {
		return this.start(filter_id);
	}

	convert_value(params) {
		return params.value / 100 + 1;
	}

}

export default Effects_contrast_class;
