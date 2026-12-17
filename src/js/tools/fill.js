import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_mask_class from './../core/base-selection-mask.js';
import Helper_class from './../libs/helpers.js';
import * as Mask from './../libs/selection-mask.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Fills area with color similar to clicked pixel. Same color matching as magic wand and magic eraser, done in layer
 * pixel space, so it works on moved, scaled and rotated layers, also outside of document. If something is selected,
 * only selected part changes.
 */
class Fill_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'fill';
		this.busy = false;
		this.last_touch = 0;
	}

	load() {
		document.addEventListener('mousedown', (event) => {
			//touch screens also send mousedown after touchstart: fill once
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
		if (mouse.click_valid == false) {
			return;
		}
		this.fill(mouse);
	}

	/**
	 * @param {object} point {x, y} document coordinates
	 */
	async fill(point) {
		var layer = app.Layers.get_pixel_layer();

		if (this.busy) {
			return;
		}
		if (!app.Layers.has_pixels(layer) && layer.type !== null) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (layer.is_vector == true && !app.Layers.is_mask_edit(layer)) {
			alertify.error('Layer is vector, convert it to raster to apply this tool.');
			return;
		}
		if (config.ALPHA == 0) {
			alertify.error('Color alpha value can not be zero.');
			return;
		}

		this.busy = true;
		try {
			if (layer.type !== null) {
				await this.fill_layer(layer, point);
			}
			else {
				await this.fill_empty();
			}
		}
		finally {
			this.busy = false;
		}
	}

	/**
	 * fills similar pixels of layer
	 */
	fill_layer(layer, point) {
		var params = this.getParams();
		var similar = this.Selection.get_similar_layer_pixels(layer, point, {
			tolerance: params.power * 255 / 100, //% to 0-255
			contiguous: params.contiguous,
			anti_aliasing: params.anti_aliasing,
		});
		if (similar == null) {
			return;
		}
		var shape = similar.shape;

		//color in form of shape
		var color = document.createElement('canvas');
		color.width = shape.width;
		color.height = shape.height;
		var color_ctx = color.getContext('2d');
		this.fill_with_color(color_ctx);
		color_ctx.globalCompositeOperation = 'destination-in';
		color_ctx.drawImage(Mask.to_canvas(shape), 0, 0);

		similar.canvas.getContext('2d').drawImage(color, shape.x, shape.y);

		return app.State.do_action(
			new app.Actions.Bundle_action('fill_tool', 'Fill Tool', [
				new app.Actions.Update_layer_image_action(similar.canvas, layer.id,
					{ x: shape.x, y: shape.y, width: shape.width, height: shape.height })
			])
		);
	}

	/**
	 * active layer is empty: creates new layer, only selected part of it (if pixels are selected)
	 */
	fill_empty() {
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		this.fill_with_color(canvas.getContext('2d'));
		app.Selection.clip_canvas(canvas);

		return app.State.do_action(
			new app.Actions.Bundle_action('fill_tool', 'Fill Tool', [
				new app.Actions.Insert_layer_action({
					type: 'image',
					name: 'Fill',
					data: canvas,
					x: 0,
					y: 0,
					width: canvas.width,
					height: canvas.height,
				})
			])
		);
	}

	fill_with_color(ctx) {
		app.GUI.GUI_colors.add_recent();
		var color = this.Helper.hexToRgb(config.COLOR);
		ctx.fillStyle = 'rgba(' + color.r + ', ' + color.g + ', ' + color.b + ', ' + (config.ALPHA / 255) + ')';
		ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
	}

}

export default Fill_class;
