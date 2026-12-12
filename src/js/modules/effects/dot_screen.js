import Base_effect_class from './abstract/effect.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_dotScreen_class extends Base_effect_class {

	constructor() {
		super('Dot Screen', [
			{name: "size", title: "Size:", value: 3, range: [1, 20]},
		]);
	}

	dot_screen() {
		return this.start();
	}

	change(canvas, params, place = whole_place(canvas)) {
		return this.apply_glfx(canvas, 'dotScreen',
			Math.round(place.width / 2) - place.x, Math.round(place.height / 2) - place.y, 0, parseFloat(params.size));
	}

}

export default Effects_dotScreen_class;
