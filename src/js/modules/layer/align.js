import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

//edges and centers: [axis, position in rectangle 0 - start, 0.5 - center, 1 - end]
const EDGES = {
	left: ['x', 0],
	center: ['x', 0.5],
	right: ['x', 1],
	top: ['y', 0],
	middle: ['y', 0.5],
	bottom: ['y', 1],
};

/**
 * Layer > Align and Distribute, also buttons of move tool, like in Photoshop. Selected layers (whole groups) are moved
 * by their visible content: transparent pixels around image are not counted.
 *
 * Align to: pixel selection, if there is one, otherwise rectangle around selected layers, or canvas if one layer is
 * selected.
 */
class Layer_align_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
		this.pixel_bounds = new WeakMap(); //image -> rectangle of not transparent pixels
	}

	left() {
		return this.align('left');
	}

	center() {
		return this.align('center');
	}

	right() {
		return this.align('right');
	}

	top() {
		return this.align('top');
	}

	middle() {
		return this.align('middle');
	}

	bottom() {
		return this.align('bottom');
	}

	distribute_left() {
		return this.distribute('left');
	}

	distribute_center() {
		return this.distribute('center');
	}

	distribute_right() {
		return this.distribute('right');
	}

	distribute_top() {
		return this.distribute('top');
	}

	distribute_middle() {
		return this.distribute('middle');
	}

	distribute_bottom() {
		return this.distribute('bottom');
	}

	/**
	 * same space between layers
	 */
	distribute_horizontal() {
		return this.distribute_spacing('x');
	}

	distribute_vertical() {
		return this.distribute_spacing('y');
	}

	/**
	 * @param {string} edge key of EDGES
	 */
	async align(edge) {
		await app.GUI.finish_tool_changes();
		var items = this.get_items();
		if (items.length == 0) {
			alertify.error('Nothing to align. Select a layer with content.');
			return;
		}
		var target = app.Selection.has_selection() ? app.Selection.get_bounds()
			: items.length > 1 ? this.get_union(items.map((item) => item.rect))
			: { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT };
		var [axis, part] = EDGES[edge];
		var size = axis == 'x' ? 'width' : 'height';
		var position = target[axis] + target[size] * part;
		return this.move_items('align_layers', 'Align Layers', items.map((item) =>
			[item, position - (item.rect[axis] + item.rect[size] * part), axis]));
	}

	/**
	 * first and last layers stay, edges or centers of others get same distance between them
	 *
	 * @param {string} edge key of EDGES
	 */
	async distribute(edge) {
		await app.GUI.finish_tool_changes();
		var items = this.get_items();
		if (items.length < 3) {
			//nothing to distribute, Photoshop disables it
			return;
		}
		var [axis, part] = EDGES[edge];
		var size = axis == 'x' ? 'width' : 'height';
		var get_value = (item) => item.rect[axis] + item.rect[size] * part;
		items.sort((a, b) => get_value(a) - get_value(b));
		var first = get_value(items[0]);
		var step = (get_value(items[items.length - 1]) - first) / (items.length - 1);
		return this.move_items('distribute_layers', 'Distribute Layers', items.map((item, index) =>
			[item, first + step * index - get_value(item), axis]));
	}

	/**
	 * @param {string} axis x or y
	 */
	async distribute_spacing(axis) {
		await app.GUI.finish_tool_changes();
		var items = this.get_items();
		if (items.length < 3) {
			//nothing to distribute, Photoshop disables it
			return;
		}
		var size = axis == 'x' ? 'width' : 'height';
		var center = (item) => item.rect[axis] + item.rect[size] / 2;
		items.sort((a, b) => center(a) - center(b));
		var start = Math.min(...items.map((item) => item.rect[axis]));
		var end = Math.max(...items.map((item) => item.rect[axis] + item.rect[size]));
		var gap = (end - start - items.reduce((sum, item) => sum + item.rect[size], 0)) / (items.length - 1);
		var position = start;
		var moves = [];
		for (var item of items) {
			moves.push([item, position - item.rect[axis], axis]);
			position += item.rect[size] + gap;
		}
		return this.move_items('distribute_layers', 'Distribute Layers', moves);
	}

	/**
	 * @param {string} name
	 * @param {string} title
	 * @param {Array} moves [item, distance, axis]
	 */
	move_items(name, title, moves) {
		var actions = [];
		for (var [item, distance, axis] of moves) {
			distance = Math.round(distance);
			if (distance == 0) {
				continue;
			}
			for (var layer of item.layers) {
				if (this.Base_layers.is_group(layer)) {
					//mask of group has own position
					if (layer.mask != null) {
						var key = axis == 'x' ? 'mask_x' : 'mask_y';
						actions.push(new app.Actions.Update_layer_action(layer.id, { [key]: (layer[key] || 0) + distance }));
					}
				}
				else if (layer.x != null && layer.y != null) {
					actions.push(new app.Actions.Update_layer_action(layer.id, { [axis]: layer[axis] + distance }));
				}
			}
		}
		if (actions.length == 0) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action(name, title, actions)
		);
	}

	/**
	 * returns selected layers that have content: {layers: moved layers (group with its layers), rect: content in
	 * document}, top first
	 */
	get_items() {
		var items = [];
		for (var layer of this.Base_layers.get_selected_top_layers()) {
			var layers = [layer, ...this.Base_layers.get_group_layers(layer)];
			var rects = layers.map((item) => this.get_content_rect(item)).filter((rect) => rect != null);
			if (rects.length > 0) {
				items.push({ layers: layers, rect: this.get_union(rects) });
			}
		}
		return items;
	}

	get_union(rects) {
		var left = Math.min(...rects.map((rect) => rect.x));
		var top = Math.min(...rects.map((rect) => rect.y));
		return {
			x: left,
			y: top,
			width: Math.max(...rects.map((rect) => rect.x + rect.width)) - left,
			height: Math.max(...rects.map((rect) => rect.y + rect.height)) - top,
		};
	}

	/**
	 * returns rectangle around visible content of layer in document (without styles), null if there is nothing
	 *
	 * @param {object} layer
	 * @returns {{x: number, y: number, width: number, height: number}|null}
	 */
	get_content_rect(layer) {
		if (this.Base_layers.is_group(layer) || layer.type == null || layer.x == null || layer.y == null
			|| !(layer.width > 0 && layer.height > 0)) {
			return null;
		}
		if (layer.type == 'image') {
			if (layer.link == null || layer.link.complete === false) {
				return null;
			}
			var bounds = this.get_pixel_bounds(layer.link);
			if (bounds == null) {
				return null;
			}
			var matrix = app.Selection.get_layer_matrix(layer);
			var points = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => matrix.transformPoint(
				new DOMPoint(bounds.x + u * bounds.width, bounds.y + v * bounds.height)));
			var xs = points.map((point) => point.x);
			var ys = points.map((point) => point.y);
			return {
				x: Math.min(...xs),
				y: Math.min(...ys),
				width: Math.max(...xs) - Math.min(...xs),
				height: Math.max(...ys) - Math.min(...ys),
			};
		}
		//vector layers are drawn: same as free transform uses
		var transform = app.GUI.GUI_tools.tools_modules.transform.object;
		var item = transform.create_item(layer);
		return item != null ? transform.get_item_rect(item) : null;
	}

	/**
	 * @param {HTMLCanvasElement|HTMLImageElement} image
	 * @returns {{x: int, y: int, width: int, height: int}|null} pixels of image that are not transparent
	 */
	get_pixel_bounds(image) {
		if (this.pixel_bounds.has(image)) {
			return this.pixel_bounds.get(image);
		}
		var width = image.naturalWidth || image.width;
		var height = image.naturalHeight || image.height;
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(image, 0, 0);
		var data = ctx.getImageData(0, 0, width, height).data;
		var left = width, top = height, right = -1, bottom = -1;
		for (var y = 0; y < height; y++) {
			var row = y * width * 4;
			for (var x = 0; x < width; x++) {
				if (data[row + x * 4 + 3] > 0) {
					if (x < left) left = x;
					if (x > right) right = x;
					if (y < top) top = y;
					bottom = y;
				}
			}
		}
		var bounds = right == -1 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
		this.pixel_bounds.set(image, bounds);
		return bounds;
	}
}

export default Layer_align_class;
