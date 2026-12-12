import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Helper_class from './../../libs/helpers.js';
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
		this.Helper = new Helper_class();

		this.set_events();
	}

	set_events() {
		document.addEventListener('keydown', (event) => {
			var code = event.keyCode;
			if (this.Helper.is_input(event.target))
				return;

			if (code == 68 && event.ctrlKey != true && event.metaKey != true) {
				//D - duplicate
				this.duplicate();
				event.preventDefault();
			}
		}, false);
	}

	duplicate() {
		if (this.Base_layers.is_group(config.layer)) {
			return this.duplicate_group(config.layer);
		}
		var params = this.copy_params(config.layer);
		delete params.id;
		delete params.order;

		params.name = this.get_copy_name(params.name);

		if(!this.Base_layers.is_adjustment(config.layer) && (params.x != 0 || params.y != 0 || params.width != config.WIDTH || params.height != config.HEIGHT)){
			params.x += 10;
			params.y += 10;
		}

		app.State.do_action(
			new app.Actions.Bundle_action('duplicate_layer', 'Duplicate Layer', [
				new app.Actions.Insert_layer_action(params)
			])
		);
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
			new app.Actions.Bundle_action('duplicate_layer', 'Duplicate Layer', actions)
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