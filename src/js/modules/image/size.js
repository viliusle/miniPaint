import app from './../../app.js';
import config from './../../config.js';
import Base_gui_class from './../../core/base-gui.js';
import Dialog_class from './../../libs/popup.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Tools_settings_class from './../tools/settings.js';
import Helper_class from './../../libs/helpers.js';

//largest document side: browsers fail on bigger canvases
export const MAX_CANVAS_SIZE = 16384;

/**
 * checks size of document (pixels) entered by user, shows error if it is not valid
 *
 * @param {number} width
 * @param {number} height
 * @returns {boolean} true if size is valid
 */
export function check_canvas_size(width, height) {
	if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
		alertify.error('Wrong dimensions');
		return false;
	}
	if (width > MAX_CANVAS_SIZE || height > MAX_CANVAS_SIZE) {
		alertify.error('Maximum width and height is 16384 pixels.');
		return false;
	}
	return true;
}

class Image_size_class {

	constructor() {
		this.Base_gui = new Base_gui_class();
		this.POP = new Dialog_class();
		this.Tools_settings = new Tools_settings_class();
		this.Helper = new Helper_class();
	}

	size() {
		var _this = this;
		var common_dimensions = this.Base_gui.common_dimensions;
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');
		var enable_autoresize = this.Tools_settings.get_setting('enable_autoresize');

		var resolutions = ['Custom'];
		for (var i in common_dimensions) {
			var value = common_dimensions[i];
			resolutions.push(value[0] + 'x' + value[1] + ' - ' + value[2]);
		}

		//convert units
		var width = this.Helper.get_user_unit(config.WIDTH, units, resolution);
		var height = this.Helper.get_user_unit(config.HEIGHT, units, resolution);

		var settings = {
			title: 'Canvas Size',
			params: [
				{name: "w", title: "Width:", value: width, placeholder: width, comment: units},
				{name: "h", title: "Height:", value: height, placeholder: height, comment: units},
				{name: "resolution", title: "Resolution:", values: resolutions},
				{name: "layout", title: "Layout:", value: "Custom", values: ["Custom", "Landscape", "Portrait"]},
				{name: "enable_autoresize", title: "Enable autoresize:", value: enable_autoresize},
				{name: "in_proportion", title: "In proportion:", value: false},
			],
			on_finish: function (params) {
				return _this.size_handler(params);
			},
			on_record: (params) => ({
				...params,
				w: this.Helper.get_internal_unit(params.w, units, resolution),
				h: this.Helper.get_internal_unit(params.h, units, resolution),
				units: 'pixels',
			}),
		};
		this.POP.show(settings);
	}

	size_handler(data) {
		var size = this.get_new_size(data);
		if (!check_canvas_size(size.width, size.height)) {
			return;
		}
		var width = size.width;
		var height = size.height;

		if (!app.Recorder.is_playing()) {
			//recorded action must not change settings
			this.Tools_settings.save_setting('enable_autoresize', data.enable_autoresize);
		}

		//old document coordinates to new ones: content is scaled to fit and centered, or stays in place
		var matrix = new DOMMatrix();
		var scale = 1;
		if (data.in_proportion == true) {
			scale = Math.min(width / config.WIDTH, height / config.HEIGHT);
			matrix.translateSelf((width - config.WIDTH * scale) / 2, (height - config.HEIGHT * scale) / 2)
				.scaleSelf(scale, scale);
		}

		var actions = [
			new app.Actions.Prepare_canvas_action('undo'),
			new app.Actions.Update_config_action({
				WIDTH: width,
				HEIGHT: height,
				SIZE_LOCKED: true,
			}),
		];
		if (data.in_proportion == true) {
			for (var layer of config.layers) {
				actions = actions.concat(this.get_layer_actions(layer, matrix, scale));
			}
		}
		actions.push(new app.Actions.Prepare_canvas_action('do'));

		//selection moves with layers, and is clipped to new size
		var selection_action = app.Selection.get_transform_action(matrix, width, height);
		if (selection_action) {
			actions.push(selection_action);
		}

		//execute
		return app.State.do_action(
			new app.Actions.Bundle_action('set_image_size', 'Set Image Size', actions),
			{ ignore_locks: true }
		);
	}

	/**
	 * returns new document size in pixels, NaN if not valid
	 *
	 * @param {object} data dialog params
	 * @returns {{width: number, height: number}}
	 */
	get_new_size(data) {
		if (data.resolution != 'Custom') {
			var dim = data.resolution.split(" ")[0].split("x");
			var width = parseInt(dim[0]);
			var height = parseInt(dim[1]);
			if (data.layout == 'Portrait') {
				return { width: height, height: width };
			}
			return { width: width, height: height };
		}

		var units = data.units || this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');
		var width = this.Helper.get_internal_unit(data.w, units, resolution);
		var height = this.Helper.get_internal_unit(data.h, units, resolution);

		//only 1 dimension given: keep aspect ratio
		var ratio = config.WIDTH / config.HEIGHT;
		if (isNaN(width) && !isNaN(height)) {
			width = Math.round(height * ratio);
		}
		if (isNaN(height) && !isNaN(width)) {
			height = Math.round(width / ratio);
		}
		return { width: width, height: height };
	}

	/**
	 * returns actions that move and scale layer with document
	 *
	 * @param {object} layer
	 * @param {DOMMatrix} matrix old document coordinates to new ones
	 * @param {number} scale
	 * @returns {Array}
	 */
	get_layer_actions(layer, matrix, scale) {
		var changes = {};
		if (layer.x != null && layer.y != null) {
			var position = matrix.transformPoint(new DOMPoint(layer.x, layer.y));
			changes.x = Math.round(position.x);
			changes.y = Math.round(position.y);
		}
		if (layer.width != null && layer.height != null) {
			changes.width = Math.round(layer.width * scale);
			changes.height = Math.round(layer.height * scale);
		}

		var actions = [];
		if (Object.keys(changes).length > 0) {
			actions.push(new app.Actions.Update_layer_action(layer.id, changes));
		}
		//mask of text, vector or group layer has own position, mask of image layer is scaled with its pixels
		var mask_action = app.Layers.get_mask_frame_transform_action(layer, matrix, changes);
		if (mask_action) {
			actions.push(mask_action);
		}
		return actions;
	}
}

export default Image_size_class;
