import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';

/**
 * layer lock: locked layers can not be changed, moved or deleted, see Base_layers_class.is_locked()
 */
class Layer_lock_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * locks or unlocks layer. If it is one of selected layers, all of them get its new state.
	 *
	 * @param {int} id layer id, default active layer
	 */
	async toggle(id = null) {
		//free transform is applied before
		await app.GUI.finish_tool_changes();
		var layer = id == null ? config.layer : this.Base_layers.get_layer(id);
		if (layer == null) {
			return;
		}
		var locked = layer.locked !== true;
		var layers = [layer];
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length > 1 && selected.includes(layer)) {
			layers = selected;
		}
		layers = layers.filter((item) => (item.locked === true) != locked);
		if (layers.length == 0) {
			return;
		}

		var names = locked ? ['Lock Layer', 'Lock Layers'] : ['Unlock Layer', 'Unlock Layers'];
		return app.State.do_action(
			new app.Actions.Bundle_action(locked ? 'lock_layer' : 'unlock_layer', names[layers.length > 1 ? 1 : 0], [
				new app.Actions.Refresh_layers_gui_action('undo'),
				...layers.map((item) => new app.Actions.Update_layer_action(item.id, { locked: locked })),
				new app.Actions.Refresh_layers_gui_action('do'),
			])
		);
	}

}

export default Layer_lock_class;
