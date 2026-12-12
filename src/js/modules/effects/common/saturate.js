import Effects_common_class from '../abstract/css.js';

class Effects_saturate_class extends Effects_common_class {

	constructor() {
		super('saturate', [
			{name: "value", title: "Percentage:", value: -50, range: [-100, 100]},
		]);
	}

	saturate(filter_id) {
		return this.start(filter_id);
	}

	convert_value(params) {
		return params.value / 100 + 1;
	}

}

export default Effects_saturate_class;
