import app from './../../app.js';
import config from './../../config.js';
import Base_gui_class from './../../core/base-gui.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

var instance = null;

class Image_trim_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.Dialog = new Dialog_class();
				
	}

	trim() {
		var settings = {
			title: 'Trim',
			params: [
				{name: "target", title: "Trim:", value: "Layer", values: ["Layer", "Canvas", "Layer and canvas"]},
				{name: "based_on", title: "Remove:", value: config.TRANSPARENCY == false ? "Transparent and white" : "Transparent",
					values: ["Transparent", "Transparent and white"]},
				{name: "tolerance", title: "Tolerance:", value: 0, min: 0, max: 255},
			],
			on_finish: (params) => this.do_trim(params.target, params.based_on != "Transparent", parseInt(params.tolerance) || 0),
		};
		this.Dialog.show(settings);
	}

	/**
	 * Trim layer: removes empty edges of pixels of selected image layers, content stays at same place in document.
	 * Trim canvas: changes canvas size to visible content of document, never makes it bigger.
	 * Both are one history step.
	 *
	 * @param {string} target "Layer", "Canvas" or "Layer and canvas"
	 * @param {boolean} trim_white white pixels are empty too
	 * @param {int} tolerance 0-255: alpha up to it is empty, and color this close to white
	 */
	async do_trim(target, trim_white = false, tolerance = 0) {
		var trim_layers = target != "Canvas";
		var trim_canvas = target != "Layer";
		var layer_trims = [];
		var canvas_trim = null;

		if (trim_layers) {
			var layers = this.get_target_layers();
			if (layers.length == 0) {
				alertify.error('Layer must be image.');
				if (!trim_canvas) {
					return;
				}
			}
			else if (this.Base_layers.warn_if_locked(layers)) {
				return;
			}
			for (var layer of layers) {
				var info = this.get_layer_trim(layer, trim_white, tolerance);
				if (info != null) {
					layer_trims.push(info);
				}
			}
		}
		if (trim_canvas) {
			canvas_trim = this.get_canvas_trim(trim_white, tolerance);
			if (canvas_trim == null && !trim_layers) {
				alertify.error('Canvas is empty.');
				return;
			}
		}
		if (layer_trims.length == 0 && canvas_trim == null) {
			alertify.success('Nothing to trim.');
			return;
		}

		var actions = [];
		var shift_x = canvas_trim ? -canvas_trim.left : 0;
		var shift_y = canvas_trim ? -canvas_trim.top : 0;
		for (var trim of layer_trims) {
			trim.settings.x += shift_x;
			trim.settings.y += shift_y;
			actions.push(...this.get_layer_trim_actions(trim));
		}
		if (canvas_trim != null) {
			var trimmed = layer_trims.map((trim) => trim.layer);
			actions.push(...this.get_canvas_trim_actions(canvas_trim, trimmed));
		}
		var name = trim_canvas ? (trim_layers ? 'Trim Layer and Canvas' : 'Trim Canvas') : 'Trim Layer';
		return app.State.do_action(
			new app.Actions.Bundle_action('trim_layers', name, actions),
			//canvas trim moves all layers, also locked; locks of trimmed layers were checked
			{ ignore_locks: true }
		);
	}

	/**
	 * image layers to trim: selected layers, and image layers inside selected groups
	 *
	 * @returns {object[]}
	 */
	get_target_layers() {
		var result = [];
		for (var layer of this.Base_layers.get_selected_top_layers()) {
			var list = this.Base_layers.is_group(layer) ? this.Base_layers.get_group_layers(layer) : [layer];
			for (var item of list) {
				if (item.type == 'image' && item.link != null && !result.includes(item)) {
					result.push(item);
				}
			}
		}
		return result;
	}

	/**
	 * removes empty (white/transparent) area from top, right, bottom and left sides of image layer pixels.
	 * Content stays at same place in document, also on rotated or stretched layer.
	 *
	 * @param {int} layer_id
	 * @param {boolean} trim_white
	 * @param {int} tolerance
	 * @returns {object[]|false} actions, false if nothing to trim
	 */
	trim_layer(layer_id, trim_white = false, tolerance = 0) {
		var layer = this.Base_layers.get_layer(layer_id);
		if (layer == null || layer.type != 'image' || layer.link == null) {
			alertify.error('Layer must be image.');
			return false;
		}
		var trim = this.get_layer_trim(layer, trim_white, tolerance);
		if (trim == null) {
			return false;
		}
		return this.get_layer_trim_actions(trim);
	}

	/**
	 * finds content of image layer pixels and its new geometry
	 *
	 * @param {object} layer image layer
	 * @param {boolean} trim_white
	 * @param {int} tolerance
	 * @returns {{layer: object, bounds: object, settings: object}|null} null if layer is empty or nothing to remove
	 */
	get_layer_trim(layer, trim_white, tolerance) {
		//layer pixels in their own space: not rotated, not stretched, also outside of canvas. Mask does not
		//remove pixels, it can be changed later.
		var source = layer.link;
		var width_original = source.width;
		var height_original = source.height;
		var bounds = this.get_content_bounds(source, trim_white, tolerance);
		if (bounds == null) {
			alertify.error('Layer is empty.');
			return null;
		}
		if (bounds.left == 0 && bounds.top == 0 && bounds.width == width_original && bounds.height == height_original) {
			return null;
		}

		var scale_x = layer.width / width_original;
		var scale_y = layer.height / height_original;
		var width = bounds.width * scale_x;
		var height = bounds.height * scale_y;
		var x, y;
		if (layer.rotate) {
			//layer rotates around its center: keep center of content at same place in document
			var matrix = app.Selection.get_layer_matrix(layer);
			var center = matrix.transformPoint(new DOMPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
			x = center.x - width / 2;
			y = center.y - height / 2;
		}
		else {
			x = layer.x + bounds.left * scale_x;
			y = layer.y + bounds.top * scale_y;
		}
		return {
			layer: layer,
			bounds: bounds,
			settings: {
				x: x,
				y: y,
				width: width,
				height: height,
				width_original: bounds.width,
				height_original: bounds.height,
			},
		};
	}

	/**
	 * @param {{layer: object, bounds: object, settings: object}} trim from get_layer_trim()
	 * @returns {object[]} actions
	 */
	get_layer_trim_actions(trim) {
		var layer = trim.layer;
		var bounds = trim.bounds;
		var canvas = document.createElement('canvas');
		canvas.width = bounds.width;
		canvas.height = bounds.height;

		//cut required part (of pixels and mask)
		var draw = function (draw_ctx, source) {
			draw_ctx.drawImage(source, -bounds.left, -bounds.top);
		};
		draw(canvas.getContext("2d"), layer.link);
		var mask_action = this.Base_layers.get_mask_transform_action(layer, canvas.width, canvas.height, draw);

		return [
			new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
			...(mask_action ? [mask_action] : []),
			new app.Actions.Update_layer_action(layer.id, trim.settings),
		];
	}

	/**
	 * finds visible content of document, inside canvas
	 *
	 * @param {boolean} trim_white
	 * @param {int} tolerance
	 * @returns {{left: int, top: int, width: int, height: int}|null} null if document is empty or nothing to remove
	 */
	get_canvas_trim(trim_white, tolerance) {
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		this.Base_layers.convert_layers_to_canvas(canvas.getContext('2d'), null, false);
		var bounds = this.get_content_bounds(canvas, trim_white, tolerance);
		if (bounds == null || (bounds.width == config.WIDTH && bounds.height == config.HEIGHT)) {
			return null;
		}
		return bounds;
	}

	/**
	 * crops canvas to bounds and moves all layers
	 *
	 * @param {{left: int, top: int, width: int, height: int}} bounds
	 * @param {object[]} skip layers that are already moved
	 * @returns {object[]} actions
	 */
	get_canvas_trim_actions(bounds, skip = []) {
		var actions = [];
		var all_left = bounds.left;
		var all_top = bounds.top;

		//move every layer
		for (let i = 0; i < config.layers.length; i++) {
			let layer = config.layers[i];
			let group_mask_action = this.Base_layers.get_group_mask_move_action(layer, -all_left, -all_top);
			if (group_mask_action) {
				actions.push(group_mask_action);
			}
			if (skip.includes(layer) || layer.x == null || layer.y == null || layer.type == null)
				continue;

			actions.push(
				new app.Actions.Update_layer_action(layer.id, {
					x: layer.x - all_left,
					y: layer.y - all_top
				})
			);
		}

		//resize
		var width = bounds.width;
		var height = bounds.height;
		actions.push(
			new app.Actions.Prepare_canvas_action('undo'),
			new app.Actions.Update_config_action({
				WIDTH: width,
				HEIGHT: height,
				SIZE_LOCKED: true,
			}),
			new app.Actions.Prepare_canvas_action('do')
		);
		//pixel selection stays on same pixels
		var selection_action = app.Selection.get_transform_action(
			new DOMMatrix().translateSelf(-all_left, -all_top), width, height);
		if (selection_action) {
			actions.push(selection_action);
		}
		return actions;
	}

	/**
	 * finds box of pixels that are not empty
	 *
	 * @param {CanvasImageSource} source
	 * @param {boolean} trim_white white pixels are empty too
	 * @param {int} tolerance 0-255
	 * @returns {{left: int, top: int, width: int, height: int}|null} null if all pixels are empty
	 */
	get_content_bounds(source, trim_white = false, tolerance = 0) {
		var width = source.width;
		var height = source.height;
		if (!width || !height) {
			return null;
		}
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(source, 0, 0);
		var data = ctx.getImageData(0, 0, width, height).data;
		var white = 255 - tolerance;
		var is_content = function (x, y) {
			var k = (y * width + x) * 4;
			if (data[k + 3] <= tolerance) {
				return false;
			}
			return !(trim_white && data[k] >= white && data[k + 1] >= white && data[k + 2] >= white);
		};
		var row_has_content = (y, from, to) => {
			for (var x = from; x < to; x++) {
				if (is_content(x, y)) return true;
			}
			return false;
		};
		var column_has_content = (x, from, to) => {
			for (var y = from; y < to; y++) {
				if (is_content(x, y)) return true;
			}
			return false;
		};

		var top = 0;
		while (top < height && !row_has_content(top, 0, width)) top++;
		if (top == height) {
			return null;
		}
		var bottom = height;
		while (!row_has_content(bottom - 1, 0, width)) bottom--;
		var left = 0;
		while (!column_has_content(left, top, bottom)) left++;
		var right = width;
		while (!column_has_content(right - 1, top, bottom)) right--;

		return { left: left, top: top, width: right - left, height: bottom - top };
	}

	/**
	 * get painted area coords
	 * 
	 * @param {int} layer_id
	 * @param {boolean} trim_white
	 * @param {int} power
	 * @returns {object} keys: top, left, bottom, right, width, height, relative
	 */
	get_trim_info(layer_id, trim_white, power) {
		if (trim_white == undefined) {
			trim_white = false;
			if (config.TRANSPARENCY == false) {
				trim_white = true;
			}
		}
		if (power == undefined) {
			power = 0;
		}
		var layer = this.Base_layers.get_layer(layer_id);

		var canvas = this.Base_layers.convert_layer_to_canvas(layer_id, null, false);
		var ctx = canvas.getContext("2d");
		var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
		var imgData = img.data;

		var top = 0;
		var left = 0;
		var bottom = 0;
		var right = 0;

		//check top
		main1:
			for (var y = 0; y < img.height; y++) {
			for (var x = 0; x < img.width; x++) {
				var k = ((y * (img.width * 4)) + (x * 4));
				if (imgData[k + 3] <= power)
					continue; //transparent 
				if (trim_white == true && imgData[k] >= 255 - power && imgData[k + 1] >= 255 - power
					&& imgData[k + 2] >= 255 - power)
					continue; //white
				break main1;
			}
			top++;
		}
		//check left
		main2:
			for (var x = 0; x < img.width; x++) {
			for (var y = 0; y < img.height; y++) {
				var k = ((y * (img.width * 4)) + (x * 4));
				if (imgData[k + 3] <= power)
					continue; //transparent 
				if (trim_white == true && imgData[k] >= 255 - power && imgData[k + 1] >= 255 - power
					&& imgData[k + 2] >= 255 - power)
					continue; //white
				break main2;
			}
			left++;
		}
		//check bottom
		main3:
			for (var y = img.height - 1; y >= 0; y--) {
			for (var x = img.width - 1; x >= 0; x--) {
				var k = ((y * (img.width * 4)) + (x * 4));
				if (imgData[k + 3] <= power)
					continue; //transparent 
				if (trim_white == true && imgData[k] >= 255 - power && imgData[k + 1] >= 255 - power
					&& imgData[k + 2] >= 255 - power)
					continue; //white
				break main3;
			}
			bottom++;
		}
		//check right
		main4:
			for (var x = img.width - 1; x >= 0; x--) {
			for (var y = img.height - 1; y >= 0; y--) {
				var k = ((y * (img.width * 4)) + (x * 4));
				if (imgData[k + 3] <= power)
					continue; //transparent 
				if (trim_white == true && imgData[k] >= 255 - power && imgData[k + 1] >= 255 - power
					&& imgData[k + 2] >= 255 - power)
					continue; //white
				break main4;
			}
			right++;
		}
		
		var top_rel = top - layer.y;
		var left_rel = left - layer.x;
		var bottom_rel = bottom - (config.HEIGHT - layer.y - layer.height);
		var right_rel = right - (config.WIDTH - layer.x - layer.width);

		return {
			top: top,
			left: left,
			bottom: bottom,
			right: right,
			width: canvas.width - left - right,
			height: canvas.height - top - bottom,
			relative: {
				top: top_rel,
				left: left_rel,
				bottom: bottom_rel,
				right: right_rel,
				width: canvas.width - left - right,
				height: canvas.height - top - bottom,
			},
		};
	}
}

export default Image_trim_class;
