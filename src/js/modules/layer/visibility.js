import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';

class Layer_visibility_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * hides or shows active layer, and all other selected layers: they get new state of active one
	 */
	toggle() {
		var visible = config.layer.visible == false;
		var layers = this.Base_layers.get_selected_layers().filter((layer) => (layer.visible != false) != visible);
		if (layers.length == 1) {
			return app.State.do_action(
				new app.Actions.Toggle_layer_visibility_action(layers[0].id)
			);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('toggle_layer_visibility', visible ? 'Show Layers' : 'Hide Layers',
				layers.map((layer) => new app.Actions.Toggle_layer_visibility_action(layer.id)))
		);
	}

}

export default Layer_visibility_class;
