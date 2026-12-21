/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';

/**
 * Pixels of layer grow when brush stroke goes over edge of layer (up to document edges), used by stamp and pixel
 * brushes. While painting, pixels of stroke are enlarged to whole document (stroke.expand), but layer shows only
 * original pixels and changed area, which it keeps on stroke end.
 *
 * Stroke must have: layer, matrix (document -> layer pixels), width, height (layer pixels), scale_x, scale_y (layer
 * pixels in one document pixel), preview (canvas with result), changed (rect of changed layer pixels or null),
 * expand (false: can grow, null: can not). After each change of preview while enlarged, tool calls show_expanded().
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
 * Enlarges pixels of stroke to cover whole document, so stroke over edge of layer can be painted. Layer itself grows
 * only as much as stroke has changed pixels, see show_expanded(), so its frame and thumbnail grow with stroke. Real
 * change is done on stroke end, see get_expand_actions().
 *
 * @param {object} stroke
 * @param {function} grow_canvases (grow, dx, dy) - replaces own canvases of stroke in layer pixels, including
 *     stroke.preview, with grow(canvas, context_options) - copy on enlarged canvas. Stroke matrix, width and height
 *     are already enlarged. Layer pixels moved by dx, dy.
 * @param {boolean} track_content true: layer grows only to pixels that are not transparent, tool calls
 *     add_content() with them. False: layer grows to whole changed area.
 * @returns {boolean} false if layer already covers document
 */
export function expand_stroke(stroke, grow_canvases, track_content = false) {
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
	var box = { x: left, y: top, width: stroke.width, height: stroke.height };
	stroke.matrix = new DOMMatrix().translateSelf(left, top).multiplySelf(stroke.matrix);
	if (stroke.changed != null) {
		stroke.changed = Object.assign({}, stroke.changed, { x: stroke.changed.x + left, y: stroke.changed.y + top });
	}
	stroke.expand = {
		original: {
			x: layer.x,
			y: layer.y,
			width: layer.width,
			height: layer.height,
			rotate: layer.rotate,
			width_original: layer.width_original,
			height_original: layer.height_original,
			link: layer.link,
			mask: layer.mask,
		},
		//original pixels in enlarged pixels
		box: box,
		scale_x: 1 / stroke.scale_x, //layer pixels -> document
		scale_y: 1 / stroke.scale_y,
		has_mask: app.Layers.get_mask_transform_action(layer, width, height, () => {}) != null,
		//not transparent changed pixels outside of box, null if none, undefined if not tracked
		content: track_content ? null : undefined,
		//part of enlarged pixels that layer shows now, and its canvas (layer.link_canvas)
		extent: null,
		display: null,
	};
	stroke.width = width;
	stroke.height = height;
	grow_canvases((source, options) => {
		var canvas = create_canvas(width, height);
		canvas.getContext('2d', options).drawImage(source, left, top);
		return canvas;
	}, left, top);
	show_expanded(stroke, box);
	return true;
}

/**
 * Shows changed pixels of enlarged stroke: rect (enlarged pixels) of stroke.preview was changed. Layer grows to
 * original pixels and changed area (or its visible pixels, see add_content()).
 *
 * @param {object} stroke
 * @param {object} rect
 */
export function show_expanded(stroke, rect) {
	var expand = stroke.expand;
	var box = expand.box;
	var extent = get_extent(stroke);
	var x = extent.x;
	var y = extent.y;
	var old = expand.extent;
	if (old != null && old.x == extent.x && old.y == extent.y && old.width == extent.width
		&& old.height == extent.height) {
		//same size: only changed pixels are copied
		var ctx = expand.display.getContext('2d');
		ctx.clearRect(rect.x - x, rect.y - y, rect.width, rect.height);
		ctx.drawImage(stroke.preview, rect.x, rect.y, rect.width, rect.height,
			rect.x - x, rect.y - y, rect.width, rect.height);
		config.need_render = true;
		return;
	}

	//temporary state of layer, restored in restore_layer()
	var layer = stroke.layer;
	var original = expand.original;
	var dx = box.x - x; //original pixels in layer pixels
	var dy = box.y - y;
	var link = create_canvas(extent.width, extent.height);
	link.getContext('2d').drawImage(original.link, dx, dy);
	var display = create_canvas(extent.width, extent.height);
	display.getContext('2d').drawImage(stroke.preview, -x, -y);
	Object.assign(layer, get_grown_geometry(original, dx, dy, extent.width - box.width - dx,
		extent.height - box.height - dy, expand.scale_x, expand.scale_y), {
		width_original: extent.width,
		height_original: extent.height,
		link: link,
	});
	if (expand.has_mask) {
		layer.mask = grow_mask(original.mask, extent.width, extent.height, dx, dy, box.width, box.height);
	}
	layer.link_canvas = display;
	expand.extent = extent;
	expand.display = display;
	if (old == null) {
		app.Layers.invalidate_render_cache();
	}
	config.need_render = true;
}

/**
 * returns union of two rects, a can be null
 */
function union(a, b) {
	if (a == null) {
		return b;
	}
	var x = Math.min(a.x, b.x);
	var y = Math.min(a.y, b.y);
	return {
		x: x,
		y: y,
		width: Math.max(a.x + a.width, b.x + b.width) - x,
		height: Math.max(a.y + a.height, b.y + b.height) - y,
	};
}

/**
 * returns part of enlarged pixels that layer keeps: original pixels and changed area (or its visible pixels)
 */
function get_extent(stroke) {
	var expand = stroke.expand;
	var grown = expand.content !== undefined ? expand.content : stroke.changed;
	return grown != null ? union(expand.box, grown) : expand.box;
}

/**
 * Adds pixels that are not transparent outside of original pixels to content of enlarged stroke, see expand_stroke().
 *
 * @param {object} stroke
 * @param {Uint8ClampedArray} pixels RGBA of rect (enlarged pixels)
 * @param {object} rect
 * @param {object} area part of rect that was changed
 */
export function add_content(stroke, pixels, rect, area) {
	var box = stroke.expand.box;
	var box_right = box.x + box.width;
	var box_bottom = box.y + box.height;
	var right = Math.min(area.x + area.width, rect.x + rect.width);
	var bottom = Math.min(area.y + area.height, rect.y + rect.height);
	area = { x: Math.max(area.x, rect.x), y: Math.max(area.y, rect.y) };
	var left_found = Infinity, top_found = Infinity, right_found = -Infinity, bottom_found = -Infinity;
	for (var y = area.y; y < bottom; y++) {
		var is_box_row = y >= box.y && y < box_bottom;
		for (var x = area.x; x < right; x++) {
			if (is_box_row && x >= box.x && x < box_right) {
				//pixels of layer are kept anyway
				x = box_right - 1;
				continue;
			}
			if (pixels[((y - rect.y) * rect.width + x - rect.x) * 4 + 3] > 0) {
				left_found = Math.min(left_found, x);
				right_found = Math.max(right_found, x + 1);
				top_found = Math.min(top_found, y);
				bottom_found = Math.max(bottom_found, y + 1);
			}
		}
	}
	if (right_found > left_found) {
		stroke.expand.content = union(stroke.expand.content, {
			x: left_found, y: top_found, width: right_found - left_found, height: bottom_found - top_found,
		});
	}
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
	if (layer.link_canvas === stroke.expand.display) {
		delete layer.link_canvas;
	}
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
	//new pixels in enlarged pixels
	var extent = get_extent(stroke);
	var x = extent.x;
	var y = extent.y;
	var width = extent.width;
	var height = extent.height;
	//changed pixels in new pixels
	var left = Math.max(0, stroke.changed.x - x);
	var top = Math.max(0, stroke.changed.y - y);
	var rect = {
		x: left,
		y: top,
		width: Math.max(0, Math.min(width, stroke.changed.x + stroke.changed.width - x) - left),
		height: Math.max(0, Math.min(height, stroke.changed.y + stroke.changed.height - y) - top),
	};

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
