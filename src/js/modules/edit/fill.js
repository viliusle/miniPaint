import app from './../../app.js';
import config from './../../config.js';
import Helper_class from './../../libs/helpers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Edit > Fill with Color: fills selected part of layer, or whole layer, with current color
 */
class Edit_fill_class {

	constructor() {
		this.Helper = new Helper_class();
	}

	/**
	 * color and alpha that are used now, they are saved in recorded action
	 */
	get_params() {
		return { color: config.COLOR, alpha: config.ALPHA };
	}

	/**
	 * @param {null} parameter not used, parameter of menu item
	 * @param {{color: string, alpha: int}} [params]
	 */
	fill(parameter, params = this.get_params()) {
		var layer = app.Layers.get_pixel_layer();
		var is_empty = layer.type === null;

		if (!is_empty && !app.Layers.has_pixels(layer)) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (params.alpha == 0) {
			alertify.error('Color alpha value can not be zero.');
			return;
		}

		if (!app.Recorder.is_playing()) {
			app.GUI.GUI_colors.add_recent();
		}

		var canvas = document.createElement('canvas');
		canvas.width = is_empty ? config.WIDTH : layer.width_original;
		canvas.height = is_empty ? config.HEIGHT : layer.height_original;
		var ctx = canvas.getContext('2d');
		if (!is_empty) {
			ctx.drawImage(app.Layers.get_pixel_source(layer), 0, 0);
		}
		var color = this.Helper.hexToRgb(params.color);
		ctx.fillStyle = 'rgba(' + color.r + ', ' + color.g + ', ' + color.b + ', ' + (params.alpha / 255) + ')';
		ctx.fillRect(0, 0, canvas.width, canvas.height);

		if (!is_empty) {
			//only selected part changes
			return app.State.do_action(
				new app.Actions.Update_layer_image_action(canvas, layer.id, null, { description: 'Fill with Color' })
			);
		}
		app.Selection.clip_canvas(canvas);
		return app.State.do_action(
			new app.Actions.Bundle_action('fill_color', 'Fill with Color', [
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

}

export default Edit_fill_class;
