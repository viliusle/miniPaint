import Base_effect_class from './abstract/effect.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_vignette_class extends Base_effect_class {

	constructor() {
		super('Vignette', [
			{name: "param1", title: "Level:", value: 0.5, range: [0, 1], step: 0.01},
			{name: "param2", title: "Size:", value: 0.5, range: [0, 1], step: 0.01},
		]);
	}

	vignette() {
		return this.start();
	}

	change(canvas, params, place = whole_place(canvas)) {
		return this.apply_glfx(canvas, 'vignette', parseFloat(params.param1), parseFloat(params.param2), place);
	}

}

export default Effects_vignette_class;
