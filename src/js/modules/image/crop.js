import app from './../../app.js';
import config from './../../config.js';

/**
 * Recorded crop (core/base-actions.js), it is not in menu. Crop itself is in tools/crop.js.
 */
class Image_crop_class {

	/**
	 * @param {null} parameter
	 * @param {object} params see get_area()
	 * @returns {Promise<object>} result of State.do_action()
	 */
	crop(parameter, params) {
		return app.GUI.GUI_tools.tools_modules.crop.object.crop(this.get_area(params, config.WIDTH, config.HEIGHT));
	}

	/**
	 * Returns crop area for document of other size: same proportions, same part of all pixels, and center at the same
	 * place, if it fits.
	 *
	 * @param {object} params recorded x, y, width, height, document_width and document_height
	 * @param {int} document_width
	 * @param {int} document_height
	 * @returns {{x: number, y: number, width: number, height: number}}
	 */
	get_area(params, document_width, document_height) {
		var { x, y, width, height } = params || {};
		var old_width = params?.document_width;
		var old_height = params?.document_height;
		if (![x, y, width, height, old_width, old_height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0
			|| height <= 0 || x + width > old_width + 0.01 || y + height > old_height + 0.01) {
			//no-translate BEGIN
			throw new Error('Wrong crop area');
			//no-translate END
		}
		if (old_width == document_width && old_height == document_height) {
			return { x, y, width, height };
		}
		var scale = Math.min(Math.sqrt(document_width * document_height / (old_width * old_height)),
			document_width / width, document_height / height);
		var get_side = (start, size, old_size, new_size) => {
			var result = Math.min(new_size, Math.max(1, Math.round(size * scale)));
			var position = Math.round((start + size / 2) / old_size * new_size - result / 2);
			return [Math.min(new_size - result, Math.max(0, position)), result];
		};
		var [new_x, new_width] = get_side(x, width, old_width, document_width);
		var [new_y, new_height] = get_side(y, height, old_height, document_height);
		return { x: new_x, y: new_y, width: new_width, height: new_height };
	}

}

export default Image_crop_class;
