import app from './../app.js';
import config from './../config.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';
import { Base_action } from './base.js';
import {
	Image_patch,
	copy_to_layer_canvas,
	get_source_size,
	get_diff_rect,
} from './../libs/layer-image.js';
import { mask_to_gray, gray_to_mask } from './../libs/layer-mask.js';

export class Update_layer_image_action extends Base_action {
	/**
	 * updates layer image data
	 *
	 * Layer gets a copy of canvas, so caller can reuse or change canvas later. History keeps only the changed
	 * area of image (old pixels, and new pixels after undo), not full images.
	 *
	 * @param {canvas} canvas
	 * @param {int} layer_id (optional)
	 * @param {{x: int, y: int, width: int, height: int}} changed_rect (optional) area that contains all changed
	 *     pixels, if caller knows it (empty rectangle = nothing changed). Then pixels are not compared again.
	 * @param {object} options (optional)
	 * @param {boolean} options.selection default true: if pixels are selected (app.Selection), only selected area
	 *     changes: new pixels are applied through selection mask. Ignored if image size changes. Use false for
	 *     changes that must affect whole layer (geometry like flip) or that already handle selection.
	 * @param {string} options.target what is changed. Default: layer pixels, or layer mask if user edits mask
	 *     (Layers.is_mask_edit()), then canvas is gray view of mask (Layers.get_pixel_source()) and is converted
	 *     to mask values. 'link': always pixels (geometry changes). 'mask': layer mask, canvas is mask itself
	 *     (alpha = value), see libs/layer-mask.js.
	 * @param {string} options.description name of history step, if action is not in bundle
	 */
	constructor(canvas, layer_id, changed_rect, options) {
		super('update_layer_image', options && options.description ? options.description : 'Update Layer Image');
		this.canvas = canvas;
		if (layer_id == null)
			layer_id = config.layer.id;
		this.layer_id = parseInt(layer_id);
		this.changed_rect = changed_rect || null;
		this.use_selection = !(options && options.selection === false);
		//'link' (pixels), 'mask' (canvas is mask: alpha = value), or null: auto, 'gray' if mask is edited
		this.target = options && options.target ? options.target : null;
		this.property = this.target == 'mask' || this.target == 'gray' ? 'mask' : 'link';
		this.rect = null; //changed area, null if nothing changed
		this.full = false; //whole image replaced (size changed or all pixels changed)
		this.old_patch = null;
		this.new_patch = null;
		this.old_link = null; //only if old image had no pixels
	}

	/**
	 * returns part of rect inside bounds, or null if empty
	 */
	clip_rect(rect, bounds) {
		var x = Math.max(bounds.x, Math.floor(rect.x));
		var y = Math.max(bounds.y, Math.floor(rect.y));
		var right = Math.min(bounds.x + bounds.width, Math.ceil(rect.x + rect.width));
		var bottom = Math.min(bounds.y + bounds.height, Math.ceil(rect.y + rect.height));
		if (right <= x || bottom <= y)
			return null;
		return { x: x, y: y, width: right - x, height: bottom - y };
	}

	get_image_layer() {
		var layer = app.Layers.get_layer(this.layer_id);
		if (!layer) {
			throw new Error('Aborted - layer with specified id doesn\'t exist');
		}
		var is_mask = this.target == 'mask' || this.target == 'gray';
		if (layer.type != 'image' && !app.Layers.is_mask_edit(layer) && !(is_mask && layer.mask != null)) {
			alertify.error('Error: layer must be image.');
			throw new Error('Aborted - layer is not an image');
		}
		return layer;
	}

	get_changed_layer_ids() {
		return [this.layer_id];
	}

	async do() {
		var layer = this.get_image_layer();
		super.do();

		if (this.canvas) {
			//first run
			if (this.target == null) {
				//layer mask edited instead of pixels: canvas is gray view of mask
				this.target = app.Layers.is_mask_edit(layer) ? 'gray' : 'link';
			}
			this.property = this.target == 'link' ? 'link' : 'mask';
			if (this.property == 'mask' && layer.mask == null) {
				alertify.error('Layer has no mask.');
				throw new Error('Aborted - layer has no mask');
			}
			var gray = this.target == 'gray';
			var old_link = layer[this.property];
			var old_size = get_source_size(old_link);
			//image of same kind as canvas: pixels, or gray view of mask
			var old_source = gray ? mask_to_gray(old_link) : old_link;
			var selected = null;
			if (this.use_selection && old_size != null && app.Selection
				&& old_size.width == this.canvas.width && old_size.height == this.canvas.height) {
				selected = app.Selection.apply_to_layer_image(layer, old_source, this.canvas, old_size.width, old_size.height);
			}
			var new_link;
			if (selected == null) {
				if (gray && this.changed_rect == null && old_size != null
					&& old_size.width == this.canvas.width && old_size.height == this.canvas.height) {
					//find changed area in gray view (cached gray view is CPU backed, fast to read), so only that
					//area is converted to mask values and compared
					this.changed_rect = get_diff_rect(old_source, this.canvas, old_size.width, old_size.height)
						|| { x: 0, y: 0, width: 0, height: 0 };
				}
				new_link = gray ? gray_to_mask(this.canvas, old_link, this.changed_rect) : copy_to_layer_canvas(this.canvas);
			}
			else if (selected.rect == null) {
				//selection does not cover layer: nothing changes
				new_link = old_link;
				this.changed_rect = { x: 0, y: 0, width: 0, height: 0 };
			}
			else {
				//only selected area changes
				new_link = selected.canvas; //new canvas, not shared
				var rect = selected.rect;
				if (this.changed_rect != null) {
					rect = this.clip_rect(this.changed_rect, rect) || { x: 0, y: 0, width: 0, height: 0 };
				}
				this.changed_rect = rect;
				if (gray) {
					new_link = gray_to_mask(new_link, old_link, rect);
				}
			}
			if (gray && new_link !== old_link) {
				//compare mask values, not gray view
				this.canvas = new_link;
			}

			if (old_size == null) {
				this.full = true;
				this.old_link = old_link;
			}
			else {
				var whole = { x: 0, y: 0, width: old_size.width, height: old_size.height };
				if (old_size.width == new_link.width && old_size.height == new_link.height) {
					if (this.changed_rect != null) {
						this.rect = this.clip_rect(this.changed_rect, whole);
					}
					else {
						try {
							//compare with caller's canvas (same pixels as new_link): it may be CPU backed
							//(willReadFrequently), then reading it is much faster than reading new GPU canvas
							this.rect = get_diff_rect(old_link, this.canvas, old_size.width, old_size.height);
						}
						catch (error) {
							//pixels can not be read, e.g. tainted image
							this.rect = whole;
						}
					}
					this.full = this.rect != null && this.rect.width == whole.width && this.rect.height == whole.height;
				}
				else {
					this.full = true;
				}
				if (this.full) {
					this.rect = whole;
				}
				if (this.rect != null) {
					this.old_patch = new Image_patch(old_link, this.rect);
				}
			}
			this.canvas = null;
			this.changed_rect = null;
		}
		else {
			//redo
			var new_link = layer[this.property];
			if (this.full) {
				new_link = await this.patch_to_link(this.new_patch);
			}
			else if (this.rect != null) {
				new_link = await this.apply_patch(layer[this.property], this.new_patch);
			}
		}

		layer[this.property] = new_link;
		this.update_estimate();
		config.need_render = true;
	}

	async undo() {
		var layer = this.get_image_layer();
		super.undo();

		var current = layer[this.property];
		var restored = current;
		if (this.full) {
			if (this.new_patch == null) {
				var size = get_source_size(current);
				this.new_patch = new Image_patch(current, { x: 0, y: 0, width: size.width, height: size.height });
			}
			restored = this.old_patch ? await this.patch_to_link(this.old_patch) : this.old_link;
		}
		else if (this.rect != null) {
			if (this.new_patch == null) {
				this.new_patch = new Image_patch(current, this.rect);
			}
			restored = await this.apply_patch(current, this.old_patch);
		}

		layer[this.property] = restored;
		this.update_estimate();
		config.need_render = true;
	}

	/**
	 * returns full image from patch, as value for layer.link
	 */
	async patch_to_link(patch) {
		var image = await patch.get_image();
		if (image === patch.raw) {
			//reference to old immutable layer.link
			return image;
		}
		var link = copy_to_layer_canvas(image);
		patch.release(image);
		return link;
	}

	/**
	 * returns new canvas: copy of link with patch area replaced
	 */
	async apply_patch(link, patch) {
		var image = await patch.get_image();
		var result = copy_to_layer_canvas(link);
		var ctx = result.getContext('2d');
		ctx.clearRect(patch.x, patch.y, patch.width, patch.height);
		ctx.drawImage(image, patch.x, patch.y);
		patch.release(image);
		return result;
	}

	update_estimate() {
		this.memory_estimate = (this.old_patch ? this.old_patch.get_memory_size() : 0)
			+ (this.new_patch ? this.new_patch.get_memory_size() : 0);
	}

	free() {
		if (this.old_patch) {
			this.old_patch.free();
			this.old_patch = null;
		}
		if (this.new_patch) {
			this.new_patch.free();
			this.new_patch = null;
		}
		this.old_link = null;
		this.canvas = null;
	}
}
