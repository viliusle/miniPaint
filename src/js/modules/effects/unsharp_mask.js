import Base_effect_class from './abstract/effect.js';

/**
 * Unsharp Mask: difference between image and its blurred copy is added to image
 */
class Effects_unsharpMask_class extends Base_effect_class {

	constructor() {
		super('Unsharp Mask', [
			{name: "amount", title: "Amount:", value: 100, range: [0, 500]},
			{name: "radius", title: "Radius:", value: 3, range: [0.5, 100], step: 0.1},
		]);
	}

	unsharp_mask() {
		return this.start();
	}

	scale_params(params, scale) {
		return { ...params, radius: params.radius * this.get_scale(scale) };
	}

	get_margin(params) {
		return Math.ceil(parseFloat(params.radius)) + 2; //blur in 2 directions
	}

	change(canvas, params) {
		return this.apply_glfx(canvas, 'unsharpMask', parseFloat(params.radius), parseFloat(params.amount) / 100);
	}

}

export default Effects_unsharpMask_class;
