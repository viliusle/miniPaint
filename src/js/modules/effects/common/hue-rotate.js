import Effects_common_class from '../abstract/css.js';

class Effects_hueRotate_class extends Effects_common_class {

	constructor() {
		super('hue-rotate', [
			{name: "value", title: "Degree:", value: 90, range: [0, 360]},
		]);
	}

	hue_rotate(filter_id) {
		return this.start(filter_id);
	}

	convert_value(params) {
		return params.value + 'deg';
	}

}

export default Effects_hueRotate_class;
