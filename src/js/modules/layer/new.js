import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_selection_mask_class from './../../core/base-selection-mask.js';
import GUI_tools_class from './../../core/gui/gui-tools.js';
import Helper_class from './../../libs/helpers.js';
import * as Mask from './../../libs/selection-mask.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Layer_new_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.GUI_tools = new GUI_tools_class();
		this.Helper = new Helper_class();

		this.set_events();
	}

	set_events() {
		document.addEventListener('keydown', (event) => {
			var code = event.keyCode;
			if (this.Helper.is_input(event.target))
				return;

			if (code == 78 && event.ctrlKey != true && event.metaKey != true) {
				//N
				this.new();
			}
		}, false);
	}

	new() {
		app.State.do_action(
			new app.Actions.Insert_layer_action()
		);
	}

	/**
	 * copies selected pixels of active image layer to new layer
	 */
	new_selection() {
		var mask = this.Selection.get_mask();
		var layer = config.layer;

		if (mask == null || layer.type != 'image') {
			alertify.error('Empty selection or type not image.');
			return;
		}

		//selected area in document, as it is shown
		var x = mask.x;
		var y = mask.y;
		var canvas = document.createElement('canvas');
		canvas.width = mask.width;
		canvas.height = mask.height;
		var ctx = canvas.getContext('2d');
		var matrix = new DOMMatrix().translateSelf(-x, -y).multiplySelf(this.Selection.get_layer_matrix(layer));
		ctx.imageSmoothingEnabled = !this.Selection.is_integer_translation(matrix);
		ctx.setTransform(matrix);
		ctx.drawImage(layer.link, 0, 0);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalCompositeOperation = 'destination-in';
		ctx.drawImage(Mask.to_canvas(mask), 0, 0);

		//register it
		var params = {
			x: x,
			y: y,
			width: canvas.width,
			height: canvas.height,
			width_original: canvas.width,
			height_original: canvas.height,
			type: 'image',
			data: canvas,
		};
		app.State.do_action(
			new app.Actions.Bundle_action('new_layer', 'New Layer', [
				new app.Actions.Insert_layer_action(params, false),
				new app.Actions.Set_selection_mask_action(null),
				new app.Actions.Activate_tool_action('select')
			])
		);
	}

}

export default Layer_new_class;
