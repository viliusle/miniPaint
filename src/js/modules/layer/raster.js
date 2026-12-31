import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Layer_raster_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	raster() {
		if (this.Base_layers.is_adjustment(config.layer)) {
			alertify.error('Adjustment layer has no pixels. Use Merge Down to apply it.');
			return;
		}
		var current_layer = config.layer;
		var is_group = this.Base_layers.is_group(current_layer);
		if (is_group && this.Base_layers.get_group_layers(current_layer).length == 0) {
			alertify.error('Group is empty.');
			return;
		}
		//trim also removes white borders, group must look the same
		var canvas = this.Base_layers.convert_layer_to_canvas(null, false, !is_group);
		var current_id = current_layer.id;

		//show
		var params = {
			type: 'image',
			name: config.layer.name + ' + raster',
			data: canvas,
			x: parseInt(canvas.dataset.x),
			y: parseInt(canvas.dataset.y),
			width: canvas.width,
			height: canvas.height,
			opacity: current_layer.opacity,
		};
		if (is_group) {
			//merged image replaces group
			params.parent_id = current_layer.parent_id;
			params.order = current_layer.order;
			params.composition = this.Base_layers.get_composition(current_layer);
			params.clipped = current_layer.clipped === true;
			params.visible = current_layer.visible;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('convert_to_raster', 'Convert to Raster', [
				new app.Actions.Insert_layer_action(params, false),
				new app.Actions.Delete_layer_action(current_id)
			])
		);
	}

}

export default Layer_raster_class;
