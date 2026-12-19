import Base_effect_class from './abstract/effect.js';
import { whole_place } from './../../libs/filters/effect-area.js';

/**
 * Hexagonal Pixelate: image is made of hexagons, each has color of pixel in its center
 */
class Effects_hexagonalPixelate_class extends Base_effect_class {

	constructor() {
		super('Hexagonal Pixelate', [
			{name: "size", title: "Size:", value: 10, range: [2, 200]},
		]);
	}

	hexagonal_pixelate() {
		return this.start();
	}

	scale_params(params, scale) {
		return { ...params, size: params.size * this.get_scale(scale) };
	}

	get_margin(params) {
		return Math.ceil(parseFloat(params.size)) + 2;
	}

	change(canvas, params, place = whole_place(canvas)) {
		//grid starts at corner of layer
		return this.apply_glfx(canvas, 'hexagonalPixelate', -place.x, -place.y, parseFloat(params.size));
	}

}

export default Effects_hexagonalPixelate_class;
