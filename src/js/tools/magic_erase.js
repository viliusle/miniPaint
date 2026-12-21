import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_mask_class from './../core/base-selection-mask.js';
import * as Mask from './../libs/selection-mask.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Magic eraser: erases pixels of active image layer with color similar to clicked pixel.
 * Same color matching as magic wand (libs/selection-mask.js from_color), done in layer pixel space,
 * so it works on moved, scaled and rotated layers, also outside of document. If something is selected,
 * erases only inside of selection. Does not change the selection.
 */
class Magic_erase_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.ctx = ctx;
		this.name = 'magic_erase';
		this.last_touch = 0;
	}

	load() {
		document.addEventListener('mousedown', (event) => {
			//touch screens also send mousedown after touchstart: erase once
			if (Date.now() - this.last_touch < 1000)
				return;
			this.dragStart(event);
		});
		document.addEventListener('touchstart', (event) => {
			this.last_touch = Date.now();
			this.dragStart(event);
		});
	}

	dragStart(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousedown(event);
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false)
			return;
		this.magic_erase(mouse.x, mouse.y);
	}

	/**
	 * erases similar color area at document point
	 *
	 * @param {number} x document coordinates
	 * @param {number} y
	 * @returns {Promise|undefined}
	 */
	magic_erase(x, y) {
		var layer = app.Layers.get_pixel_layer();
		if (!app.Layers.has_pixels(layer)) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (layer.is_vector == true && !app.Layers.is_mask_edit(layer)) {
			alertify.error('Layer is vector, convert it to raster to apply this tool.');
			return;
		}
		var params = this.getParams();

		var similar = this.Selection.get_similar_layer_pixels(layer, { x: x, y: y }, params);
		if (similar == null) {
			return;
		}
		var canvas = similar.canvas;
		var ctx = canvas.getContext('2d');
		var shape = similar.shape;

		//area to erase: shape, limited to selection
		var erase = document.createElement('canvas');
		erase.width = canvas.width;
		erase.height = canvas.height;
		var erase_ctx = erase.getContext('2d');
		erase_ctx.drawImage(Mask.to_canvas(shape), shape.x, shape.y);
		var layer_mask = this.Selection.get_layer_mask(layer);
		if (layer_mask != null) {
			erase_ctx.globalCompositeOperation = 'destination-in';
			erase_ctx.drawImage(layer_mask, 0, 0);
		}

		ctx.globalCompositeOperation = 'destination-out';
		ctx.drawImage(erase, 0, 0);

		return app.State.do_action(
			new app.Actions.Bundle_action('magic_erase_tool', 'Magic Eraser Tool', [
				new app.Actions.Update_layer_image_action(canvas, layer.id,
					{ x: shape.x, y: shape.y, width: shape.width, height: shape.height }, { selection: false }),
			])
		);
	}

}
export default Magic_erase_class;
