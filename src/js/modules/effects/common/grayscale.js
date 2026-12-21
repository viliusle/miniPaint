import Effects_common_class from '../abstract/css.js';

class Effects_grayscale_class extends Effects_common_class {

	constructor() {
		super('grayscale', [
			{name: "value", title: "Percentage:", value: 100, range: [0, 100]},
		]);
	}

	grayscale(filter_id) {
		return this.start(filter_id);
	}

}

export default Effects_grayscale_class;
