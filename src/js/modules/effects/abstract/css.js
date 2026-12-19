import app from './../../../app.js';
import config from './../../../config.js';
import Dialog_class from './../../../libs/popup.js';
import Base_layers_class from './../../../core/base-layers.js';
import { apply_effect_to_layer } from './../../../libs/filters/effect-area.js';
import Helper_class from './../../../libs/helpers.js';
import alertify from './../../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base class of CSS filters: they are added to layer.filters, pixels do not change. With pixel selection, or when layer
 * mask is edited, filter is applied to pixels.
 *
 * Effect needs a method with name of its file ("-" replaced with "_"), that returns this.start(filter_id).
 */
class Effects_common_class {

	/**
	 * @param {string} type name of layer filter, same as name of file
	 * @param {object[]} params dialog fields
	 * @param {object} [demo_params] values of thumbnail that are different from default
	 */
	constructor(type = '', params = [], demo_params = {}) {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.type = type;
		this.css_function = type; //name of CSS function
		this.title = new Helper_class().ucfirst(type).replace(/-/g, ' ');
		this.params = params;
		this.demo_params = demo_params;
		this.preview_padding = 0;
	}

	/**
	 * shows dialog
	 *
	 * @param {int} [filter_id] filter of active layer to edit
	 */
	start(filter_id) {
		if (app.Layers.warn_if_locked()) {
			return;
		}
		if (config.layer.type == null) {
			alertify.error('Layer is empty.');
			return;
		}
		if (app.Layers.is_adjustment(config.layer) && !app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var saved = this.Base_layers.find_filter_by_id(filter_id, this.type);
		var settings = {
			title: this.title,
			preview: true,
			preview_padding: this.preview_padding,
			effects: true,
			params: this.params.map((param) => ({ ...param, value: saved[param.name] ?? param.value })),
			on_change: (params, ctx, width, height) => {
				ctx.clearRect(0, 0, width, height);
				this.draw_small(params, ctx, this.POP.layer_active_small, width, height, this.preview_padding,
					this.POP.preview_scale);
			},
			on_finish: (params) => {
				this.save(params, filter_id);
			},
		};
		this.Base_layers.disable_filter(filter_id);
		this.POP.show(settings);
		this.Base_layers.disable_filter(null);
	}

	/**
	 * draws image with filter: preview or thumbnail
	 *
	 * @param {object} scale {x, y} pixels of image per pixel of layer
	 */
	draw_small(params, ctx, image, width, height, padding, scale) {
		ctx.filter = this.get_css(params, {
			x: scale.x * (width - padding * 2) / width,
			y: scale.y * (height - padding * 2) / height,
		});
		ctx.drawImage(image, padding, padding, width - padding * 2, height - padding * 2);
		ctx.filter = 'none';
	}

	/**
	 * draws thumbnail for effects browser
	 *
	 * @param {HTMLCanvasElement} canvas empty, same size as canvas_thumb
	 * @param {HTMLCanvasElement} canvas_thumb image
	 * @param {object} scale {x, y} pixels of canvas_thumb per pixel of layer
	 */
	demo(canvas, canvas_thumb, scale) {
		var params = {};
		for (var param of this.params) {
			params[param.name] = param.value;
		}
		Object.assign(params, this.demo_params);
		this.draw_small(params, canvas.getContext('2d'), canvas_thumb,
			canvas_thumb.width, canvas_thumb.height, this.preview_padding / 2, scale);
	}

	save(params, filter_id) {
		if (filter_id == null && (app.Selection.has_selection() || app.Layers.is_mask_edit(config.layer)) && app.Layers.has_pixels()) {
			//layer filter applies to whole layer, so with pixel selection (or on layer mask) effect is applied to pixels instead
			return this.apply_to_pixels(params);
		}
		return app.State.do_action(
			new app.Actions.Add_layer_filter_action(null, this.type, params, filter_id)
		);
	}

	/**
	 * applies filter to selected pixels (or all, if nothing is selected) of active image layer
	 */
	apply_to_pixels(params) {
		return apply_effect_to_layer((source) => {
			var canvas = document.createElement('canvas');
			canvas.width = source.width;
			canvas.height = source.height;
			var ctx = canvas.getContext('2d');
			ctx.filter = this.get_css(params);
			ctx.drawImage(source, 0, 0);
			return canvas;
		}, { description: this.title, margin: this.get_margin(params) });
	}

	/**
	 * returns how far filter reads neighbour pixels
	 */
	get_margin(params) {
		return 0;
	}

	/**
	 * returns CSS filter
	 *
	 * @param {object} params
	 * @param {object} [scale] {x, y} pixels of small image per pixel of layer, if it is not for real size
	 */
	get_css(params, scale) {
		return this.css_function + '(' + this.convert_value(params, scale) + ')';
	}

	/**
	 * returns argument of CSS function
	 *
	 * @param {object} params
	 * @param {object} [scale] see get_css()
	 */
	convert_value(params, scale) {
		return params.value / 100;
	}

	//called while layer is rendered

	render_pre(ctx, data) {
		var filter = this.get_css(data.params);
		ctx.filter = ctx.filter == 'none' ? filter : ctx.filter + ' ' + filter;
	}

	render_post(ctx, data) {
		ctx.filter = 'none';
	}

}

export default Effects_common_class;
