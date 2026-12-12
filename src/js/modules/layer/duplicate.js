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
		var params = JSON.parse(JSON.stringify(config.layer));
		delete params.id;
		delete params.order;

		//generate name
		var name_number = params.name.match(/^(.*) #([0-9]+)$/);
		if(name_number == null){
			//first duplicate
			params.name = params.name + " #2";
		}
		else{
			//nth duplicate - name like "query #17"
			params.name = name_number[1] + " #" + (parseInt(name_number[2]) + 1)
		}

		if (this.Base_layers.is_adjustment(config.layer)) {
			//stays in same place, mask canvas is never changed, so it can be shared
			params.mask = config.layer.mask;
		}
		else if(params.x != 0 || params.y != 0 || params.width != config.WIDTH || params.height != config.HEIGHT){
			params.x += 10;
			params.y += 10;
		}

		for (var i in params) {
			//remove private attributes
			if (i[0] == '_')
				delete params[i];
		}

		if (params.type == 'image') {
			//image
			params.link = clone_link(config.layer.link);
			//mask canvas is never changed, so it can be shared
			params.mask = config.layer.mask;
		}

		app.State.do_action(
			new app.Actions.Bundle_action('duplicate_layer', 'Duplicate Layer', [
				new app.Actions.Insert_layer_action(params)
			])
		);
	}

}

export default Layer_duplicate_class;