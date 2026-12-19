import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Image_trim_class from './../image/trim.js';

/**
 * Tools > Sprites: places layers next to each other, by their visible content, and fits canvas to them.
 * Sprites are selected layers, or all layers (bottom one first). Whole group is one sprite, like a frame of animation;
 * if there is only one group, its layers are sprites.
 */
class Tools_sprites_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.Image_trim = new Image_trim_class();
	}

	sprites() {
		var settings = {
			title: 'Sprites',
			params: [
				{name: "gap", title: "Gap:", value: 0, comment: 'pixels'},
				{name: "columns", title: "Columns:", value: 0, comment: '0 - fit canvas width'},
				{name: "same_size", title: "Same size cells:", value: false},
			],
			on_finish: (params) => this.generate_sprites(params.gap, params.columns, params.same_size),
		};
		this.POP.show(settings);
	}

	/**
	 * @param {int} gap space between sprites
	 * @param {int} columns sprites in row, 0 - as many as fit canvas width
	 * @param {boolean} same_size every sprite gets cell of biggest sprite, sprite is in its center
	 */
	async generate_sprites(gap = 0, columns = 0, same_size = false) {
		gap = Math.max(0, parseInt(gap) || 0);
		columns = Math.max(0, parseInt(columns) || 0);

		var items = this.get_items();
		if (items.length < 2) {
			alertify.error('Sprites need at least 2 visible layers with content.');
			return false;
		}
		var moved = items.flatMap((item) => item.layers);
		if (this.Base_layers.warn_if_locked(moved)) {
			return false;
		}

		var cell_width = Math.max(...items.map((item) => item.rect.width));
		var cell_height = Math.max(...items.map((item) => item.rect.height));
		if (columns == 0) {
			if (same_size) {
				columns = Math.floor((config.WIDTH + gap) / (cell_width + gap));
			}
			else {
				//rows are filled up to canvas width
				columns = Infinity;
			}
		}
		columns = Math.max(1, columns);

		//layout
		var x = 0;
		var y = 0;
		var row_height = 0;
		var row_count = 0;
		var width = 0;
		for (var item of items) {
			var w = same_size ? cell_width : item.rect.width;
			var h = same_size ? cell_height : item.rect.height;
			var full = row_count >= columns || (columns == Infinity && row_count > 0 && x + w > config.WIDTH);
			if (full) {
				x = 0;
				y += row_height + gap;
				row_height = 0;
				row_count = 0;
			}
			item.target_x = x + (same_size ? Math.floor((w - item.rect.width) / 2) : 0);
			item.target_y = y + (same_size ? Math.floor((h - item.rect.height) / 2) : 0);
			width = Math.max(width, x + w);
			x += w + gap;
			row_height = Math.max(row_height, h);
			row_count++;
		}
		var height = y + row_height;

		var actions = [];
		for (var item of items) {
			var dx = item.target_x - item.rect.x;
			var dy = item.target_y - item.rect.y;
			if (dx == 0 && dy == 0) {
				continue;
			}
			for (var layer of item.layers) {
				if (this.Base_layers.is_group(layer)) {
					//mask of group has own position
					var mask_action = this.Base_layers.get_group_mask_move_action(layer, dx, dy);
					if (mask_action) {
						actions.push(mask_action);
					}
				}
				else if (layer.x != null && layer.y != null) {
					actions.push(new app.Actions.Update_layer_action(layer.id, { x: layer.x + dx, y: layer.y + dy }));
				}
			}
		}
		if (width != config.WIDTH || height != config.HEIGHT) {
			actions.push(
				new app.Actions.Prepare_canvas_action('undo'),
				new app.Actions.Update_config_action({
					WIDTH: width,
					HEIGHT: height,
					SIZE_LOCKED: true,
				}),
				new app.Actions.Prepare_canvas_action('do')
			);
			var selection_action = app.Selection.get_transform_action(new DOMMatrix(), width, height);
			if (selection_action) {
				actions.push(selection_action);
			}
		}
		if (actions.length == 0) {
			return false;
		}

		return app.State.do_action(
			new app.Actions.Bundle_action('sprites', 'Sprites', actions)
		);
	}

	/**
	 * returns sprites in their order: {layers: moved layers (group with its layers), rect: content in document}
	 *
	 * @returns {object[]}
	 */
	get_items() {
		var selected = this.Base_layers.get_selected_top_layers();
		var layers;
		if (selected.length > 1) {
			layers = selected;
		}
		else {
			layers = this.Base_layers.get_children(null).filter((layer) => this.is_sprite(layer));
			if (layers.length == 1 && this.Base_layers.is_group(layers[0])) {
				layers = this.Base_layers.get_children(layers[0]);
			}
		}
		//bottom layer is first, like first frame of animation
		layers = layers.filter((layer) => this.is_sprite(layer)).reverse();

		var items = [];
		for (var layer of layers) {
			var rect = this.get_content_rect(layer);
			if (rect != null) {
				items.push({ layers: [layer, ...this.Base_layers.get_group_layers(layer)], rect: rect });
			}
		}
		return items;
	}

	is_sprite(layer) {
		return this.Base_layers.is_layer_visible(layer) && !this.Base_layers.is_adjustment(layer);
	}

	/**
	 * returns rectangle around visible pixels of rendered layer (with styles and filters) in document, also outside
	 * of canvas. White is empty too, if canvas is not transparent.
	 *
	 * @param {object} layer
	 * @returns {{x: int, y: int, width: int, height: int}|null} null if layer is empty
	 */
	get_content_rect(layer) {
		var box = this.Base_layers.get_styles_bounds(layer);
		var layers = [layer, ...this.Base_layers.get_group_layers(layer)];
		//styles and filters (shadow, blur) can draw outside of layer
		var margin = layers.some((item) => this.Base_layers.has_styles(item) || item.filters?.length > 0) ? 256 : 4;
		var left = Math.floor(box.x) - margin;
		var top = Math.floor(box.y) - margin;
		var canvas = document.createElement('canvas');
		canvas.width = Math.ceil(box.x + box.width) + margin - left;
		canvas.height = Math.ceil(box.y + box.height) + margin - top;
		var ctx = canvas.getContext('2d');
		ctx.translate(-left, -top);
		this.Base_layers.render_object(ctx, layer);

		var bounds = this.Image_trim.get_content_bounds(canvas, config.TRANSPARENCY == false);
		if (bounds == null) {
			return null;
		}
		return { x: left + bounds.left, y: top + bounds.top, width: bounds.width, height: bounds.height };
	}

}

export default Tools_sprites_class;
