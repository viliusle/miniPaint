import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';

class Layer_move_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	up() {
		app.State.do_action(
			new app.Actions.Reorder_layer_action(config.layer.id, 1)
		);
	}

	down() {
		app.State.do_action(
			new app.Actions.Reorder_layer_action(config.layer.id, -1)
		);
	}

	/**
	 * moves layer above all other layers of its group
	 */
	top() {
		return this.move_to_end(true);
	}

	bottom() {
		return this.move_to_end(false);
	}

	move_to_end(top) {
		var siblings = this.Base_layers.get_siblings(config.layer);
		var last = top ? siblings[0] : siblings[siblings.length - 1];
		if (last === config.layer) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Move_layer_action(config.layer.id, this.Base_layers.get_position_beside(last, top, siblings))
		);
	}
}

export default Layer_move_class;
