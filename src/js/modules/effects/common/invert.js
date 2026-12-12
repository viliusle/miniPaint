import Effects_common_class from '../abstract/css.js';

class Effects_invert_class extends Effects_common_class {

	constructor() {
		super('invert', [
			{name: "value", title: "Percentage:", value: 100, range: [0, 100]},
		]);
	}

	invert(filter_id) {
		return this.start(filter_id);
	}

}

export default Effects_invert_class;
