import Effects_common_class from '../abstract/css.js';

class Effects_sepia_class extends Effects_common_class {

	constructor() {
		super('sepia', [
			{name: "value", title: "Percentage:", value: 60, range: [0, 100]},
		]);
	}

	sepia(filter_id) {
		return this.start(filter_id);
	}

}

export default Effects_sepia_class;
