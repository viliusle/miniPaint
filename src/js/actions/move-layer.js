import app from '../app.js';
import { Base_action } from './base.js';

export class Move_layer_action extends Base_action {
	/**
	 * Moves layer to other place in the layer stack, also to other group
	 *
	 * @param {int} layer_id
	 * @param {object} position {parent_id, order}, see Base_layers_class.get_position_beside(), get_position_inside()
	 */
	constructor(layer_id, position) {
		super('move_layer_to', 'Move Layer');
		this.layer_id = parseInt(layer_id);
		this.position = { parent_id: position.parent_id, order: position.order };
		this.layer = null;
		this.old_position = null;
	}

	async do() {
		super.do();
		const layer = app.Layers.get_layer(this.layer_id);
		if (!layer) {
			throw new Error('Aborted - layer with specified id doesn\'t exist');
		}
		if ([layer, ...app.Layers.get_group_layers(layer)].some((item) => item.id == this.position.parent_id)) {
			throw new Error('Aborted - group can not be moved into itself');
		}
		this.layer = layer;
		this.old_position = { parent_id: layer.parent_id, order: layer.order };
		Object.assign(layer, this.position);

		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	async undo() {
		super.undo();
		if (this.layer) {
			Object.assign(this.layer, this.old_position);
			this.layer = null;
			this.old_position = null;
		}
		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	free() {
		this.layer = null;
		this.old_position = null;
	}
}
