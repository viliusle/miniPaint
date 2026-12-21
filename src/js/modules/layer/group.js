import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import { PASS_THROUGH, get_ancestors } from './../../libs/layer-groups.js';
import { NO_POSITION } from './mask.js';

var instance = null;

/**
 * Layer > Group: layer groups, see libs/layer-groups.js. Opacity, composition, filters and visibility of group are
 * changed same way as of other layers.
 */
class Layer_group_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
	}

	/**
	 * returns action that adds empty group
	 *
	 * @param {{parent_id: int, order: number}} position
	 */
	get_insert_action(position) {
		var id = this.Base_layers.auto_increment;
		return new app.Actions.Insert_layer_action({
			id: id,
			type: 'group',
			name: 'Group #' + id,
			composition: PASS_THROUGH,
			color: null,
			...NO_POSITION,
			...position,
		}, false);
	}

	/**
	 * adds empty group above active layer
	 */
	new() {
		return app.State.do_action(
			new app.Actions.Bundle_action('new_group', 'New group', [
				this.get_insert_action(this.Base_layers.get_position_above(config.layer)),
			])
		);
	}

	/**
	 * Puts active layer into new group. Layers clipped to each other are moved together. If several layers are
	 * selected, all of them are put into new group, at place of top one.
	 */
	group() {
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length > 1) {
			return this.group_layers(selected);
		}
		var siblings = this.Base_layers.get_siblings(config.layer);
		var first = siblings.indexOf(config.layer);
		var last = first;
		while (first > 0 && siblings[first - 1].composition === 'source-atop') {
			first--;
		}
		while (last < siblings.length - 1 && siblings[last].composition === 'source-atop') {
			last++;
		}
		var layers = siblings.slice(first, last + 1);

		var insert_action = this.get_insert_action({
			parent_id: this.Base_layers.get_parent(config.layer)?.id || 0,
			order: layers[0].order,
		});
		var group_id = insert_action.settings.id;
		return app.State.do_action(
			new app.Actions.Bundle_action('group_layer', 'Group Layer', [
				insert_action,
				...layers.map((layer) => new app.Actions.Move_layer_action(layer.id, {
					parent_id: group_id,
					order: layer.order,
				})),
			])
		);
	}

	/**
	 * puts layers into new group, at place of first one
	 *
	 * @param {object[]} layers top first
	 */
	group_layers(layers) {
		var insert_action = this.get_insert_action({
			parent_id: this.Base_layers.get_parent(layers[0])?.id || 0,
			order: layers[0].order,
		});
		var group_id = insert_action.settings.id;
		return app.State.do_action(
			new app.Actions.Bundle_action('group_layer', 'Group Layers', [
				insert_action,
				...layers.map((layer, index) => new app.Actions.Move_layer_action(layer.id, {
					parent_id: group_id,
					order: layers.length - index,
				})),
				new app.Actions.Select_layer_action(group_id, true),
			])
		);
	}

	/**
	 * Removes active group, or group of active layer, its layers stay. Opacity, composition and filters of group are lost.
	 */
	ungroup() {
		var group = this.Base_layers.is_group(config.layer) ? config.layer : this.Base_layers.get_parent(config.layer);
		if (group == null) {
			alertify.error('Layer is not in a group.');
			return;
		}
		var parent_id = this.Base_layers.get_parent(group)?.id || 0;
		var children = this.Base_layers.get_children(group);
		//children take place of group, between its neighbours
		var max = this.Base_layers.get_position_beside(group, true).order;
		var min = this.Base_layers.get_position_beside(group, false).order;
		var actions = [];
		children.forEach((layer, index) => {
			actions.push(new app.Actions.Move_layer_action(layer.id, {
				parent_id: parent_id,
				order: max - (max - min) * (index + 1) / (children.length + 1),
			}));
			if (group.visible == false) {
				//do not show hidden layers
				actions.push(new app.Actions.Update_layer_action(layer.id, { visible: false }));
			}
		});
		if (config.layer === group && children.length > 0) {
			actions.push(new app.Actions.Select_layer_action(children[0].id));
		}
		actions.push(new app.Actions.Delete_layer_action(group.id));
		return app.State.do_action(
			new app.Actions.Bundle_action('ungroup_layers', 'Ungroup Layers', actions)
		);
	}

	/**
	 * shows or hides layers of group in layers panel. Not undoable, like in other editors.
	 *
	 * @param {int} group_id
	 * @param {boolean} all same for all groups
	 */
	async toggle_collapsed(group_id, all = false) {
		var group = this.Base_layers.get_layer(group_id);
		if (!this.Base_layers.is_group(group)) {
			return;
		}
		var groups = all ? config.layers.filter((layer) => this.Base_layers.is_group(layer)) : [group];
		//group of active layer is always open, see GUI_layers_class.is_collapsed()
		var collapsed = !group.params.collapsed || this.Base_layers.get_group_layers(group).includes(config.layer);
		if (collapsed) {
			//active layer must be visible in the list: top one of its groups becomes active
			var parent = get_ancestors(config.layers, config.layer).filter((layer) => groups.includes(layer)).pop();
			if (parent != null) {
				await app.State.do_action(new app.Actions.Select_layer_action(parent.id));
			}
		}
		for (var item of groups) {
			item.params.collapsed = collapsed;
		}
		this.Base_layers.refresh_gui();
	}

}

export default Layer_group_class;
