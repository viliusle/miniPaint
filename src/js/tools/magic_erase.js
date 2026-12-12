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
		var layer = config.layer;
		if (!app.Layers.has_pixels(layer)) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (layer.is_vector == true) {
			alertify.error('Layer is vector, convert it to raster to apply this tool.');
			return;
		}
		var params = this.getParams();

		//clicked pixel in layer pixels
		var width = layer.width_original;
		var height = layer.height_original;
		var point = this.Selection.get_layer_matrix(layer).invertSelf().transformPoint(new DOMPoint(x, y));
		var px = Math.floor(point.x);
		var py = Math.floor(point.y);
		if (px < 0 || py < 0 || px >= width || py >= height) {
			return;
		}

		//layer pixels, read from CPU backed copy
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(app.Layers.get_pixel_source(layer), 0, 0);
		var pixels = ctx.getImageData(0, 0, width, height).data;
		var k = (py * width + px) * 4;
		var color = [pixels[k], pixels[k + 1], pixels[k + 2], pixels[k + 3]];

		var shape = Mask.from_color(pixels, width, height, color, params.tolerance,
			params.contiguous ? { x: px, y: py } : null);
		if (shape != null && params.anti_aliasing) {
			shape = Mask.soften(shape, width, height);
		}
		if (shape == null) {
			return;
		}

		//area to erase: shape, limited to selection
		var erase = document.createElement('canvas');
		erase.width = width;
		erase.height = height;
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
