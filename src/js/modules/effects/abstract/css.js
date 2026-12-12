import app from './../../../app.js';
import config from './../../../config.js';
import Dialog_class from './../../../libs/popup.js';
import Base_layers_class from './../../../core/base-layers.js';
import { apply_effect_to_layer } from './../../../libs/filters/effect-area.js';
import Helper_class from './../../../libs/helpers.js';
import alertify from './../../../../../node_modules/alertifyjs/build/alertify.min.js';

class Effects_common_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.Helper = new Helper_class();
		this.params = null;
	}

	get_title(type) {
		return this.Helper.ucfirst(type).replace(/-/g, ' ');
	}

	show_dialog(type, params, filter_id) {
		if (app.Layers.is_adjustment(config.layer) && !app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		var _this = this;
		var title = this.get_title(type);

		var preview_padding = 0;
		if(typeof this.preview_padding != "undefined"){
			preview_padding = this.preview_padding;
		}

		var settings = {
			title: title,
			preview: true,
			preview_padding: preview_padding,
			effects: true,
			params: params,
			on_change: function (params, canvas_preview, w, h) {
				_this.params = params;
				canvas_preview.filter = _this.preview(params, type);
				canvas_preview.drawImage(this.layer_active_small,
					preview_padding, preview_padding,
					_this.POP.width_mini - preview_padding * 2, _this.POP.height_mini - preview_padding * 2
				);
			},
			on_finish: function (params) {
				_this.params = params;
				_this.save(params, type, filter_id);
			},
		};
		this.Base_layers.disable_filter(filter_id);
		this.POP.show(settings);
		this.Base_layers.disable_filter(null);
	}

	save(params, type, filter_id) {
		if (filter_id == null && (app.Selection.has_selection() || app.Layers.is_mask_edit(config.layer)) && app.Layers.has_pixels()) {
			//layer filter applies to whole layer, so with pixel selection (or on layer mask) effect is applied to pixels instead
			return this.apply_to_pixels(params, type);
		}
		return app.State.do_action(
			new app.Actions.Add_layer_filter_action(null, type, params, filter_id)
		);
	}

	/**
	 * applies filter to selected pixels (or all, if nothing is selected) of active image layer
	 */
	apply_to_pixels(params, type) {
		var layer = config.layer;
		return apply_effect_to_layer((source) => {
			var canvas = document.createElement('canvas');
			canvas.width = source.width;
			canvas.height = source.height;
			var ctx = canvas.getContext('2d');
			var filter = { name: type, params: params };
			this.render_pre(ctx, filter, layer);
			ctx.drawImage(source, 0, 0);
			this.render_post(ctx, filter, layer);
			return canvas;
		}, { description: this.get_title(type), margin: this.get_margin(params) });
	}

	/**
	 * returns how far filter reads neighbour pixels
	 */
	get_margin(params) {
		return 0;
	}

	preview(params, type) {
		if(type == 'shadow'){
			type = 'drop-shadow';
		}

		var value = this.convert_value(params.value, params, 'preview');
		return type + "(" + value + ")";
	}

	convert_value(value, params) {
		return value;
	}

}

export default Effects_common_class;