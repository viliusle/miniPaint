import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Layer_clear_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	clear() {
		if (this.Base_layers.is_group(config.layer)) {
			alertify.error('Group can not be cleared.');
			return;
		}
		return app.State.do_action(
			new app.Actions.Clear_layer_action(config.layer.id)
		);
	}

}

export default Layer_clear_class;