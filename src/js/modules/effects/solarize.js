import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import ImageFilters from './../../libs/imagefilters.js';
import { apply_filter_to_layer } from './../../libs/filters/filters.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Effects_solarize_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	solarize() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		//filter runs in workers, history action is done when it finishes
		return apply_filter_to_layer('Solarize', (img) => this.filter_args(img), null, 'Solarize');
	}

	/**
	 * arguments of ImageFilters.Solarize, used by preview and by workers
	 */
	filter_args(data) {
		return [];
	}

	change(data) {
		return ImageFilters.Solarize(data, ...this.filter_args(data));
	}

	demo(canvas_id, canvas_thumb){
		var canvas = document.getElementById(canvas_id);
		var ctx = canvas.getContext("2d");
		ctx.drawImage(canvas_thumb, 0, 0);

		//now update
		var img = ctx.getImageData(0, 0, canvas_thumb.width, canvas_thumb.height);
		var data = this.change(img);
		ctx.putImageData(data, 0, 0);
	}

}

export default Effects_solarize_class;