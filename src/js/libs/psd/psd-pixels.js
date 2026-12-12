/*
 * PSD files: renders content of single layer into pixels. PSD layers have no size and rotation, only position, so
 * scaled, rotated and vector layers are saved as they look in document.
 */

import app from './../../app.js';
import config from './../../config.js';
import { create_canvas } from './../layer-image.js';

const MAX_PIXELS = 16384 * 16384;

/**
 * returns area of layer in document, with rotation
 *
 * @param {object} layer
 * @param {number} margin
 * @returns {{left: int, top: int, right: int, bottom: int}}
 */
export function get_layer_area(layer, margin = 0) {
	var angle = (layer.rotate || 0) * Math.PI / 180;
	var cos = Math.abs(Math.cos(angle));
	var sin = Math.abs(Math.sin(angle));
	var half_width = (layer.width * cos + layer.height * sin) / 2 + margin;
	var half_height = (layer.width * sin + layer.height * cos) / 2 + margin;
	var x = layer.x + layer.width / 2;
	var y = layer.y + layer.height / 2;
	//rounded first, cos and sin are not exact
	var round = (value) => Math.round(value * 1000) / 1000;
	return {
		left: Math.floor(round(x - half_width)),
		top: Math.floor(round(y - half_height)),
		right: Math.ceil(round(x + half_width)),
		bottom: Math.ceil(round(y + half_height)),
	};
}

/**
 * @param {object} area
 * @returns {object} area of document and given area
 */
export function add_document_area(area) {
	return {
		left: Math.min(0, area.left),
		top: Math.min(0, area.top),
		right: Math.max(config.WIDTH, area.right),
		bottom: Math.max(config.HEIGHT, area.bottom),
	};
}

/**
 * returns canvas of given area in document, with ctx in document coordinates
 *
 * @param {object} area
 * @returns {CanvasRenderingContext2D}
 */
export function create_area_context(area) {
	var ctx = create_canvas(area.right - area.left, area.bottom - area.top).getContext('2d', { willReadFrequently: true });
	ctx.translate(-area.left, -area.top);
	return ctx;
}

/**
 * Renders content of layer, without its opacity, composition and styles. Mask and filters are used only if given.
 *
 * @param {object} layer
 * @param {object} area of document
 * @param {object} [options]
 * @param {object[]} [options.filters]
 * @param {boolean} [options.use_mask]
 * @returns {{left: int, top: int, right: int, bottom: int, image: ImageData}|null} without transparent borders, null if
 *     there are no pixels
 */
export function render_layer(layer, area, options = {}) {
	if ((area.right - area.left) * (area.bottom - area.top) > MAX_PIXELS) {
		//part of layer is far outside
		area = { left: 0, top: 0, right: config.WIDTH, bottom: config.HEIGHT };
	}
	var ctx = create_area_context(area);
	var copy = Object.assign({}, layer, {
		visible: true,
		opacity: 100,
		composition: 'source-over',
		styles: null,
		filters: options.filters || [],
		mask: options.use_mask ? layer.mask : null,
		link_canvas: null,
	});
	ctx.save();
	app.Layers.render_object(ctx, copy);
	ctx.restore();
	return trim_canvas(ctx, area);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} area position of canvas in document
 * @returns {object|null} see render_layer()
 */
function trim_canvas(ctx, area) {
	var { width, height } = ctx.canvas;
	var image = ctx.getImageData(0, 0, width, height);
	var pixels = new Uint32Array(image.data.buffer);
	//transparent pixels are 0 in canvas
	var row_has_pixels = (y) => {
		for (var i = y * width, end = i + width; i < end; i++) {
			if (pixels[i] !== 0) {
				return true;
			}
		}
		return false;
	};
	var top = 0;
	while (top < height && !row_has_pixels(top)) {
		top++;
	}
	if (top == height) {
		return null;
	}
	var bottom = height;
	while (!row_has_pixels(bottom - 1)) {
		bottom--;
	}
	var left = width;
	var right = 0;
	for (var y = top; y < bottom; y++) {
		var row = y * width;
		for (var x = 0; x < left; x++) {
			if (pixels[row + x] !== 0) {
				left = x;
			}
		}
		for (var x = width - 1; x >= right; x--) {
			if (pixels[row + x] !== 0) {
				right = x + 1;
			}
		}
	}
	if (right - left != width || bottom - top != height) {
		image = ctx.getImageData(left, top, right - left, bottom - top);
	}
	return {
		left: area.left + left,
		top: area.top + top,
		right: area.left + right,
		bottom: area.top + bottom,
		image: image,
	};
}
