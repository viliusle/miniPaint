import app from '../app.js';
import { Base_action } from './base.js';

export class Reorder_layer_action extends Base_action {
	/**
	 * Reorder layer up or down in the layer stack: to other side of next layer, into next group (if it is not
	 * collapsed), or out of its group
	 *
	 * @param {int} layer_id
	 * @param {int} direction
	 */
	constructor(layer_id, direction) {
		super('reorder_layer', 'Reorder Layer');
		this.layer_id = parseInt(layer_id);
		this.direction = direction;
		this.old_positions = null; // {layer, parent_id, order}
	}

	async do() {
		super.do();
		const layer = app.Layers.get_layer(this.layer_id);
		if (!layer) {
			throw new Error('Aborted - layer with specified id doesn\'t exist');
		}
		const up = !(this.direction < 0);
		const siblings = app.Layers.get_siblings(layer);
		const target = siblings[siblings.indexOf(layer) + (up ? -1 : 1)];
		const parent = app.Layers.get_parent(layer);
		const old_positions = [layer, target].filter(Boolean)
			.map((item) => ({ layer: item, parent_id: item.parent_id, order: item.order }));

		if (target && app.Layers.is_group(target) && !target.params.collapsed) {
			Object.assign(layer, app.Layers.get_position_inside(target, !up));
		}
		else if (target) {
			[layer.order, target.order] = [target.order, layer.order];
		}
		else if (parent) {
			Object.assign(layer, app.Layers.get_position_beside(parent, up));
		}
		else {
			throw new Error('Aborted - layer has nowhere to move');
		}
		this.old_positions = old_positions;

		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	async undo() {
		super.undo();
		for (let { layer, parent_id, order } of this.old_positions || []) {
			Object.assign(layer, { parent_id, order });
		}
		this.old_positions = null;
		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	free() {
		this.old_positions = null;
	}
}
