import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import ImageFilters from './../../libs/imagefilters.js';
import { apply_filter_to_layer } from './../../libs/filters/filters.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Effects_sharpen_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	sharpen() {
		var _this = this;

		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var settings = {
			title: 'Sharpen',
			preview: true,
			effects: true,
			params: [
				{name: "param1", title: "Factor:", value: "3", range: [1, 10], step: 0.1},
			],
			on_change: function (params, canvas_preview, w, h) {
				var img = canvas_preview.getImageData(0, 0, w, h);
				var data = _this.change(img, params);
				canvas_preview.putImageData(data, 0, 0);
			},
			on_finish: function (params) {
				_this.save(params);
			},
		};
		this.POP.show(settings);
	}

	save(params) {
		//filter runs in workers, history action is done when it finishes
		return apply_filter_to_layer('Sharpen', (img) => this.filter_args(img, params), null, 'Sharpen');
	}

	/**
	 * arguments of ImageFilters.Sharpen, used by preview and by workers
	 */
	filter_args(data, params) {
		return [parseFloat(params.param1)];
	}

	change(data, params) {
		return ImageFilters.Sharpen(data, ...this.filter_args(data, params));
	}

	demo(canvas_id, canvas_thumb){
		var canvas = document.getElementById(canvas_id);
		var ctx = canvas.getContext("2d");
		ctx.drawImage(canvas_thumb, 0, 0);

		//now update
		var img = ctx.getImageData(0, 0, canvas_thumb.width, canvas_thumb.height);
		var params = {
			param1: 3,
		}
		var data = this.change(img, params);
		ctx.putImageData(data, 0, 0);
	}

}

export default Effects_sharpen_class;