import Effects_common_class from '../abstract/css.js';

class Effects_blur_class extends Effects_common_class {

	constructor() {
		super('blur', [
			{name: "value", title: "Percentage:", value: 5, range: [0, 50]},
		]);
	}

	blur(filter_id) {
		return this.start(filter_id);
	}

	get_margin(params) {
		//value is standard deviation
		return Math.ceil(params.value * 3) + 2;
	}

	convert_value(params, scale) {
		//small image: radius in its pixels
		return params.value * (scale ? Math.sqrt(scale.x * scale.y) : 1) + 'px';
	}

}

export default Effects_blur_class;
