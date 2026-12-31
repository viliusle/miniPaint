import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import { clone_link } from './../../libs/layer-image.js';

var instance = null;

class Layer_duplicate_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
	}

	/**
	 * Ctrl+J: copies selected pixels to new layer, or whole layer if nothing is selected. Position does not change.
	 */
	via_copy() {
		if (app.Selection.has_selection() && config.layer.type == 'image') {
			return app.GUI.modules['layer/new'].new_selection();
		}
		return this.duplicate(true);
	}

	/**
	 * Ctrl+Shift+J: moves selected pixels to new layer
	 */
	via_cut() {
		return app.GUI.modules['layer/new'].new_selection(true);
	}

	/**
	 * @param {boolean} same_place copy is not moved
	 */
	duplicate(same_place) {
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length > 1) {
			return this.duplicate_layers(selected);
		}
		if (this.Base_layers.is_group(config.layer)) {
			return this.duplicate_group(config.layer);
		}
		var params = this.copy_params(config.layer);
		delete params.id;
		delete params.order;

		params.name = this.get_copy_name(params.name);

		if(same_place !== true && !this.Base_layers.is_adjustment(config.layer) && (params.x != 0 || params.y != 0 || params.width != config.WIDTH || params.height != config.HEIGHT)){
			params.x += 10;
			params.y += 10;
		}

		return app.State.do_action(
			new app.Actions.Bundle_action('duplicate_layer', 'Duplicate layer', [
				new app.Actions.Insert_layer_action(params)
			])
		);
	}

	/**
	 * duplicates several layers (groups with their layers): each copy is above its layer, copies stay selected
	 *
	 * @param {object[]} layers top first
	 */
	duplicate_layers(layers) {
		var next_id = this.Base_layers.auto_increment;
		var actions = [];
		var copies = [];
		for (var layer of layers) {
			var items = [layer, ...this.Base_layers.get_group_layers(layer)];
			//new ids, in same sequence as layers are added
			var ids = new Map(items.map((item) => [item.id, next_id++]));
			var position = this.Base_layers.get_position_beside(layer, true);
			for (var item of items) {
				var params = this.copy_params(item);
				params.id = ids.get(item.id);
				if (item === layer) {
					params.name = this.get_copy_name(params.name);
					params.parent_id = position.parent_id;
					params.order = position.order;
				}
				else {
					params.parent_id = ids.get(item.parent_id);
				}
				actions.push(new app.Actions.Insert_layer_action(params, false));
			}
			copies.push(ids.get(layer.id));
		}
		actions.push(new app.Actions.Select_layer_action(copies[0], true));
		return app.State.do_action(
			new app.Actions.Bundle_action('duplicate_layer', 'Duplicate layers', actions)
		).then((result) => {
			this.Base_layers.set_extra_selection(copies);
			return result;
		});
	}

	/**
	 * duplicates group with all its layers
	 */
	duplicate_group(group) {
		var layers = [group, ...this.Base_layers.get_group_layers(group)];
		//new ids, in same sequence as layers are added
		var ids = new Map(layers.map((layer, index) => [layer.id, this.Base_layers.auto_increment + index]));
		var actions = layers.map((layer) => {
			var params = this.copy_params(layer);
			params.id = ids.get(layer.id);
			if (layer === group) {
				params.name = this.get_copy_name(params.name);
				params.parent_id = group.parent_id;
				delete params.order;
			}
			else {
				params.parent_id = ids.get(layer.parent_id);
			}
			return new app.Actions.Insert_layer_action(params, false);
		});
		actions.push(new app.Actions.Select_layer_action(ids.get(group.id), true));

		return app.State.do_action(
			new app.Actions.Bundle_action('duplicate_layer', 'Duplicate layer', actions)
		);
	}

	/**
	 * returns settings for new layer with same content
	 *
	 * @param {object} layer
	 * @returns {object}
	 */
	copy_params(layer) {
		var params = JSON.parse(JSON.stringify(layer));
		for (var i in params) {
			//remove private attributes
			if (i[0] == '_')
				delete params[i];
		}
		if (params.type == 'image') {
			params.link = clone_link(layer.link);
		}
		//mask canvas is never changed, so it can be shared
		params.mask = layer.mask;
		return params;
	}

	/**
	 * returns name like "query #2"
	 */
	get_copy_name(name) {
		var name_number = name.match(/^(.*) #([0-9]+)$/);
		if(name_number == null){
			//first duplicate
			return name + " #2";
		}
		//nth duplicate - name like "query #17"
		return name_number[1] + " #" + (parseInt(name_number[2]) + 1);
	}

}

export default Layer_duplicate_class;