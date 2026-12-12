import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import { apply_effect_to_layer, whole_place } from './../../libs/filters/effect-area.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Effects_pencil_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	pencil() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		//only selected part of layer is processed, or whole layer
		return apply_effect_to_layer((canvas, place) => this.change(canvas, canvas.width, canvas.height, place),
			{ description: 'Pencil', margin: (area, size) => this.get_source_rect(area, size) });
	}

	/**
	 * line width, depends on size of whole layer
	 */
	get_offset(size) {
		return Math.ceil(Math.min(size.width, size.height) / 1000);
	}

	/**
	 * returns rectangle of pixels needed for area: image is compared with its copy moved to left and top
	 */
	get_source_rect(area, size) {
		var offset = this.get_offset(size);
		return { x: area.x, y: area.y, width: area.width + offset, height: area.height + offset };
	}

	change(canvas, width, height, place = whole_place(canvas)) {
		var offset = this.get_offset(place);
		
		//create second copy
		var canvas2 = document.createElement('canvas');
		var ctx2 = canvas2.getContext("2d");
		canvas2.width = width;
		canvas2.height = height;
		ctx2.drawImage(canvas, -offset, -offset);
		
		//merge
		ctx2.globalCompositeOperation = "difference";
		ctx2.drawImage(canvas, 0, 0);
		ctx2.globalCompositeOperation = "source-over";
		
		//apply more effects
		ctx2.filter = 'brightness(2) invert(1) grayscale(1)';
		ctx2.drawImage(canvas2, 0, 0);
		ctx2.filter = 'none';
		
		return canvas2;
	}

	demo(canvas_id, canvas_thumb){
		var canvas = document.getElementById(canvas_id);
		var ctx = canvas.getContext("2d");

		//modify
		var params = {};
		var data = this.change(canvas_thumb, canvas_thumb.width, canvas_thumb.height);

		//draw
		ctx.drawImage(data, 0, 0);
	}

}

export default Effects_pencil_class;