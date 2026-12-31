import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_selection_mask_class from './../../core/base-selection-mask.js';
import GUI_tools_class from './../../core/gui/gui-tools.js';
import * as Mask from './../../libs/selection-mask.js';
import { apply_mask } from './../../libs/layer-mask.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Layer_new_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.GUI_tools = new GUI_tools_class();
	}

	new() {
		return app.State.do_action(
			new app.Actions.Insert_layer_action()
		);
	}

	/**
	 * copies selected pixels of active image layer to new layer
	 *
	 * @param {boolean} cut true to also remove them from active layer
	 */
	new_selection(cut) {
		var mask = this.Selection.get_mask();
		var layer = config.layer;

		if (mask == null || layer.type != 'image') {
			alertify.error('Empty selection or type not image.');
			return;
		}

		//selected area in document, as it is shown: pixels hidden by layer mask are not copied. Pixels (not mask)
		//are copied and cut also while mask is edited.
		var source = app.Layers.has_active_mask(layer) ? apply_mask(layer.link, layer.mask) : layer.link;
		var x = mask.x;
		var y = mask.y;
		var canvas = document.createElement('canvas');
		canvas.width = mask.width;
		canvas.height = mask.height;
		var ctx = canvas.getContext('2d');
		var matrix = new DOMMatrix().translateSelf(-x, -y).multiplySelf(this.Selection.get_layer_matrix(layer));
		ctx.imageSmoothingEnabled = !this.Selection.is_integer_translation(matrix);
		ctx.setTransform(matrix);
		ctx.drawImage(source, 0, 0);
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
		return app.State.do_action(
			new app.Actions.Bundle_action('new_layer', cut === true ? 'Layer via Cut' : 'New Layer', [
				...(cut === true ? [this.Selection.get_clear_action(layer, 'link')] : []),
				new app.Actions.Insert_layer_action(params, false),
				new app.Actions.Set_selection_mask_action(null),
				new app.Actions.Activate_tool_action('select')
			])
		);
	}

}

export default Layer_new_class;
