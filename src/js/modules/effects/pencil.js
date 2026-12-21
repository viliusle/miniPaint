import Base_effect_class from './abstract/effect.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_pencil_class extends Base_effect_class {

	constructor() {
		super('Pencil');
	}

	pencil() {
		return this.start();
	}

	/**
	 * line width, depends on size of whole layer
	 */
	get_offset(size) {
		return Math.ceil(Math.min(size.width, size.height) / 1000);
	}

	/**
	 * image is compared with its copy moved to left and top
	 */
	get_margin() {
		return (area, size) => {
			var offset = this.get_offset(size);
			return { x: area.x, y: area.y, width: area.width + offset, height: area.height + offset };
		};
	}

	change(canvas, params, place = whole_place(canvas)) {
		var offset = this.get_offset(place);

		//create second copy
		var result = document.createElement('canvas');
		result.width = canvas.width;
		result.height = canvas.height;
		var ctx = result.getContext('2d');
		ctx.drawImage(canvas, -offset, -offset);

		//merge
		ctx.globalCompositeOperation = "difference";
		ctx.drawImage(canvas, 0, 0);
		ctx.globalCompositeOperation = "source-over";

		//apply more effects
		ctx.filter = 'brightness(2) invert(1) grayscale(1)';
		ctx.drawImage(result, 0, 0);
		return result;
	}

}

export default Effects_pencil_class;
