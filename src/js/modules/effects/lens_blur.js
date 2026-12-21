import Base_effect_class from './abstract/effect.js';

/**
 * Lens Blur: blur with hexagonal bokeh, bright spots become bigger
 */
class Effects_lensBlur_class extends Base_effect_class {

	constructor() {
		super('Lens Blur', [
			{name: "radius", title: "Radius:", value: 10, range: [0, 100]},
			{name: "brightness", title: "Brightness:", value: 50, range: [-100, 100]},
			{name: "angle", title: "Angle:", value: 0, range: [0, 60]},
		]);
	}

	lens_blur() {
		return this.start();
	}

	scale_params(params, scale) {
		return { ...params, radius: params.radius * this.get_scale(scale) };
	}

	get_margin(params) {
		return Math.ceil(parseFloat(params.radius) * 2) + 2; //2 passes
	}

	change(canvas, params) {
		return this.apply_glfx(canvas, 'lensBlur', parseFloat(params.radius), parseFloat(params.brightness) / 100,
			parseFloat(params.angle) * Math.PI / 180);
	}

}

export default Effects_lensBlur_class;
