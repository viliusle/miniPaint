/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from "./../../app.js";
import config from "./../../config.js";
import { apply_mask, mask_to_gray, gray_data_to_mask, transform_mask } from "./../../libs/layer-mask.js";
import { is_group } from "./../../libs/layer-groups.js";

/**
 * Layer masks of app.Layers (layer.mask, layer.mask_enabled, mask_x, mask_y, see layer description in
 * core/base-layers.js): mask edit mode, pixels that tools and effects edit, and rendering through mask. Pixel
 * operations on masks are in libs/layer-mask.js. Public methods are also available on app.Layers.
 */
class Layer_masks_class {
	/**
	 * @param {Base_layers_class} layers
	 */
	constructor(layers) {
		this.layers = layers;
		//id of layer whose mask is edited instead of pixels, see is_mask_edit()
		this.mask_edit_layer_id = null;
		this.mask_temp = null;
		this.mask_temp_canvases = [];
	}

	/**
	 * true if layer of this type can have mask
	 */
	can_have_mask(layer) {
		return layer != null && layer.type != null;
	}

	/**
	 * true if layer mask has own position, not layer pixels: layers other than image and adjustment layer
	 * (text, vector, group), see get_mask_frame()
	 */
	has_mask_frame(layer) {
		return this.can_have_mask(layer) && layer.type != 'image' && layer.type != 'adjustment';
	}

	/**
	 * returns position of mask pixels in document for layer with has_mask_frame(): mask has document pixel size, it
	 * moves with layer
	 *
	 * @param {object} layer
	 * @param {HTMLCanvasElement} [mask] default layer.mask
	 * @returns {{x: number, y: number, width: int, height: int, width_original: int, height_original: int, rotate: int}}
	 */
	get_mask_frame(layer, mask) {
		mask = mask || layer.mask;
		var base = this.get_mask_frame_origin(layer);
		return {
			x: base.x + (layer.mask_x || 0),
			y: base.y + (layer.mask_y || 0),
			width: mask.width,
			height: mask.height,
			width_original: mask.width,
			height_original: mask.height,
			rotate: 0,
		};
	}

	/**
	 * returns point that mask position (mask_x, mask_y) is relative to: layer position, 0 for group
	 */
	get_mask_frame_origin(layer) {
		if (is_group(layer)) {
			return { x: 0, y: 0 };
		}
		return { x: Number(layer.x) || 0, y: Number(layer.y) || 0 };
	}

	/**
	 * Returns settings that convert mask with own position (see get_mask_frame()) to mask of image layer that will have
	 * given position, rotate 0: mask stays at its place in document. Empty object if layer has no such mask.
	 *
	 * @param {object} layer
	 * @param {{x: number, y: number, width: int, height: int}} rect new position and size of layer pixels
	 * @returns {object}
	 */
	get_mask_frame_to_pixels_settings(layer, rect) {
		if (!this.has_mask_frame(layer) || layer.mask == null) {
			return {};
		}
		var frame = this.get_mask_frame(layer);
		var mask = document.createElement('canvas');
		mask.width = Math.max(1, rect.width);
		mask.height = Math.max(1, rect.height);
		mask.getContext('2d').drawImage(layer.mask, frame.x - rect.x, frame.y - rect.y);
		return { mask: mask, mask_x: null, mask_y: null };
	}

	/**
	 * Returns action that moves and scales mask with own position (see get_mask_frame()) together with document change,
	 * e.g. resize of image. null if layer has no such mask.
	 *
	 * @param {object} layer
	 * @param {DOMMatrix} matrix old document coordinates to new ones
	 * @param {object} [changes] new values of layer x, y, if they change in same step
	 * @returns {Update_layer_action|null}
	 */
	get_mask_frame_transform_action(layer, matrix, changes) {
		if (!this.has_mask_frame(layer) || layer.mask == null) {
			return null;
		}
		var frame = this.get_mask_frame(layer);
		var pixels_matrix = DOMMatrix.fromMatrix(matrix).translateSelf(frame.x, frame.y);
		var points = [[0, 0], [frame.width, 0], [0, frame.height], [frame.width, frame.height]]
			.map(([x, y]) => pixels_matrix.transformPoint(new DOMPoint(x, y)));
		var left = Math.floor(Math.min(...points.map((point) => point.x)));
		var top = Math.floor(Math.min(...points.map((point) => point.y)));
		var right = Math.ceil(Math.max(...points.map((point) => point.x)));
		var bottom = Math.ceil(Math.max(...points.map((point) => point.y)));
		var mask = document.createElement('canvas');
		mask.width = Math.max(1, right - left);
		mask.height = Math.max(1, bottom - top);
		var ctx = mask.getContext('2d');
		var mask_matrix = new DOMMatrix().translateSelf(-left, -top).multiplySelf(pixels_matrix);
		ctx.imageSmoothingEnabled = !this.layers.Selection.is_integer_translation(mask_matrix);
		ctx.setTransform(mask_matrix);
		ctx.drawImage(layer.mask, 0, 0);
		var origin = this.get_mask_frame_origin(Object.assign({}, layer, changes));
		return new app.Actions.Update_layer_action(layer.id, {
			mask: mask,
			mask_x: left - origin.x,
			mask_y: top - origin.y,
		});
	}

	/**
	 * Returns action that moves mask with own position of group (see get_mask_frame()), e.g. when its layers are moved.
	 * null if group has no mask.
	 *
	 * @param {object} layer
	 * @param {number} dx
	 * @param {number} dy
	 * @returns {Update_layer_action|null}
	 */
	get_group_mask_move_action(layer, dx, dy) {
		if (!is_group(layer) || layer.mask == null || (dx == 0 && dy == 0)) {
			return null;
		}
		return new app.Actions.Update_layer_action(layer.id, {
			mask_x: (layer.mask_x || 0) + dx,
			mask_y: (layer.mask_y || 0) + dy,
		});
	}

	/**
	 * Returns layer as tools and effects see its pixels: same layer for image and adjustment layer. Layer with own
	 * mask position (text, vector, group, see has_mask_frame()) whose pixels are only its mask: object that reads and
	 * writes this layer, but its x, y, width, height, width_original, height_original and rotate describe mask
	 * pixels. Use it where layer geometry is used together with get_pixel_source().
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {object}
	 */
	get_pixel_layer(layer) {
		layer = layer === undefined ? config.layer : layer;
		if (layer == null || layer._pixel_frame === true || !this.has_mask_frame(layer) || layer.mask == null
			|| typeof layer.mask == 'string') {
			return layer;
		}
		var frame = this.get_mask_frame(layer);
		frame._pixel_frame = true;
		frame._transform_preview = null;
		var in_frame = (key) => Object.prototype.hasOwnProperty.call(frame, key);
		//other properties are read and written on layer itself
		return new Proxy(layer, {
			get: (target, key) => in_frame(key) ? frame[key] : target[key],
			has: (target, key) => in_frame(key) || key in target,
			ownKeys: (target) => [...new Set([...Reflect.ownKeys(target), ...Object.keys(frame)])],
			getOwnPropertyDescriptor: (target, key) => in_frame(key)
				? { value: frame[key], writable: true, enumerable: true, configurable: true }
				: Reflect.getOwnPropertyDescriptor(target, key),
		});
	}

	/**
	 * true if tools and effects can edit pixels of layer: image layer, or mask of adjustment layer. Use
	 * get_pixel_source() to read them.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {boolean}
	 */
	has_pixels(layer) {
		layer = layer || config.layer;
		return layer != null && (layer.type == 'image' || this.is_mask_edit(layer));
	}

	/**
	 * draws image of image layer with layer position, size and rotation. Changes ctx transform.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {CanvasImageSource} source layer pixels
	 */
	draw_layer_source(ctx, layer, source) {
		ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
		ctx.rotate((layer.rotate * Math.PI) / 180);
		ctx.drawImage(source, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
	}

	/**
	 * true if layer is rendered through its mask
	 *
	 * @param {object} layer
	 * @returns {boolean}
	 */
	has_active_mask(layer) {
		return this.can_have_mask(layer) && layer.mask != null && layer.mask_enabled !== false;
	}

	/**
	 * true if layer mask is edited instead of layer pixels: tools and effects get gray view of mask from
	 * get_pixel_source(), and Update_layer_image_action saves result into mask. Adjustment layer has only mask, so
	 * it is always edited.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {boolean}
	 */
	is_mask_edit(layer) {
		layer = layer || config.layer;
		if (!this.can_have_mask(layer) || layer.mask == null) {
			return false;
		}
		return this.layers.is_adjustment(layer) || this.mask_edit_layer_id == layer.id;
	}

	/**
	 * selects what is edited on layer with mask: mask (true) or pixels. Not part of history, like tool selection.
	 *
	 * @param {int} layer_id
	 * @param {boolean} enabled
	 */
	set_mask_edit(layer_id, enabled) {
		this.mask_edit_layer_id = enabled ? parseInt(layer_id) : null;
		config.need_render = true;
		this.layers.refresh_gui();
	}

	/**
	 * returns image that tools and effects edit for image layer: layer pixels, or gray view of mask
	 * (white = visible) if mask is edited (see is_mask_edit()). Read only.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {CanvasImageSource}
	 */
	get_pixel_source(layer) {
		layer = layer || config.layer;
		if (this.is_mask_edit(layer)) {
			return mask_to_gray(layer.mask);
		}
		return layer.link;
	}

	/**
	 * Returns action that changes layer mask same way as layer pixels are changed by geometry change (flip, crop,
	 * resize, skew), or null if layer has no mask. Use it in same history step as pixel change.
	 *
	 * @param {object} layer
	 * @param {int} width new pixels size
	 * @param {int} height
	 * @param {function} draw function(ctx, mask) draws mask on new canvas, same way as layer pixels
	 * @returns {Update_layer_image_action|null}
	 */
	get_mask_transform_action(layer, width, height, draw) {
		if (!this.can_have_mask(layer) || layer.mask == null || this.has_mask_frame(layer)) {
			//mask with own position: see get_mask_frame_transform_action()
			return null;
		}
		var mask = transform_mask(layer.mask, width, height, draw);
		return new app.Actions.Update_layer_image_action(mask, layer.id, null, { selection: false, target: 'mask' });
	}

	/**
	 * returns image to draw for image layer: pixels (or tool preview) multiplied by mask
	 *
	 * @param {object} layer
	 * @returns {CanvasImageSource}
	 */
	get_image_render_source(layer) {
		//link_canvas: live preview of tool, shown through pixel selection. If mask is edited, it is preview of
		//mask (see render_mask_preview()), not shown while mask is disabled.
		var source = layer.link_canvas != null && !this.is_mask_preview_canvas(layer)
			? this.layers.Selection.get_render_source(layer) : layer.link;
		if (!this.has_active_mask(layer) || source == null || source.complete === false || !source.width) {
			return source;
		}
		if (source !== layer.link) {
			//tool preview changes every frame
			this.mask_temp = apply_mask(source, layer.mask, this.mask_temp);
			return this.mask_temp;
		}
		var cache = layer._mask_render;
		if (cache == null || cache.link !== layer.link || cache.mask !== layer.mask) {
			cache = layer._mask_render = {
				link: layer.link,
				mask: layer.mask,
				canvas: apply_mask(layer.link, layer.mask),
			};
		}
		return cache.canvas;
	}

	/**
	 * returns info about mask being painted on image layer, or null
	 *
	 * @param {object} layer
	 * @returns {{draft: object|null}|null}
	 */
	get_mask_preview(layer) {
		if (!this.has_active_mask(layer)) {
			return null;
		}
		var draft = layer._mask_draft;
		if (draft != null) {
			if (config.layers.indexOf(draft) != -1 && draft._mask_target_id == layer.id) {
				return { draft: draft };
			}
			delete layer._mask_draft;
		}
		if (this.is_mask_preview_canvas(layer)) {
			//tool preview (e.g. erase) of gray view of mask
			return { draft: null };
		}
		return null;
	}

	/**
	 * true if layer.link_canvas (live tool preview) is gray view of mask, not pixels
	 */
	is_mask_preview_canvas(layer) {
		return layer.link_canvas != null && layer.link_canvas_mask !== false && this.is_mask_edit(layer);
	}

	/**
	 * Renders image layer whose mask is being painted (tool preview or draft layer of brush, pencil, gradient),
	 * in resolution of target canvas: gray view of mask with changes is converted to mask values only for
	 * visible pixels, so it is fast enough for every frame.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {{draft: object|null}} preview see get_mask_preview()
	 */
	render_mask_preview(ctx, layer, preview) {
		var mask = this.get_screen_mask(ctx, layer, preview);
		if (mask == null) {
			return;
		}
		var width = mask.width;
		var height = mask.height;

		//layer pixels through mask
		var b = this.get_mask_temp_canvas(1, width, height);
		var b_ctx = b.getContext('2d');
		b_ctx.save();
		b_ctx.setTransform(new DOMMatrix().translateSelf(-mask.x, -mask.y).multiplySelf(ctx.getTransform()));
		b_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		this.draw_layer_source(b_ctx, layer, layer.link);
		b_ctx.restore();
		b_ctx.globalCompositeOperation = 'destination-in';
		b_ctx.drawImage(mask.canvas, 0, 0, width, height, 0, 0, width, height);
		b_ctx.globalCompositeOperation = 'source-over';

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(b, 0, 0, width, height, mask.x, mask.y, width, height);
		ctx.restore();
	}

	/**
	 * Renders layer mask in resolution of target canvas, only visible part.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {{draft: object|null}|null} preview mask is being painted, see get_mask_preview()
	 * @returns {{canvas: HTMLCanvasElement, x: int, y: int, width: int, height: int}|null} position on ctx canvas.
	 *     Mask is in top left part of canvas, alpha = value. Canvas is reused for next mask. null if not visible.
	 */
	get_screen_mask(ctx, layer, preview) {
		var matrix = ctx.getTransform();
		layer = this.get_pixel_layer(layer);
		var transform_preview = this.layers.renderer.get_transform_preview(layer);
		if (transform_preview != null) {
			//mask of adjustment layer, free transform is not applied yet
			preview = null;
			layer = Object.assign({}, layer, transform_preview, {
				rotate: 0,
				mask: transform_preview.canvas,
				width_original: transform_preview.canvas.width,
				height_original: transform_preview.canvas.height,
			});
		}
		var pixels_matrix = matrix.multiply(this.layers.Selection.get_layer_matrix(layer));
		var w = layer.width_original || layer.width;
		var h = layer.height_original || layer.height;
		var points = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => pixels_matrix.transformPoint(new DOMPoint(x, y)));
		var left = Math.max(0, Math.floor(Math.min(...points.map((p) => p.x))));
		var top = Math.max(0, Math.floor(Math.min(...points.map((p) => p.y))));
		var right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...points.map((p) => p.x))));
		var bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...points.map((p) => p.y))));
		if (right <= left || bottom <= top) {
			return null;
		}
		var width = right - left;
		var height = bottom - top;
		var offset = new DOMMatrix().translateSelf(-left, -top).multiplySelf(matrix);
		var result = { canvas: null, x: left, y: top, width: width, height: height };

		if (preview == null) {
			var canvas = result.canvas = this.get_mask_temp_canvas(2, width, height);
			var mask_ctx = canvas.getContext('2d');
			mask_ctx.save();
			mask_ctx.setTransform(offset);
			mask_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
			this.draw_layer_source(mask_ctx, layer, layer.mask);
			mask_ctx.restore();
			return result;
		}

		//gray view of mask with changes
		var a = this.get_mask_temp_canvas(0, width, height);
		var a_ctx = a.getContext('2d', { willReadFrequently: true });
		a_ctx.save();
		a_ctx.setTransform(offset);
		a_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		if (preview.draft != null) {
			var draft = preview.draft;
			this.draw_layer_source(a_ctx, layer, mask_to_gray(layer.mask));
			a_ctx.setTransform(offset);
			a_ctx.globalAlpha = draft.opacity == null ? 1 : draft.opacity / 100;
			a_ctx.globalCompositeOperation = draft.composition || 'source-over';
			this.layers.rendering_mask_draft = draft;
			try {
				this.layers.render_object(a_ctx, draft);
			}
			finally {
				this.layers.rendering_mask_draft = null;
			}
		}
		else {
			this.draw_layer_source(a_ctx, layer, this.layers.Selection.get_render_source(layer));
		}
		a_ctx.restore();
		//to mask values
		var image_data = a_ctx.getImageData(0, 0, width, height);
		gray_data_to_mask(image_data.data);
		a_ctx.putImageData(image_data, 0, 0);
		result.canvas = a;
		return result;
	}

	/**
	 * Draws layer with own mask position (see has_mask_frame()) through its mask: content is drawn on temporary
	 * canvas of visible mask area, in resolution of ctx canvas.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates, with opacity, composition and filter of layer
	 * @param {object} layer
	 * @param {function} draw function(ctx) draws layer content, without mask
	 */
	render_masked(ctx, layer, draw) {
		var mask = this.get_screen_mask(ctx, layer, this.get_mask_preview(layer));
		if (mask == null) {
			return;
		}
		var canvas = this.get_mask_temp_canvas(3, mask.width, mask.height);
		var temp_ctx = canvas.getContext('2d');
		temp_ctx.save();
		temp_ctx.setTransform(new DOMMatrix().translateSelf(-mask.x, -mask.y).multiplySelf(ctx.getTransform()));
		temp_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		temp_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
		try {
			draw(temp_ctx);
		}
		finally {
			temp_ctx.restore();
		}
		temp_ctx.globalCompositeOperation = 'destination-in';
		temp_ctx.drawImage(mask.canvas, 0, 0, mask.width, mask.height, 0, 0, mask.width, mask.height);
		temp_ctx.globalCompositeOperation = 'source-over';

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(canvas, 0, 0, mask.width, mask.height, mask.x, mask.y, mask.width, mask.height);
		ctx.restore();
	}

	/**
	 * Multiplies pixels of canvas by mask of layer, if it has active mask. Canvas must contain only this layer
	 * (e.g. rendered group).
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 */
	apply_screen_mask(ctx, layer) {
		if (!this.has_active_mask(layer)) {
			return;
		}
		var mask = this.get_screen_mask(ctx, layer, this.get_mask_preview(layer));
		var width = ctx.canvas.width;
		var height = ctx.canvas.height;
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.filter = 'none';
		if (mask == null) {
			ctx.clearRect(0, 0, width, height);
		}
		else {
			//outside of mask: hidden
			ctx.clearRect(0, 0, width, mask.y);
			ctx.clearRect(0, mask.y + mask.height, width, height - mask.y - mask.height);
			ctx.clearRect(0, mask.y, mask.x, mask.height);
			ctx.clearRect(mask.x + mask.width, mask.y, width - mask.x - mask.width, mask.height);
			ctx.globalCompositeOperation = 'destination-in';
			ctx.drawImage(mask.canvas, 0, 0, mask.width, mask.height, mask.x, mask.y, mask.width, mask.height);
		}
		ctx.restore();
	}

	/**
	 * returns reused temporary canvas for mask preview, at least of given size, transparent
	 */
	get_mask_temp_canvas(index, width, height) {
		var canvas = this.mask_temp_canvases[index];
		if (canvas == null || canvas.width < width || canvas.height < height) {
			canvas = document.createElement('canvas');
			canvas.width = Math.max(width, canvas ? canvas.width : 0);
			canvas.height = Math.max(height, canvas ? canvas.height : 0);
			this.mask_temp_canvases[index] = canvas;
		}
		else {
			var ctx = canvas.getContext('2d', { willReadFrequently: index == 0 });
			ctx.reset();
		}
		return canvas;
	}
}

export default Layer_masks_class;
