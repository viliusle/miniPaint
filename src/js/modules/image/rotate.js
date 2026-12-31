import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_gui_class from './../../core/base-gui.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import app from '../../app.js';

var instance = null;

/**
 * returns angle in degrees in range [0, 360)
 */
function normalize_angle(value) {
	value = Number(value) || 0;
	value = ((value % 360) + 360) % 360;
	//e.g. -0.001 % 360 + 360 == 360
	return value >= 360 ? 0 : Math.round(value * 100) / 100;
}

class Image_rotate_class {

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

	rotate() {
		var _this = this;
		var layers = this.get_target_layers();
		if (layers == null) {
			return;
		}

		var angles = ['Custom', '0', '90', '180', '270'];
		var initial = new Map(layers.map((layer) => [layer, layer.rotate]));
		var restore = function () {
			for (var [layer, rotate] of initial) {
				layer.rotate = rotate;
			}
			_this.Base_layers.invalidate_render_cache();
			config.need_render = true;
		};
		var main_layer = layers.includes(config.layer) ? config.layer : layers[0];

		var settings = {
			title: 'Rotate',
			params: [
				{name: "rotate", title: "Rotate:", value: normalize_angle(main_layer.rotate), range: [0, 360], step: 0.01},
				{name: "right_angle", title: "Right angle:", values: angles},
			],
			on_change: function (params, canvas_preview, w, h) {
				//preview, not undoable
				var value = _this.get_dialog_angle(params);
				for (var layer of layers) {
					layer.rotate = value;
				}
				_this.Base_layers.invalidate_render_cache();
				config.need_render = true;
			},
			on_finish: function (params) {
				restore();
				var value = _this.get_dialog_angle(params);
				return _this.do_rotate(layers, () => value);
			},
			on_cancel: function (params) {
				restore();
			},
		};
		this.Dialog.show(settings);
	}

	/**
	 * @param {object} data dialog params
	 * @returns {number} degrees
	 */
	get_dialog_angle(data) {
		if (data.right_angle != 'Custom') {
			return normalize_angle(data.right_angle);
		}
		return normalize_angle(parseFloat(data.rotate));
	}

	left() {
		var layers = this.get_target_layers();
		if (layers != null) {
			return this.do_rotate(layers, (layer) => normalize_angle(layer.rotate - 90));
		}
	}

	right() {
		var layers = this.get_target_layers();
		if (layers != null) {
			return this.do_rotate(layers, (layer) => normalize_angle(layer.rotate + 90));
		}
	}

	/**
	 * returns selected layers to rotate, or null (with error shown) if they can not be rotated
	 *
	 * @returns {object[]|null}
	 */
	get_target_layers() {
		var layers = this.Base_layers.get_selected_top_layers();
		if (layers.length == 0) {
			return null;
		}
		if (this.Base_layers.warn_if_locked(layers)) {
			return null;
		}
		for (var layer of layers) {
			if (this.Base_layers.is_group(layer) || (this.Base_layers.is_adjustment(layer) && layer.rotate == null)) {
				alertify.error('Rotate is not supported on this type of layer.');
				return null;
			}
			if (layer.rotate == null || layer.width == null || layer.height == null) {
				alertify.error('Rotate is not supported on this type of object. Convert to raster?');
				return null;
			}
		}
		return layers;
	}

	/**
	 * rotates layers, one history step
	 *
	 * @param {object[]} layers
	 * @param {function(object): number} get_angle new rotation of layer
	 */
	do_rotate(layers, get_angle) {
		return app.State.do_action(
			new app.Actions.Bundle_action('rotate_layer', 'Rotate Layer', this.get_rotate_actions(layers, get_angle))
		);
	}

	/**
	 * returns actions that rotate layers: rotation, bigger document if layer does not fit, and selection that follows
	 * layer (only if one layer is rotated)
	 *
	 * @param {object[]} layers
	 * @param {function(object): number} get_angle new rotation of layer
	 * @returns {array}
	 */
	get_rotate_actions(layers, get_angle) {
		var width = config.WIDTH;
		var height = config.HEIGHT;
		var items = layers.map((layer) => {
			var rotate = get_angle(layer);
			var size = this.get_rotated_size(layer, rotate);
			width = Math.max(width, size.width);
			height = Math.max(height, size.height);
			return { layer: layer, rotate: rotate, size: size };
		});
		var resize = width != config.WIDTH || height != config.HEIGHT;

		var actions = [];
		var all_changes = [];
		for (var item of items) {
			var layer = item.layer;
			var changes = { rotate: item.rotate };
			//layer that is bigger than old document is moved inside of new one
			if (item.size.width > config.WIDTH) {
				changes.x = (item.size.width - layer.width) / 2;
			}
			if (item.size.height > config.HEIGHT) {
				changes.y = (item.size.height - layer.height) / 2;
			}
			actions.push(new app.Actions.Update_layer_action(layer.id, changes));
			all_changes.push(changes);
		}
		if (resize) {
			actions.push(
				new app.Actions.Prepare_canvas_action('undo'),
				new app.Actions.Update_config_action({
					WIDTH: width,
					HEIGHT: height
				}),
				new app.Actions.Prepare_canvas_action('do')
			);
		}
		if (layers.length == 1) {
			var selection_action = app.Selection.get_layer_transform_action(layers[0], all_changes[0],
				resize ? { doc_width: width, doc_height: height } : null);
			if (selection_action) {
				actions.push(selection_action);
			}
		}
		return actions;
	}

	/**
	 * returns size of rotated layer box, rounded up to whole pixels
	 *
	 * @param {object} layer
	 * @param {number} rotate degrees
	 * @returns {{width: int, height: int}}
	 */
	get_rotated_size(layer, rotate) {
		var w = layer.width;
		var h = layer.height;
		var o = rotate * Math.PI / 180;
		var width = w * Math.abs(Math.cos(o)) + h * Math.abs(Math.sin(o));
		var height = w * Math.abs(Math.sin(o)) + h * Math.abs(Math.cos(o));
		return {
			width: Math.ceil(Math.round(width * 1000) / 1000),
			height: Math.ceil(Math.round(height * 1000) / 1000),
		};
	}
}

export default Image_rotate_class;
