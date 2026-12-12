import Effects_common_class from '../abstract/css.js';

class Effects_brightness_class extends Effects_common_class {

	constructor() {
		super('brightness', [
			{name: "value", title: "Percentage:", value: 50, range: [-100, 100]},
		], { value: 30 });
	}

	brightness(filter_id) {
		return this.start(filter_id);
	}

	convert_value(params) {
		return params.value / 100 + 1;
	}

}

export default Effects_brightness_class;
