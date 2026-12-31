import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Image_flip_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	vertical() {
		return this.flip('vertical');
	}

	horizontal() {
		return this.flip('horizontal');
	}

	flip(mode) {
		if (config.layer.type != 'image') {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var layer = config.layer;
		var width = layer.width_original;
		var height = layer.height_original;
		var draw = function (ctx, source) {
			if (mode == 'vertical') {
				ctx.scale(1, -1);
				ctx.drawImage(source, 0, height * -1);
			}
			else if (mode == 'horizontal') {
				ctx.scale(-1, 1);
				ctx.drawImage(source, width * -1, 0);
			}
		};

		//flip layer pixels (and mask, if any)
		var canvas2 = document.createElement('canvas');
		canvas2.width = width;
		canvas2.height = height;
		draw(canvas2.getContext("2d"), layer.link);

		//save
		var actions = [
			new app.Actions.Update_layer_image_action(canvas2, layer.id, null, { selection: false, target: 'link' }),
			this.Base_layers.get_mask_transform_action(layer, width, height, draw),
			//selection follows flipped content
			app.Selection.get_layer_transform_action(layer, {}, {
				content: mode == 'vertical' ? new DOMMatrix([1, 0, 0, -1, 0, 1]) : new DOMMatrix([-1, 0, 0, 1, 1, 0]),
			}),
		].filter(Boolean);
		return app.State.do_action(
			new app.Actions.Bundle_action('flip_layer', 'Flip Layer', actions)
		);
	}

}

export default Image_flip_class;