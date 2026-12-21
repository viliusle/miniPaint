import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';

/**
 * Layer > Arrange: moves active layer, or all selected layers (each in its own group), like in Photoshop
 */
class Layer_move_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	up() {
		return this.move_step(true);
	}

	down() {
		return this.move_step(false);
	}

	/**
	 * moves layers one step: to other side of next layer, into next group or out of group (see
	 * Reorder_layer_action). Neighbour layers that are selected move together, layer at the end stays.
	 *
	 * @param {boolean} up
	 */
	move_step(up) {
		var layers = this.Base_layers.get_selected_top_layers();
		if (layers.length <= 1) {
			return app.State.do_action(
				new app.Actions.Reorder_layer_action(config.layer.id, up ? 1 : -1)
			);
		}
		if (!up) {
			layers.reverse();
		}
		//first layers in direction of moving
		var stuck = [];
		for (var layer of layers) {
			var siblings = this.Base_layers.get_siblings(layer);
			var next = siblings[siblings.indexOf(layer) + (up ? -1 : 1)];
			if ((next == null && this.Base_layers.get_parent(layer) == null) || stuck.includes(next)) {
				stuck.push(layer);
			}
		}
		var moved = layers.filter((layer) => !stuck.includes(layer));
		if (moved.length == 0) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('reorder_layer', 'Reorder Layers',
				moved.map((layer) => new app.Actions.Reorder_layer_action(layer.id, up ? 1 : -1)))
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

	/**
	 * moves selected layers to top or bottom of their groups, same sequence
	 *
	 * @param {boolean} top
	 */
	move_to_end(top) {
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length == 0) {
			selected = [config.layer];
		}
		var actions = [];
		var parents = [...new Set(selected.map((layer) => this.Base_layers.get_parent(layer)))];
		for (var parent of parents) {
			var siblings = this.Base_layers.get_children(parent);
			var layers = selected.filter((layer) => siblings.includes(layer));
			var others = siblings.filter((layer) => !layers.includes(layer));
			var end = top ? siblings.slice(0, layers.length) : siblings.slice(siblings.length - layers.length);
			if (others.length == 0 || end.every((layer, index) => layer === layers[index])) {
				//already there
				continue;
			}
			var last = top ? others[0] : others[others.length - 1];
			var positions = this.Base_layers.get_positions_for(layers,
				this.Base_layers.get_position_beside(last, top, others));
			layers.forEach((layer, index) => actions.push(new app.Actions.Move_layer_action(layer.id, positions[index])));
		}
		if (actions.length == 0) {
			return;
		}
		if (actions.length == 1) {
			return app.State.do_action(actions[0]);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('move_layers', 'Move Layers', actions)
		);
	}
}

export default Layer_move_class;
