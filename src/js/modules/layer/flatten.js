import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Layer_flatten_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	flatten() {
		//create tmp canvas
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext("2d");

		//paint layers
		this.Base_layers.convert_layers_to_canvas(ctx, null, false);

		//create requested layer
		var params = [];
		params.type = 'image';
		params.name = 'Merged';
		params.parent_id = 0;
		params.data = canvas;

		//remove rest of layers
		let delete_actions = [];
		for (var i = config.layers.length - 1; i >= 0; i--) {
			if (this.Base_layers.get_parent(config.layers[i]) != null) {
				//deleted with its group
				continue;
			}
			delete_actions.push(new app.Actions.Delete_layer_action(config.layers[i].id));
		}
		// Run actions
		var result = app.State.do_action(
			new app.Actions.Bundle_action('flatten_image', 'Flatten Image', [
				new app.Actions.Insert_layer_action(params),
				...delete_actions
			]),
			{ ignore_locks: true }
		);

		canvas.width = 1;
		canvas.height = 1;
		return result;
	}

}

export default Layer_flatten_class;