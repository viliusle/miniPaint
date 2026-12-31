/*
 * Saves document as PSD file: groups, masks, adjustment layers, layer styles, shadows, gradients and text stay editable. Other
 * vector layers, rotated and scaled images, and layers with filters are saved as pixels, as they look in document.
 */

import app from './../../app.js';
import config from './../../config.js';
import { create_canvas, get_source_size } from './../layer-image.js';
import { mask_to_gray } from './../layer-mask.js';
import { get_valid_styles } from './../layer-styles.js';
import { Psd_writer_class } from './psd-file.js';
import { text_to_psd } from './psd-text.js';
import { get_layer_area, add_document_area, create_area_context, render_layer } from './psd-pixels.js';
import { composition_to_psd, adjustment_to_psd, effects_to_psd, gradient_to_psd } from './psd-values.js';

//vector layers of painting tools, nobody expects them to be vectors in PSD
const PAINTED_TYPES = ['image', 'text', 'brush', 'pencil'];
const MAX_SIZE = 30000;
const THUMBNAIL_SIZE = 160;

class Psd_builder_class {

	constructor(writer) {
		this.writer = writer;
		this.image_count = 0;
		this.warnings = new Set();
		this.warn = (text) => this.warnings.add(text);
	}

	/**
	 * @param {object|null} group null for layers that are not in group
	 * @returns {object[]} layers of PSD, bottom first
	 */
	get_layers(group) {
		return app.Layers.get_children(group)
			.filter(is_saved)
			.reverse()
			.map((layer) => this.get_layer(layer));
	}

	get_layer(layer) {
		var shadows = layer.filters.filter((filter) => filter.name == 'shadow');
		var filters = layer.filters.filter((filter) => filter.name != 'shadow');
		var result = {
			id: layer.id,
			name: String(layer.name),
			hidden: layer.visible == false,
			opacity: layer.opacity / 100,
			blendMode: composition_to_psd(layer.composition, this.warn),
			clipping: layer.clipped === true,
		};

		if (layer.locked === true) {
			result.protected = { all: true };
		}

		if (app.Layers.is_adjustment(layer)) {
			result.adjustment = adjustment_to_psd(layer.data, this.warn);
			if (layer.mask != null) {
				result.image_id = ++this.image_count;
				//outside of mask nothing is changed
				result.mask = this.get_mask(layer, result.image_id, 0);
			}
			return result;
		}

		result.effects = effects_to_psd(app.Layers.can_have_styles(layer) ? get_valid_styles(layer.styles) : null, shadows);
		if (filters.length > 0) {
			this.warn('layer filters (saved as pixels)');
		}
		if (app.Layers.is_group(layer)) {
			if (result.blendMode == 'pass through' && !app.Layers.is_pass_through(layer)) {
				//clipped group, or group with styles or shadow is rendered as one object
				result.blendMode = 'normal';
			}
			if (filters.length == 0) {
				result.opened = !layer.params.collapsed;
				result.children = this.get_layers(layer);
				if (layer.mask != null) {
					result.image_id = ++this.image_count;
					//outside of mask group is hidden
					result.mask = this.get_mask(app.Layers.get_pixel_layer(layer), result.image_id, 0);
				}
				return result;
			}
		}
		var fill = layer.type == 'gradient' && filters.length == 0 ? this.get_fill(layer) : null;
		if (fill != null) {
			result.vectorFill = fill;
			if (layer.mask != null) {
				result.image_id = ++this.image_count;
				result.mask = this.get_mask(app.Layers.get_pixel_layer(layer), result.image_id, 0);
			}
			return result;
		}
		if (!app.Layers.is_group(layer) && layer.is_vector && !PAINTED_TYPES.includes(layer.type)) {
			this.warn('vector shapes (saved as pixels)');
		}
		this.add_pixels(layer, result, filters);
		return result;
	}

	/**
	 * @returns {object|null} fill of gradient layer, null if it must be saved as pixels
	 */
	get_fill(layer) {
		return gradient_to_psd(layer, { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT });
	}

	/**
	 * adds pixels, mask and text to layer of PSD
	 */
	add_pixels(layer, result, filters) {
		if (layer.type == null) {
			//empty layer
			return;
		}
		result.image_id = ++this.image_count;

		//filters change layer after its mask
		var use_mask = filters.length > 0;
		var is_image = layer.type == 'image';
		var margin = use_mask ? get_filters_margin(filters) : 0;
		var area = is_image || layer.width > 0 ? get_layer_area(layer, margin) : get_document_area(margin);
		if (!is_image) {
			//size of vector layer can be smaller than its content
			area = add_document_area(area);
		}
		var rendered = render_layer(layer, area, { filters: filters, use_mask: use_mask });
		if (rendered != null) {
			Object.assign(result, {
				left: rendered.left,
				top: rendered.top,
				right: rendered.right,
				bottom: rendered.bottom,
			});
			this.writer.add_image(result.image_id, 'layer', rendered.image);
		}
		if (layer.mask != null && !use_mask) {
			//mask of other layers has own position, outside of it layer is hidden
			result.mask = is_image ? this.get_mask(layer, result.image_id, null)
				: this.get_mask(app.Layers.get_pixel_layer(layer), result.image_id, 0);
		}
		if (layer.type == 'text' && filters.length == 0) {
			var text = text_to_psd(layer);
			if (text != null) {
				result.text = text;
			}
		}
	}

	/**
	 * @param {object} layer
	 * @param {int} image_id
	 * @param {int|null} default_color value of mask outside of layer, null to detect
	 * @returns {object}
	 */
	get_mask(layer, image_id, default_color) {
		var area = get_layer_area(layer);
		var ctx = create_area_context(area);
		var gray = mask_to_gray(layer.mask);
		var size = get_source_size(gray);
		if (layer.rotate || layer.width != size.width || layer.height != size.height
			|| !Number.isInteger(layer.x) || !Number.isInteger(layer.y)) {
			//Mask must cover also half transparent edge pixels of layer, so it is drawn with more pixels around
			draw_extended(ctx, layer, gray, size);
		}
		else {
			ctx.drawImage(gray, layer.x, layer.y);
		}
		var image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
		if (default_color == null) {
			//in other editor user can paint outside of layer, this should be visible if mask only hides some parts
			var { data, width, height } = image;
			var corners = [0, width - 1, (height - 1) * width, height * width - 1].map((index) => data[index * 4]);
			default_color = corners.filter((value) => value > 127).length > 2 ? 255 : 0;
		}
		this.writer.add_image(image_id, 'mask', image);
		return {
			left: area.left,
			top: area.top,
			right: area.right,
			bottom: area.bottom,
			defaultColor: default_color,
			disabled: layer.mask_enabled === false,
		};
	}

	/**
	 * image of whole document: for programs that do not read layers
	 *
	 * @returns {HTMLCanvasElement}
	 */
	add_document_image() {
		var canvas = create_canvas(config.WIDTH, config.HEIGHT);
		var ctx = canvas.getContext('2d');
		ctx.save();
		app.Layers.render_objects(ctx, null, app.Layers.get_sorted_layers().filter(is_saved), () => ctx.save());
		ctx.restore();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		if (config.TRANSPARENCY == false) {
			ctx.globalCompositeOperation = 'destination-over';
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
		}
		this.writer.add_image(0, 'document', ctx.getImageData(0, 0, canvas.width, canvas.height));
		return canvas;
	}
}

/**
 * quick mask is not part of image
 */
function is_saved(layer) {
	return !(layer.params && layer.params.quick_mask) && layer._mask_target_id == null;
}

function get_document_area(margin) {
	return { left: -margin, top: -margin, right: config.WIDTH + margin, bottom: config.HEIGHT + margin };
}

/**
 * how far from layer its filters can be visible, transparent part is removed later
 */
function get_filters_margin(filters) {
	var margin = 0;
	for (var filter of filters) {
		for (var value of Object.values(filter.params || {})) {
			margin = Math.max(margin, Math.abs(parseFloat(value)) || 0);
		}
	}
	return Math.min(300, Math.ceil(margin * 3));
}

/**
 * draws image of layer size in position of layer, with repeated edge pixels around it
 */
function draw_extended(ctx, layer, image, size) {
	var scale_x = layer.width / size.width;
	var scale_y = layer.height / size.height;
	//at least 2 pixels of document
	var border_x = Math.ceil(2 / scale_x);
	var border_y = Math.ceil(2 / scale_y);
	var extended = create_canvas(size.width + border_x * 2, size.height + border_y * 2);
	var extended_ctx = extended.getContext('2d');
	extended_ctx.imageSmoothingEnabled = false;
	var columns = [[0, 1, 0, border_x], [0, size.width, border_x, size.width],
		[size.width - 1, 1, border_x + size.width, border_x]];
	var rows = [[0, 1, 0, border_y], [0, size.height, border_y, size.height],
		[size.height - 1, 1, border_y + size.height, border_y]];
	for (var [x, width, to_x, to_width] of columns) {
		for (var [y, height, to_y, to_height] of rows) {
			extended_ctx.drawImage(image, x, y, width, height, to_x, to_y, to_width, to_height);
		}
	}
	ctx.save();
	ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
	ctx.rotate((layer.rotate || 0) * Math.PI / 180);
	ctx.drawImage(extended, -layer.width / 2 - border_x * scale_x, -layer.height / 2 - border_y * scale_y,
		extended.width * scale_x, extended.height * scale_y);
	ctx.restore();
}

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<object>} small JPEG, shown in file managers
 */
async function get_thumbnail(canvas) {
	var scale = Math.min(1, THUMBNAIL_SIZE / Math.max(canvas.width, canvas.height));
	var thumbnail = create_canvas(Math.floor(canvas.width * scale), Math.floor(canvas.height * scale));
	var ctx = thumbnail.getContext('2d');
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, thumbnail.width, thumbnail.height);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
	var blob = await new Promise((resolve) => thumbnail.toBlob(resolve, 'image/jpeg', 0.8));
	return { width: thumbnail.width, height: thumbnail.height, data: new Uint8Array(await blob.arrayBuffer()) };
}

/**
 * @param {number} resolution pixels per inch
 * @returns {Promise<{blob: Blob, warnings: string[]}>} warnings are names of features that are not saved as they are
 */
export async function save_psd(resolution) {
	if (config.WIDTH > MAX_SIZE || config.HEIGHT > MAX_SIZE) {
		throw new Error('Image is too big.');
	}
	var writer = new Psd_writer_class();
	try {
		var builder = new Psd_builder_class(writer);
		var children = builder.get_layers(null);
		var canvas = builder.add_document_image();
		var resolution_value = parseFloat(resolution) || 72;
		var blob = await writer.write({
			width: config.WIDTH,
			height: config.HEIGHT,
			children: children,
			imageResources: {
				resolutionInfo: {
					horizontalResolution: resolution_value,
					horizontalResolutionUnit: 'PPI',
					widthUnit: 'Inches',
					verticalResolution: resolution_value,
					verticalResolutionUnit: 'PPI',
					heightUnit: 'Inches',
				},
				gridAndGuidesInformation: {
					guides: (config.guides || []).map((guide) => (guide.x == null
						? { location: guide.y, direction: 'horizontal' }
						: { location: guide.x, direction: 'vertical' })),
				},
				thumbnailRaw: await get_thumbnail(canvas),
			},
		});
		return { blob: blob, warnings: [...builder.warnings] };
	}
	catch (error) {
		writer.cancel();
		throw error;
	}
}
