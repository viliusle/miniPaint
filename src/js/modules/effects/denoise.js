import Base_effect_class from './abstract/effect.js';

class Effects_denoise_class extends Base_effect_class {

	constructor() {
		super('Denoise', [
			{name: "param1", title: "Exponent:", value: 20, range: [0, 50]},
		]);
	}

	denoise() {
		return this.start();
	}

	get_margin() {
		return 8; //2 passes of 9 x 9 pixels
	}

	change(canvas, params) {
		return this.apply_glfx(canvas, 'denoise', parseFloat(params.param1));
	}

}

export default Effects_denoise_class;
