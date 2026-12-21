import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './../core/base-brush.js';
import {add_capsule} from './../libs/brush-engine.js';
import {inpaint_canvas, get_canvas_mask_bounds} from './../libs/inpaint/inpaint.js';
import {confirm_download, inpaint_canvas_ai, run_with_progress} from './../libs/ai/ai.js';
import {get_inpaint_area, has_transparency} from './../libs/ai/ai-core.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

//AI content of lower resolution is refined with details from image
const REFINE_SCALE = 0.7;

/**
 * Remove tool: paint over an object, on release the painted area is filled. Method AI: content is made by AI model
 * (libs/ai), Classic: copied from its surroundings (PatchMatch inpainting, see libs/inpaint). Classic is also used for
 * layer masks and transparent areas.
 */
class Remove_class extends Base_brush_class {

	constructor(ctx) {
		super();
		this.ctx = ctx;
		this.name = 'remove';
		this.title = 'Remove Tool';
		this.progress_message = 'Removing object...';
		this.mask_canvas = null;
		this.mask_ctx = null;
		this.mask_layer = null;
		this.mask_matrix = null;
		this.last_point = null;
		this.started = false;
		this.busy = false;
	}

	stroke_start(e, point, input) {
		if (this.busy) {
			alertify.error('Please wait, previous change is still processing.');
			return false;
		}
		if (app.Layers.warn_if_locked()) {
			return false;
		}
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return false;
		}
		this.started = true;

		//mask in layer pixel coordinates, painted in document coordinates
		var layer = app.Layers.get_pixel_layer();
		this.mask_layer = layer;
		this.mask_canvas = document.createElement('canvas');
		this.mask_canvas.width = layer.width_original;
		this.mask_canvas.height = layer.height_original;
		this.mask_ctx = this.mask_canvas.getContext('2d');
		//layer can be moved, resized and rotated
		this.mask_matrix = app.Selection.get_layer_matrix(layer);
		this.mask_ctx.setTransform(this.mask_matrix.inverse());

		this.last_point = point;
		this.draw_mask([point]);
		config.need_render = true;
	}

	stroke_move(e, points) {
		this.draw_mask(points);
		config.need_render = true;
	}

	stroke_end() {
		this.started = false;
		this.apply();
	}

	draw_mask(points) {
		var ctx = this.mask_ctx;
		ctx.fillStyle = '#ff0000';
		ctx.beginPath();
		for (var point of points) {
			add_capsule(ctx, this.last_point, point);
			this.last_point = point;
		}
		ctx.fill();
	}

	render_overlay(ctx) {
		if (this.mask_canvas == null || this.mask_layer == null)
			return;
		ctx.save();
		ctx.globalAlpha = 0.5;
		ctx.transform(...this.get_matrix_values());
		ctx.drawImage(this.mask_canvas, 0, 0);
		ctx.restore();
	}

	/**
	 * layer pixels -> document transformation, as arguments of ctx.transform()
	 */
	get_matrix_values() {
		var matrix = this.mask_matrix;
		return [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f];
	}

	/**
	 * creates new pixels of layer
	 *
	 * @param {CanvasImageSource} source_link layer pixels, or gray view of layer mask
	 * @param {HTMLCanvasElement} mask_canvas painted area
	 * @param {boolean} is_mask true if layer mask is edited
	 * @returns {Promise<HTMLCanvasElement|null>} null if nothing is changed
	 */
	async process(source_link, mask_canvas, is_mask) {
		var source = document.createElement('canvas');
		source.width = mask_canvas.width;
		source.height = mask_canvas.height;
		var ctx = source.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(source_link, 0, 0);

		var bounds = get_canvas_mask_bounds(mask_canvas);
		if (bounds == null) {
			return null;
		}
		var use_ai = this.getParams().method.value == 'AI' && !is_mask;
		if (use_ai) {
			//model knows only colors, so transparent areas are filled without it
			var area = get_inpaint_area(bounds, source.width, source.height);
			use_ai = !has_transparency(ctx.getImageData(area.x, area.y, area.width, area.height).data);
		}
		if (!use_ai) {
			return this.with_progress((on_progress) => inpaint_canvas(source, mask_canvas, on_progress));
		}

		if (!await confirm_download('inpaint')) {
			return null;
		}
		var guess = await run_with_progress('Removing object',
			(options) => inpaint_canvas_ai(source, mask_canvas, bounds, options));
		if (guess == null) {
			//failed or canceled
			return null;
		}
		if (guess.scale >= REFINE_SCALE) {
			return guess.canvas;
		}
		return this.with_progress((on_progress) => inpaint_canvas(source, mask_canvas, on_progress, guess));
	}

	/**
	 * runs task and shows its progress, errors are shown to user
	 *
	 * @param {function} task function(on_progress) returns Promise
	 * @returns {Promise<*>} result of task, null if it failed
	 */
	async with_progress(task) {
		var notification = alertify.message(this.progress_message + ' 0%', 0);
		try {
			return await task((value) => {
				notification.setContent(this.progress_message + ' ' + Math.round(value * 100) + '%');
			});
		}
		catch (error) {
			alertify.error(error.message);
			return null;
		}
		finally {
			notification.dismiss();
		}
	}

	async apply() {
		var layer = this.mask_layer;
		var mask_canvas = this.mask_canvas;
		//pixels, or gray view of layer mask if mask is edited
		var source_link = this.Base_layers.get_pixel_source(layer);
		var is_mask = this.Base_layers.is_mask_edit(layer);
		var target = is_mask ? 'gray' : 'link';

		this.busy = true;
		var result = null;
		try {
			result = await this.process(source_link, mask_canvas, is_mask);
		}
		finally {
			this.busy = false;
			this.clear_mask();
		}

		if (result == null)
			return;

		//layer changed or was deleted while processing
		var current = this.Base_layers.get_layer(layer.id);
		if (current == null || this.Base_layers.get_pixel_source(current) !== source_link) {
			alertify.error('Layer was changed while processing, change was canceled.');
			return;
		}

		await app.State.do_action(
			new app.Actions.Bundle_action(this.name + '_tool', this.title, [
				new app.Actions.Update_layer_image_action(result, layer.id, null, { target: target })
			])
		);
	}

	clear_mask() {
		if (this.mask_canvas) {
			this.mask_canvas.width = 1;
			this.mask_canvas.height = 1;
		}
		this.mask_canvas = null;
		this.mask_ctx = null;
		this.mask_layer = null;
		this.mask_matrix = null;
		config.need_render = true;
	}

}
export default Remove_class;
