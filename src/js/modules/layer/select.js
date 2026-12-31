import app from './../../app.js';
import config from './../../config.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Recorded selecting of layers (core/base-actions.js), it is not in menu.
 */
class Layer_select_class {

	/**
	 * @param {null} parameter
	 * @param {object} params see app.Recorder.get_selected_params()
	 * @returns {Promise<object|undefined>} result of State.do_action(), if other layer became active
	 */
	async select(parameter, params) {
		var layers = app.Layers.get_sorted_layers().reverse();
		var others = String(params?.selected ?? '').split(',').filter((value) => value != '');
		var [layer, ...selected] = [params?.position, ...others]
			.map((position) => /^\d+$/.test(position) ? layers[position] : undefined);
		if (layer == undefined || selected.includes(undefined)) {
			alertify.error('Layer was not found.');
			return;
		}
		var result;
		if (layer !== config.layer) {
			result = await app.Layers.select(layer.id);
		}
		app.Layers.set_extra_selection(selected.map((item) => item.id));
		return result;
	}

}

export default Layer_select_class;
