import app from '../../../app.js';
import config from '../../../config.js';
import Dialog_class from '../../../libs/popup.js';
import Base_layers_class from '../../../core/base-layers.js';
import { apply_effect_to_layer, whole_place } from '../../../libs/filters/effect-area.js';
import alertify from 'alertifyjs/build/alertify.min.js';

class Effects_xpro2_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	xpro2() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		//only selected part of layer is processed, or whole layer
		return apply_effect_to_layer((canvas, place) => this.change(canvas, canvas.width, canvas.height, place),
			{ description: 'X-Pro II' });
	}

	change(canvas, width, height, place = whole_place(canvas)) {

		//create temp canvas
		var canvas2 = document.createElement('canvas');
		var ctx2 = canvas2.getContext("2d");
		canvas2.width = width;
		canvas2.height = height;
		ctx2.drawImage(canvas, 0, 0);

		//merge
		ctx2.globalCompositeOperation = "color-burn";
		//gradient belongs to whole layer, canvas can be part of it
		var center_x = place.width / 2 - place.x;
		var center_y = place.height / 2 - place.y;
		var min = Math.min(place.width, place.height);
		var gradient = ctx2.createRadialGradient(center_x, center_y, min * 0.4, center_x, center_y, min * 1.1);
		gradient.addColorStop(0, "#e6e7e0");
		gradient.addColorStop(1, "rgba(43, 42, 161, 0.6)");
		ctx2.fillStyle = gradient;
		ctx2.fillRect(0, 0, width, height);
		ctx2.globalCompositeOperation = "source-over";

		//apply more effects
		ctx2.filter = 'sepia(0.3)';
		ctx2.drawImage(canvas2, 0, 0);
		ctx2.filter = 'none';

		return canvas2;
	}

	demo(canvas_id, canvas_thumb){
		var canvas = document.getElementById(canvas_id);
		var ctx = canvas.getContext("2d");

		//modify
		var data = this.change(canvas_thumb, canvas_thumb.width, canvas_thumb.height);

		//draw
		ctx.drawImage(data, 0, 0);
	}

}

export default Effects_xpro2_class;