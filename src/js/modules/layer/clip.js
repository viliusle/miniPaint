import app from './../../app.js';
import Base_layers_class from './../../core/base-layers.js';

/**
 * clipping: layer is visible only inside of layer below, see "clipped" in core/base-layers.js
 */
class Layer_clip_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * @returns {boolean} true if active layer and other selected layers are clipped
	 */
	is_clipped() {
		return this.Base_layers.get_selected_top_layers().every((layer) => layer.clipped === true);
	}

	/**
	 * clips active layer and other selected layers to layer below, or releases them if all of them are clipped
	 */
	clip() {
		var layers = this.Base_layers.get_selected_top_layers();
		var clipped = !this.is_clipped();
		return app.State.do_action(
			new app.Actions.Bundle_action('clip_layer', 'Clip to layer below', layers
				.filter((layer) => (layer.clipped === true) != clipped)
				.map((layer) => new app.Actions.Update_layer_action(layer.id, { clipped: clipped })))
		);
	}

}

export default Layer_clip_class;
