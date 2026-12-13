import config from './../../../config.js';
import Effects_common_class from '../abstract/css.js';

/**
 * Old shadow layer filter: not in menu (use Layer Style > Drop Shadow), kept for documents that have it.
 */
class Effects_shadow_class extends Effects_common_class {

	constructor() {
		super('shadow', [
			{name: "x", title: "Offset X:", value: 10, range: [-100, 100]},
			{name: "y", title: "Offset Y:", value: 10, range: [-100, 100]},
			{name: "value", title: "Radius:", value: 5, range: [0, 100]},
			{name: "color", title: "Color:", value: "#000000", type: 'color'},
		], { x: 5, y: 5 });
		this.css_function = 'drop-shadow';
		this.preview_padding = 20;
	}

	shadow(filter_id) {
		return this.start(filter_id);
	}

	get_margin(params) {
		//value is standard deviation of blur
		return Math.ceil(Math.max(Math.abs(params.x), Math.abs(params.y)) + params.value * 3) + 2;
	}

	convert_value(params, size) {
		var { x, y, value, color } = params;
		if (size) {
			//adapt size to real canvas dimensions
			x *= size.width / config.WIDTH;
			y *= size.height / config.HEIGHT;
			value *= (size.width / size.height) / (config.WIDTH / config.HEIGHT);
		}
		return x + 'px ' + y + 'px ' + value + 'px ' + color;
	}

}

export default Effects_shadow_class;
