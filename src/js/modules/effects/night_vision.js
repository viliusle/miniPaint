import Base_effect_class from './abstract/effect.js';
import ImageFilters from './../../libs/imagefilters.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_nightVision_class extends Base_effect_class {

	constructor() {
		super('Night Vision');
	}

	night_vision() {
		return this.start();
	}

	change(canvas, params, place = whole_place(canvas)) {
		//green overlay, then darker
		var ctx = canvas.getContext('2d');
		var data = ctx.getImageData(0, 0, canvas.width, canvas.height);
		data = ImageFilters.ColorTransformFilter(data, 1, 1, 1, 1, 0, 100, 0, 1);
		data = ImageFilters.HSLAdjustment(data, 0, 0, -50);
		ctx.putImageData(data, 0, 0);

		return this.apply_glfx(canvas, 'vignette', 0.2, 0.9, place);
	}

}

export default Effects_nightVision_class;
