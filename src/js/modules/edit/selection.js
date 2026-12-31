import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Selection_class from './../../tools/selection.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import * as Mask from './../../libs/selection-mask.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Select menu: commands for pixel selection (core/base-selection-mask.js)
 */
class Edit_selection_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
		this.Selection = new Selection_class(this.Base_layers.ctx, this.Base_layers.ctx_overlay);
		this.Dialog = new Dialog_class();
		this.Helper = new Helper_class();
	}

	select_all() {
		return this.Selection.select_all();
	}

	deselect() {
		return this.Selection.clear_selection();
	}

	reselect() {
		if (app.Selection.has_selection()) {
			return;
		}
		return app.Selection.reselect() || alertify.warning('There is no previous selection.');
	}

	invert() {
		return this.Selection.invert_selection();
	}

	delete() {
		return this.Selection.delete_selection();
	}

	quick_mask() {
		app.Selection.toggle_quick_mask();
	}

	/**
	 * selects all pixels with color similar to selected color. Fuzziness: colors above tolerance are selected partially
	 */
	color_range() {
		var settings = {
			title: 'Color Range',
			params: [
				{ name: 'color', title: 'Color:', value: config.COLOR, type: 'color' },
				{ name: 'tolerance', title: 'Tolerance:', value: 32, range: [0, 255] },
				{ name: 'fuzziness', title: 'Fuzziness:', value: 0, range: [0, 255] },
				{ name: 'all_layers', title: 'Sample all layers:', value: true },
				{ name: 'mode', title: 'Mode:', value: 'Replace', values: ['Replace', 'Add', 'Subtract', 'Intersect'] },
			],
			on_finish: (params) => {
				var rgb = this.Helper.hexToRgb(params.color);
				var shape = app.Selection.get_color_shape({
					color: [rgb.r, rgb.g, rgb.b, 255],
					tolerance: parseInt(params.tolerance),
					fuzziness: parseInt(params.fuzziness),
					all_layers: params.all_layers,
					anti_aliasing: false,
				});
				if (shape == null) {
					alertify.warning('No pixels match this color.');
				}
				return app.Selection.apply(shape, app.Selection.get_event_mode(null, params.mode));
			},
		};
		this.Dialog.show(settings);
	}

	/**
	 * selects area inside of selected paths (layers of Pen tool)
	 *
	 * @param {string} mode replace, add, subtract or intersect
	 */
	path_to_selection(mode) {
		var layers = app.Layers.get_selected_layers().filter((layer) => layer.type == 'pen');
		if (layers.length == 0) {
			alertify.error('Active layer is not a path. Draw it with Pen tool.');
			return;
		}
		var Pen = app.GUI.GUI_tools.tools_modules.pen.object;
		var shape = null;
		for (var layer of layers) {
			var area = Pen.get_area(layer);
			if (area != null) {
				shape = Mask.combine(shape, Mask.from_path(area.path, area.bounds, config.WIDTH, config.HEIGHT), Mask.MODE_ADD);
			}
		}
		if (shape == null) {
			alertify.warning('Path has no area inside of the document.');
			return;
		}
		return app.Selection.apply(shape, mode);
	}

	border() {
		this.modify_dialog('Border', 'Width:', 10, (width) => app.Selection.border(width));
	}

	smooth() {
		this.modify_dialog('Smooth', 'Sample radius:', 5, (radius) => app.Selection.smooth(radius));
	}

	feather() {
		this.modify_dialog('Feather', 'Feather radius:', 5, (radius) => app.Selection.feather(radius));
	}

	expand() {
		this.modify_dialog('Expand', 'Expand by:', 5, (radius) => app.Selection.expand(radius));
	}

	contract() {
		this.modify_dialog('Contract', 'Contract by:', 5, (radius) => app.Selection.contract(radius));
	}

	modify_dialog(title, label, value, callback) {
		if (app.Selection.has_selection() == false) {
			alertify.error('Nothing is selected.');
			return;
		}
		var settings = {
			title: title,
			params: [
				{ name: 'radius', title: label, value: value, comment: 'pixels' },
			],
			on_finish: (params) => {
				var radius = parseInt(params.radius);
				if (isNaN(radius) || radius < 1 || radius > 500) {
					alertify.error('Value must be between 1 and 500.');
					return;
				}
				return callback(radius);
			},
		};
		this.Dialog.show(settings);
	}
}

export default Edit_selection_class;
