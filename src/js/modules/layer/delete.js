import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';

class Layer_delete_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * deletes active layer, or all selected layers
	 */
	delete() {
		var layers = this.Base_layers.get_selected_top_layers();
		if (layers.length <= 1) {
			return app.State.do_action(
				new app.Actions.Delete_layer_action(config.layer.id)
			);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('delete_layers', 'Delete Layers',
				layers.map((layer) => new app.Actions.Delete_layer_action(layer.id)))
		);
	}

}

export default Layer_delete_class;
