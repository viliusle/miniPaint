import Base_effect_class from './../effects/abstract/effect.js';

/**
 * Image > Vibrance: raises saturation of less saturated colors more
 */
class Image_vibrance_class extends Base_effect_class {

	constructor() {
		super('Vibrance', [
			{name: "level", title: "Level:", value: 0.5, range: [-1, 1], step: 0.01},
		]);
	}

	vibrance() {
		return this.start();
	}

	change(canvas, params) {
		return this.apply_glfx(canvas, 'vibrance', parseFloat(params.level));
	}

}

export default Image_vibrance_class;
