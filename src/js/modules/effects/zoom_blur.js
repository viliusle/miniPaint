import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import { apply_effect_to_layer, whole_place } from './../../libs/filters/effect-area.js';
import glfx from './../../libs/glfx.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Effects_zoomBlur_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.fx_filter = false;
	}

	zoom_blur() {
		var _this = this;

		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		//get layer size
		var canvas = this.Base_layers.convert_layer_to_canvas(null, true);

		var settings = {
			title: 'Zoom blur',
			preview: true,
			effects: true,
			params: [
				{name: "param1", title: "Strength:", value: "0.3", range: [0, 1], step: 0.01},
				{name: "param2", title: "Center x:", value: Math.round(canvas.width / 2), range: [0, canvas.width]},
				{name: "param3", title: "Center y:", value: Math.round(canvas.height / 2), range: [0, canvas.height]},
			],
			on_change: function (params, canvas_preview, w, h, canvas_) {
				//recalc param by size
				params.param2 = params.param2 / canvas.width * w;
				params.param3 = params.param3 / canvas.height * h;

				var data = _this.change(canvas_, params);
				canvas_preview.clearRect(0, 0, canvas_.width, canvas_.height);
				canvas_preview.drawImage(data, 0, 0);
			},
			on_finish: function (params) {
				_this.save(params);
			},
		};
		this.POP.show(settings);
	}

	save(params) {
		//only selected part of layer is processed, or whole layer
		return apply_effect_to_layer((canvas, place) => this.change(canvas, params, place),
			{ description: 'Zoom Blur', margin: (area) => this.get_source_rect(area, params) });
	}

	/**
	 * returns rectangle of pixels needed for area: pixels are read from each point towards center
	 */
	get_source_rect(area, params) {
		var strength = Math.min(1, parseFloat(params.param1) * 1.03);
		function add_center(start, size, center) {
			var end = start + size;
			return [
				Math.min(start, start + (center - start) * strength) - 2,
				Math.max(end, end + (center - end) * strength) + 2,
			];
		}
		var [left, right] = add_center(area.x, area.width, parseInt(params.param2));
		var [top, bottom] = add_center(area.y, area.height, parseInt(params.param3));
		return { x: left, y: top, width: right - left, height: bottom - top };
	}

	change(canvas, params, place = whole_place(canvas)) {
		if (this.fx_filter == false) {
			//init glfx lib
			this.fx_filter = glfx.canvas();
		}

		var param1 = parseFloat(params.param1);
		var param2 = parseInt(params.param2);
		var param3 = parseInt(params.param3);

		var texture = this.fx_filter.texture(canvas);
		this.fx_filter.draw(texture).zoomBlur(param2 - place.x, param3 - place.y, param1).update();	//effect

		return this.fx_filter;
	}

	demo(canvas_id, canvas_thumb){
		var canvas = document.getElementById(canvas_id);
		var ctx = canvas.getContext("2d");

		//modify
		var params = {
			param1: 0.3,
			param2: Math.round(canvas_thumb.width / 2),
			param3: Math.round(canvas_thumb.height / 2),
		};
		var data = this.change(canvas_thumb, params);

		//draw
		ctx.drawImage(data, 0, 0);
	}

}

export default Effects_zoomBlur_class;