/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';

/**
 * Pixels of layer grow when brush stroke goes over edge of layer (up to document edges), used by stamp and pixel
 * brushes. While painting, layer is temporarily enlarged to whole document (stroke.expand), on stroke end it gets only
 * needed size.
 *
 * Stroke must have: layer, matrix (document -> layer pixels), width, height (layer pixels), scale_x, scale_y (layer
 * pixels in one document pixel), preview (canvas with result, shown as layer.link_canvas), changed (rect of changed
 * layer pixels or null), expand (false: can grow, null: can not).
 */

function create_canvas(width, height) {
	var canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return canvas;
}

/**
 * true if pixels of layer can grow: pixels (not mask) of not flipped image layer
 */
export function can_expand_layer(layer) {
	return layer.type == 'image' && !app.Layers.is_mask_edit(layer) && layer.width > 0 && layer.height > 0;
}

/**
 * Returns position and size of layer whose pixels grew by left, top, right, bottom (layer pixels) on each side.
 * Layer is rotated around its center, so center moves in direction of rotated layer.
 *
 * @param {object} layer {x, y, width, height, rotate}
 * @param {number} scale_x document size of one layer pixel
 * @param {number} scale_y
 */
function get_grown_geometry(layer, left, top, right, bottom, scale_x, scale_y) {
	var width = layer.width + (left + right) * scale_x;
	var height = layer.height + (top + bottom) * scale_y;
	//move of center in document size, before rotation
	var move_x = (right - left) / 2 * scale_x;
	var move_y = (bottom - top) / 2 * scale_y;
	var angle = (layer.rotate || 0) * Math.PI / 180;
	var center_x = layer.x + layer.width / 2 + move_x * Math.cos(angle) - move_y * Math.sin(angle);
	var center_y = layer.y + layer.height / 2 + move_x * Math.sin(angle) + move_y * Math.cos(angle);
	return { x: center_x - width / 2, y: center_y - height / 2, width: width, height: height };
}

/**
 * true if any area {x, y, rx, ry} (layer pixels) goes over edge of layer pixels
 */
export function is_over_edge(stroke, areas) {
	return areas.some((area) => area.x - area.rx < 0 || area.y - area.ry < 0
		|| area.x + area.rx > stroke.width || area.y + area.ry > stroke.height);
}

/**
 * Enlarges layer temporarily to cover whole document, so stroke over its edge is visible. Real change is done on
 * stroke end, see get_expand_actions().
 *
 * @param {object} stroke
 * @param {function} grow_canvases (grow, dx, dy) - replaces own canvases of stroke in layer pixels, including
 *     stroke.preview, with grow(canvas, context_options) - copy on enlarged canvas. Stroke matrix, width, height and
 *     layer (layer.link has original pixels) are already enlarged. Layer pixels moved by dx, dy.
 * @returns {boolean} false if layer already covers document
 */
export function expand_stroke(stroke, grow_canvases) {
	var layer = stroke.layer;
	//box around document in layer pixels (document is turned if layer is rotated)
	var corners = [[0, 0], [config.WIDTH, 0], [0, config.HEIGHT], [config.WIDTH, config.HEIGHT]]
		.map(([x, y]) => stroke.matrix.transformPoint(new DOMPoint(x, y)));
	var xs = corners.map((point) => point.x);
	var ys = corners.map((point) => point.y);
	var left = Math.max(0, Math.ceil(-Math.min(...xs)));
	var top = Math.max(0, Math.ceil(-Math.min(...ys)));
	var right = Math.max(0, Math.ceil(Math.max(...xs) - stroke.width));
	var bottom = Math.max(0, Math.ceil(Math.max(...ys) - stroke.height));
	if (left + top + right + bottom == 0) {
		//layer already covers document
		stroke.expand = null;
		return false;
	}

	var width = stroke.width + left + right;
	var height = stroke.height + top + bottom;
	var scale_x = 1 / stroke.scale_x; //layer pixels -> document
	var scale_y = 1 / stroke.scale_y;
	var original = {
		x: layer.x,
		y: layer.y,
		width: layer.width,
		height: layer.height,
		rotate: layer.rotate,
		width_original: layer.width_original,
		height_original: layer.height_original,
		link: layer.link,
		mask: layer.mask,
	};
	var grow = (source, options) => {
		var canvas = create_canvas(width, height);
		canvas.getContext('2d', options).drawImage(source, left, top);
		return canvas;
	};
	var mask = app.Layers.get_mask_transform_action(layer, width, height, () => {}) != null
		? grow_mask(layer.mask, width, height, left, top, stroke.width, stroke.height) : null;

	stroke.matrix = new DOMMatrix().translateSelf(left, top).multiplySelf(stroke.matrix);
	if (stroke.changed != null) {
		stroke.changed = Object.assign({}, stroke.changed, { x: stroke.changed.x + left, y: stroke.changed.y + top });
	}
	stroke.expand = {
		original: original,
		//original pixels in enlarged pixels
		box: { x: left, y: top, width: stroke.width, height: stroke.height },
		scale_x: scale_x,
		scale_y: scale_y,
	};
	stroke.width = width;
	stroke.height = height;

	//temporary state of layer, restored in restore_layer()
	Object.assign(layer, get_grown_geometry(original, left, top, right, bottom, scale_x, scale_y), {
		width_original: width,
		height_original: height,
		link: grow(original.link),
	});
	if (mask != null) {
		layer.mask = mask;
	}
	grow_canvases(grow, left, top);
	layer.link_canvas = stroke.preview;
	app.Layers.invalidate_render_cache();
	return true;
}

/**
 * returns copy of layer mask on bigger canvas, new area is visible (white)
 */
function grow_mask(mask, width, height, x, y, mask_width, mask_height) {
	var canvas = create_canvas(width, height);
	var ctx = canvas.getContext('2d');
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, width, height);
	ctx.clearRect(x, y, mask_width, mask_height);
	ctx.drawImage(mask, x, y, mask_width, mask_height);
	return canvas;
}

/**
 * undoes temporary changes of expand_stroke()
 */
export function restore_layer(stroke) {
	var layer = stroke.layer;
	var original = stroke.expand.original;
	Object.assign(layer, original);
	if (original.mask === undefined) {
		delete layer.mask;
	}
	app.Layers.invalidate_render_cache();
}

/**
 * Returns actions of enlarged stroke, after restore_layer(): layer pixels grow to contain original pixels and changed
 * area, then changed pixels are saved, so selection is applied as usual.
 */
export function get_expand_actions(stroke) {
	var layer = stroke.layer;
	var expand = stroke.expand;
	var box = expand.box;
	var changed = stroke.changed;
	//new pixels in enlarged pixels
	var x = Math.min(box.x, changed.x);
	var y = Math.min(box.y, changed.y);
	var width = Math.max(box.x + box.width, changed.x + changed.width) - x;
	var height = Math.max(box.y + box.height, changed.y + changed.height) - y;
	var rect = { x: changed.x - x, y: changed.y - y, width: changed.width, height: changed.height };

	var canvas = create_canvas(width, height);
	canvas.getContext('2d').drawImage(stroke.preview, -x, -y);
	if (width == box.width && height == box.height) {
		//stroke stayed inside of layer
		return [new app.Actions.Update_layer_image_action(canvas, layer.id, rect, { target: 'link' })];
	}

	//original pixels in new pixels
	var dx = box.x - x;
	var dy = box.y - y;
	var grown = create_canvas(width, height);
	grown.getContext('2d').drawImage(layer.link, dx, dy);
	var mask_action = app.Layers.get_mask_transform_action(layer, width, height, (ctx, mask) => {
		ctx.drawImage(grow_mask(mask, width, height, dx, dy, box.width, box.height), 0, 0);
	});
	var original = expand.original;
	return [
		new app.Actions.Update_layer_image_action(grown, layer.id, null, { selection: false, target: 'link' }),
		...(mask_action ? [mask_action] : []),
		//content does not move, so selection stays
		new app.Actions.Update_layer_action(layer.id, Object.assign(get_grown_geometry(original, dx, dy,
			width - box.width - dx, height - box.height - dy, expand.scale_x, expand.scale_y), {
			width_original: width,
			height_original: height,
		})),
		new app.Actions.Update_layer_image_action(canvas, layer.id, rect, { target: 'link' }),
	];
}
