import config from './../../../config.js';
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

	convert_value(params, size) {
		//adapt size to real canvas dimensions
		var scale = size ? (size.width / size.height) / (config.WIDTH / config.HEIGHT) : 1;
		return params.value * scale + 'px';
	}

}

export default Effects_blur_class;
