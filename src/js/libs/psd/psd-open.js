/*
 * Opens PSD files: converts content of file to document object of File_open_class.load_document(), same format as JSON
 * file, only images and masks are canvases instead of data URLs.
 *
 * What miniPaint does not have is replaced with the nearest thing that looks the same (or similar), and user gets
 * warning about it: smart objects and shapes are opened as pixels.
 */

import { create_canvas } from './../layer-image.js';
import { is_group } from './../layer-groups.js';
import { read_psd_file } from './psd-file.js';
import { text_from_psd } from './psd-text.js';
import { composition_from_psd, adjustment_from_psd, effects_from_psd, gradient_from_psd, color_from_psd } from './psd-values.js';

const NO_POSITION = { x: null, y: null, width: null, height: null, width_original: null, height_original: null, rotate: null };

class Psd_converter_class {

	constructor(psd, images) {
		this.psd = psd;
		this.images = images;
		this.layers = [];
		this.data = [];
		this.warnings = new Set();
		this.warn = (text) => this.warnings.add(text);
	}

	async convert() {
		var psd = this.psd;
		if (psd.children.length == 0) {
			//only flat image
			this.add_layer({ name: 'Background', type: 'image' }, 0);
			this.set_image(this.images.get('0document') || create_canvas(psd.width, psd.height), 0, 0);
		}
		await this.add_layers(psd.children, 0, []);
		if (!this.layers.some((layer) => !is_group(layer) && layer.type != 'adjustment')) {
			//document needs at least one normal layer
			this.add_layer({ name: 'Layer', type: null }, 0);
		}

		//active layer: top one
		var top = this.layers.filter((layer) => layer.parent_id == 0).pop();
		return {
			info: {
				width: psd.width,
				height: psd.height,
				layer_active: top.id,
				guides: psd.guides.map((guide) => (guide.direction == 'horizontal'
					? { x: null, y: Math.round(guide.location) }
					: { x: Math.round(guide.location), y: null })),
			},
			layers: this.layers,
			data: this.data,
		};
	}

	/**
	 * @param {object} settings
	 * @param {int} parent_id
	 * @returns {object}
	 */
	add_layer(settings, parent_id) {
		var id = this.layers.length + 1;
		var layer = Object.assign({ id: id, parent_id: parent_id, order: id }, settings);
		this.layers.push(layer);
		return layer;
	}

	/**
	 * sets pixels and position of last added layer
	 */
	set_image(canvas, x, y, mask, mask_enabled = true) {
		var layer = this.layers[this.layers.length - 1];
		Object.assign(layer, {
			x: x,
			y: y,
			width: canvas.width,
			height: canvas.height,
			width_original: canvas.width,
			height_original: canvas.height,
			mask_enabled: mask_enabled,
		});
		this.data.push({ id: layer.id, data: canvas, mask: mask });
	}

	/**
	 * @param {object[]} psd_layers bottom first
	 * @param {int} parent_id
	 * @param {object[]} group_masks masks of groups, layers of them are in this list
	 */
	async add_layers(psd_layers, parent_id, group_masks) {
		for (var psd_layer of psd_layers) {
			var settings = this.get_settings(psd_layer);
			if (psd_layer.children) {
				Object.assign(settings, {
					type: 'group',
					color: null,
					params: { collapsed: psd_layer.opened === false },
					...NO_POSITION,
				});
				var group = this.add_layer(settings, parent_id);
				this.add_frame_mask(group, psd_layer, 0, 0);
				if (psd_layer.artboard) {
					this.warn('artboards (opened as groups)');
					this.add_artboard_background(psd_layer.artboard, group.id);
				}
				await this.add_layers(psd_layer.children, group.id, group_masks);
			}
			else if (psd_layer.adjustment) {
				this.add_adjustment(psd_layer, settings, parent_id, group_masks);
			}
			else {
				await this.add_pixel_layer(psd_layer, settings, parent_id, group_masks);
			}
		}
	}

	/**
	 * adds color of artboard as bottom layer of its group
	 */
	add_artboard_background({ rect, color, type }, group_id) {
		//1 - white, 2 - black, 3 - transparent, 4 - other color
		var fill = { 1: '#ffffff', 2: '#000000', 4: color_from_psd(color) }[type];
		//only part that is inside of document
		var x = Math.max(0, rect.left);
		var y = Math.max(0, rect.top);
		var width = Math.min(this.psd.width, rect.right) - x;
		var height = Math.min(this.psd.height, rect.bottom) - y;
		if (!fill || !(width > 0 && height > 0)) {
			return;
		}
		var canvas = create_canvas(width, height);
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = fill;
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		this.add_layer({ name: 'Artboard background', type: 'image' }, group_id);
		this.set_image(canvas, x, y);
	}

	/**
	 * returns settings that all types of layers have
	 */
	get_settings(psd_layer) {
		var composition = composition_from_psd(psd_layer.blendMode, this.warn);
		var effects = effects_from_psd(psd_layer.adjustment ? null : psd_layer.effects,
			{ angle: this.psd.global_angle, altitude: this.psd.global_altitude }, this.warn);
		if (psd_layer.has_blend_ranges) {
			this.warn('"Blend If" settings');
		}
		var opacity = psd_layer.opacity == null ? 1 : psd_layer.opacity;
		if (psd_layer.fillOpacity != null && psd_layer.fillOpacity < 1) {
			opacity *= psd_layer.fillOpacity;
			if (effects.styles || effects.filters.length > 0) {
				this.warn('fill opacity of layers with effects');
			}
		}
		//lock all, or pixels and position: layer can not be changed. Other locks are not supported.
		var locks = psd_layer.protected || {};
		var locked = locks.all === true || (locks.composite === true && locks.position === true);
		if (!locked && (locks.composite || locks.position || locks.transparency)) {
			this.warn('partial layer locks (opened unlocked)');
		}
		return {
			name: psd_layer.name || 'Layer',
			visible: !psd_layer.hidden,
			locked: locked,
			opacity: Math.round(opacity * 100),
			composition: composition,
			clipped: psd_layer.clipping === true,
			styles: effects.styles,
			filters: effects.filters,
		};
	}

	add_adjustment(psd_layer, settings, parent_id, group_masks) {
		var data = adjustment_from_psd(psd_layer.adjustment, this.warn);
		if (data == null) {
			return;
		}
		Object.assign(settings, { type: 'adjustment', data: data, color: null, ...NO_POSITION });
		var layer = this.add_layer(settings, parent_id);
		var { width, height } = this.psd;
		var { mask, enabled } = this.get_mask(psd_layer, group_masks, 0, 0, width, height);
		if (mask) {
			Object.assign(layer, { x: 0, y: 0, width: width, height: height, width_original: width, height_original: height,
				rotate: 0, mask_enabled: enabled });
			this.data.push({ id: layer.id, data: null, mask: mask });
		}
	}

	async add_pixel_layer(psd_layer, settings, parent_id, group_masks) {
		var image = this.images.get(psd_layer.id + 'layer');
		var left = psd_layer.left;
		var top = psd_layer.top;
		var fill = psd_layer.vectorFill;

		if (psd_layer.text && image) {
			var text = group_masks.length > 0 ? null : await this.get_text(psd_layer);
			if (text) {
				var filters = settings.filters;
				var text_layer = this.add_layer(Object.assign(settings, text, { filters: filters }), parent_id);
				this.add_frame_mask(text_layer, psd_layer, text_layer.x, text_layer.y);
				return;
			}
			this.warn('text with other fonts or settings (opened as images)');
		}
		if (psd_layer.is_smart_object) {
			this.warn('smart objects (opened as images)');
		}
		if (!image && fill && !psd_layer.has_vector_mask) {
			//fill layer: covers whole document
			if (fill.type == 'solid' || fill.type == 'noise') {
				var gradient = this.add_layer(Object.assign(settings,
					gradient_from_psd(fill, this.get_fill_bounds(psd_layer), this.warn)), parent_id);
				this.add_frame_mask(gradient, psd_layer, gradient.x, gradient.y);
				return;
			}
			var fill_style = fill.type == 'color' ? color_from_psd(fill.color) : this.get_pattern(fill);
			if (fill_style == null) {
				this.warn('pattern fill layers without pattern (skipped)');
				return;
			}
			image = create_canvas(this.psd.width, this.psd.height);
			left = 0;
			top = 0;
			var ctx = image.getContext('2d');
			ctx.fillStyle = fill_style;
			ctx.fillRect(0, 0, image.width, image.height);
		}
		if (psd_layer.has_vector_mask && !psd_layer.mask && (!fill || !image)) {
			this.warn('vector masks');
		}
		if (!image) {
			//empty layer, with default settings of it
			this.add_layer(Object.assign(settings, { type: null }), parent_id);
			return;
		}

		settings.type = 'image';
		settings.rotate = 0;
		this.add_layer(settings, parent_id);
		var { mask, enabled } = this.get_mask(psd_layer, group_masks, left, top, image.width, image.height);
		this.set_image(image, left, top, mask, enabled);
	}

	/**
	 * returns area that gradient fill is aligned to: document, or visible part of layer if mask hides everything around it
	 */
	get_fill_bounds({ vectorFill, mask, id }) {
		if (vectorFill.align !== false && mask && !mask.disabled && mask.defaultColor == 0 && this.images.has(id + 'mask')) {
			var { width, height } = this.images.get(id + 'mask');
			return { x: mask.left, y: mask.top, width: width, height: height };
		}
		return { x: 0, y: 0, width: this.psd.width, height: this.psd.height };
	}

	/**
	 * @param {object} fill vectorFill of PSD layer
	 * @returns {CanvasPattern|null} null if file does not have it
	 */
	get_pattern(fill) {
		var image = this.images.get((this.psd.patterns.indexOf(fill.id) + 1) + 'pattern');
		if (!image) {
			return null;
		}
		this.warn('pattern fill layers (opened as images)');
		var scale = fill.scale > 0 ? fill.scale : 1;
		var phase = fill.phase || { x: 0, y: 0 };
		var pattern = create_canvas(1, 1).getContext('2d').createPattern(image, 'repeat');
		pattern.setTransform(new DOMMatrix().translate(phase.x, phase.y).rotate(-(fill.angle || 0)).scale(scale));
		return pattern;
	}

	/**
	 * text data of some files is wrong, then pixels are used
	 */
	async get_text(psd_layer) {
		try {
			return await text_from_psd(psd_layer);
		}
		catch (error) {
			console.warn(error);
			return null;
		}
	}

	/**
	 * Adds mask with own position (group, text layer): it covers document and stored part of mask, outside of it
	 * layer is hidden.
	 *
	 * @param {object} layer
	 * @param {object} psd_layer
	 * @param {number} origin_x position that mask_x, mask_y are relative to
	 * @param {number} origin_y
	 */
	add_frame_mask(layer, psd_layer, origin_x, origin_y) {
		var settings = psd_layer.mask;
		var image = this.images.get(psd_layer.id + 'mask');
		if (!settings || (settings.defaultColor == 255 && !image)) {
			//no mask, or everything is visible
			return;
		}
		var left = Math.min(0, image ? settings.left : 0);
		var top = Math.min(0, image ? settings.top : 0);
		var right = Math.max(this.psd.width, image ? settings.left + image.width : 0);
		var bottom = Math.max(this.psd.height, image ? settings.top + image.height : 0);
		var mask = this.draw_mask(psd_layer, left, top, right - left, bottom - top);
		Object.assign(layer, {
			mask_x: left - (origin_x || 0),
			mask_y: top - (origin_y || 0),
			mask_enabled: !settings.disabled,
		});
		this.data.push({ id: layer.id, data: null, mask: mask });
	}

	/**
	 * Returns mask of layer together with masks of its groups.
	 *
	 * @param {object} psd_layer
	 * @param {object[]} group_masks
	 * @param {int} x area of document that mask covers: layer pixels, or document for adjustment layer
	 * @param {int} y
	 * @param {int} width
	 * @param {int} height
	 * @returns {{mask: HTMLCanvasElement|null, enabled: boolean}}
	 */
	get_mask(psd_layer, group_masks, x, y, width, height) {
		var enabled = !psd_layer.mask || !psd_layer.mask.disabled;
		var list = group_masks;
		//Photoshop adds mask to every new adjustment layer, usually it is empty: everything is visible
		var is_empty = psd_layer.mask && psd_layer.mask.defaultColor == 255 && !this.images.has(psd_layer.id + 'mask');
		if (psd_layer.mask && !is_empty && (enabled || list.length == 0)) {
			list = list.concat(psd_layer);
		}
		var result = null;
		for (var item of list) {
			var mask = this.draw_mask(item, x, y, width, height);
			if (result == null) {
				result = mask;
			}
			else {
				var ctx = result.getContext('2d');
				ctx.globalCompositeOperation = 'destination-in';
				ctx.drawImage(mask, 0, 0);
			}
		}
		return { mask: result, enabled: enabled || group_masks.length > 0 };
	}

	/**
	 * draws mask of one PSD layer: part of it is stored as image, outside of it is default color
	 */
	draw_mask(psd_layer, x, y, width, height) {
		var settings = psd_layer.mask;
		var image = this.images.get(psd_layer.id + 'mask');
		var canvas = create_canvas(width, height);
		var ctx = canvas.getContext('2d');
		if (settings.defaultColor > 0) {
			ctx.fillStyle = 'rgba(0, 0, 0, ' + (settings.defaultColor / 255) + ')';
			ctx.fillRect(0, 0, width, height);
		}
		if (image) {
			ctx.clearRect(settings.left - x, settings.top - y, image.width, image.height);
			ctx.drawImage(image, settings.left - x, settings.top - y);
		}
		var density = settings.fromVectorData ? settings.vectorMaskDensity : settings.userMaskDensity;
		if (density != null && density < 1) {
			//value = 1 - (1 - value) * density
			ctx.globalCompositeOperation = 'destination-over';
			ctx.fillStyle = 'rgba(0, 0, 0, ' + (1 - density) + ')';
			ctx.fillRect(0, 0, width, height);
		}
		if (settings.userMaskFeather > 0 || settings.vectorMaskFeather > 0) {
			this.warn('feather of masks');
		}
		return canvas;
	}
}

/**
 * @param {ArrayBuffer} buffer PSD or PSB file, can not be used after this
 * @returns {Promise<{document: object, warnings: string[], lost: string[]}>} warnings are names of features that can look
 *   different, lost is also what would be lost if document is saved to the same file
 */
export async function open_psd(buffer) {
	var { psd, images } = await read_psd_file(buffer);
	var converter = new Psd_converter_class(psd, images);
	var document = await converter.convert();
	var warnings = [...converter.warnings];
	return {
		document: document,
		warnings: warnings,
		lost: psd.is_rgb8 ? warnings : [...warnings, 'color mode or bit depth (saved as RGB, 8 bit)'],
	};
}
