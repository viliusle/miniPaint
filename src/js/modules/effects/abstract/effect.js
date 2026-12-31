import app from './../../../app.js';
import Dialog_class from './../../../libs/popup.js';
import glfx from './../../../libs/glfx.js';
import ImageFilters from './../../../libs/imagefilters.js';
import { apply_effect_to_layer, apply_pixel_effect_to_layer } from './../../../libs/filters/effect-area.js';
import { apply_filter_to_layer } from './../../../libs/filters/filters.js';
import alertify from './../../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base classes of effects that change pixels of layer (effects that are layer filters extend css.js):
 * - Base_effect_class: change() gets and returns canvas
 * - Pixel_effect_class: change() gets and returns ImageData
 * - Filter_effect_class: ImageFilters function, runs in workers
 *
 * Effect needs a method with name of its file, that returns this.start(), and change(). Dialog, preview, saving and
 * thumbnail in effects browser are done here.
 */
class Base_effect_class {

	/**
	 * @param {string} title name of dialog and history step
	 * @param {object[]} [params] dialog fields. Without them effect is applied immediately.
	 */
	constructor(title, params = null) {
		this.title = title;
		this.params = params;
		this.POP = new Dialog_class();
	}

	/**
	 * returns dialog fields, override if default values depend on image
	 *
	 * @param {HTMLCanvasElement} [canvas] image, given for thumbnail. By default active layer.
	 * @returns {object[]|null}
	 */
	get_dialog_params(canvas) {
		return this.params;
	}

	/**
	 * shows dialog, or applies effect if it has no settings
	 */
	start() {
		if (app.Layers.warn_if_locked()) {
			return;
		}
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		var params = this.get_dialog_params();
		if (params == null) {
			return this.save({});
		}
		this.POP.show({
			title: this.title,
			preview: true,
			effects: true,
			params: params,
			on_change: (params, ctx, width, height, canvas) => this.preview(params, ctx, width, height, canvas),
			on_finish: (params) => this.save(params),
			on_record: (params) => this.get_recorded_params(params),
			on_play: (params) => this.get_played_params(params),
		});
	}

	/**
	 * returns params that are saved in recorded action, override if they depend on size of image
	 */
	get_recorded_params(params) {
		return params;
	}

	/**
	 * returns dialog params from recorded ones, opposite of get_recorded_params()
	 */
	get_played_params(params) {
		return params;
	}

	/**
	 * changes preview in dialog, override to show something more than result
	 *
	 * @param {object} params
	 * @param {CanvasRenderingContext2D} ctx contains image
	 * @param {int} width
	 * @param {int} height
	 * @param {HTMLCanvasElement} canvas canvas of ctx
	 */
	preview(params, ctx, width, height, canvas) {
		this.draw_small(this.scale_params(params, this.POP.preview_scale), ctx, width, height, canvas);
	}

	/**
	 * returns params for small image (preview or thumbnail), override if params are sizes in pixels of layer
	 *
	 * @param {object} params
	 * @param {object} [scale] {x, y} pixels of small image per pixel of layer
	 * @returns {object}
	 */
	scale_params(params, scale) {
		return params;
	}

	/**
	 * returns scale of small image for sizes that have no direction (radius)
	 */
	get_scale(scale) {
		return scale ? Math.sqrt(scale.x * scale.y) : 1;
	}

	/**
	 * applies effect to small image: preview or thumbnail
	 */
	draw_small(params, ctx, width, height, canvas) {
		var result = this.change(canvas, params);
		if (result !== canvas) {
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(result, 0, 0);
		}
	}

	/**
	 * draws thumbnail for effects browser
	 *
	 * @param {HTMLCanvasElement} canvas empty, same size as canvas_thumb
	 * @param {HTMLCanvasElement} canvas_thumb image
	 * @param {object} [scale] {x, y} pixels of canvas_thumb per pixel of layer
	 */
	demo(canvas, canvas_thumb, scale) {
		var ctx = canvas.getContext('2d');
		ctx.drawImage(canvas_thumb, 0, 0);
		var params = {};
		for (var param of this.get_dialog_params(canvas) || []) {
			params[param.name] = param.value;
		}
		this.draw_small(this.scale_params(params, scale), ctx, canvas_thumb.width, canvas_thumb.height, canvas);
	}

	/**
	 * returns how far effect reads neighbour pixels, see options.margin of apply_effect_to_layer()
	 *
	 * @returns {int|function}
	 */
	get_margin(params) {
		return 0;
	}

	/**
	 * applies effect to selected part of layer, or to whole layer
	 *
	 * @returns {Promise|undefined}
	 */
	save(params) {
		return apply_effect_to_layer((canvas, place) => this.change(canvas, params, place),
			{ description: this.title, margin: this.get_margin(params) });
	}

	/**
	 * @param {HTMLCanvasElement} canvas can be changed
	 * @param {object} params
	 * @param {object} [place] place of canvas in layer, see apply_effect_to_layer(). Not given if it is whole image.
	 * @returns {HTMLCanvasElement}
	 */
	change(canvas, params, place) {
		return canvas;
	}

	/**
	 * runs glfx filter
	 *
	 * @param {HTMLCanvasElement} canvas
	 * @param {string} name
	 * @param {...*} args
	 * @returns {HTMLCanvasElement} WebGL canvas, valid only until next call
	 */
	apply_glfx(canvas, name, ...args) {
		if (this.glfx == undefined) {
			this.glfx = glfx.canvas();
		}
		this.glfx.draw(this.glfx.texture(canvas))[name](...args).update();
		return this.glfx;
	}

}

export class Pixel_effect_class extends Base_effect_class {

	draw_small(params, ctx, width, height) {
		ctx.putImageData(this.change(ctx.getImageData(0, 0, width, height), params), 0, 0);
	}

	save(params) {
		return apply_pixel_effect_to_layer((data, place) => this.change(data, params, place),
			{ description: this.title, margin: this.get_margin(params) });
	}

	/**
	 * @param {ImageData} data can be changed
	 * @param {object} params
	 * @param {object} [place]
	 * @returns {ImageData}
	 */
	change(data, params, place) {
		return data;
	}

}

export class Filter_effect_class extends Pixel_effect_class {

	/**
	 * @param {string} title
	 * @param {string} filter name of ImageFilters function, must be in STRIP_RULES if it reads neighbour pixels
	 * @param {object[]} [params]
	 */
	constructor(title, filter, params) {
		super(title, params);
		this.filter = filter;
	}

	/**
	 * returns arguments of ImageFilters function, used by preview and by workers
	 *
	 * @param {object} data {width, height} size of whole image
	 * @param {object} params
	 * @returns {Array}
	 */
	filter_args(data, params) {
		return [];
	}

	change(data, params) {
		return ImageFilters[this.filter](data, ...this.filter_args(data, params));
	}

	save(params) {
		//history action is done when workers finish
		return apply_filter_to_layer(this.filter, (data) => this.filter_args(data, params), null, this.title);
	}

}

export default Base_effect_class;
