import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import {
	STYLE_TITLES, STROKE_POSITIONS, GLOW_SOURCES, BEVEL_STYLES, BEVEL_DIRECTIONS, get_default_style,
	get_valid_styles, get_value_limits,
} from './../../libs/layer-styles.js';
import { GRADIENT_STYLES } from './../../libs/gradient.js';
import { BLEND_MODES } from './../../libs/adjustments.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

//titles of values in dialog
const VALUE_TITLES = {
	position: STROKE_POSITIONS.map((value) => [value, value[0].toUpperCase() + value.slice(1)]),
	source: GLOW_SOURCES.map((value) => [value, value[0].toUpperCase() + value.slice(1)]),
	direction: BEVEL_DIRECTIONS.map((value) => [value, value[0].toUpperCase() + value.slice(1)]),
	bevel_style: [['inner', 'Inner Bevel'], ['outer', 'Outer Bevel'], ['emboss', 'Emboss'], ['pillow', 'Pillow Emboss']],
	gradient_style: GRADIENT_STYLES.map((value) => [value, value[0].toUpperCase() + value.slice(1)]),
};

/**
 * dialog fields of each style: name, title, range or kind
 */
const FIELDS = {
	drop_shadow: [
		['color', 'Color:'], ['opacity', 'Opacity:', [0, 100]], ['angle', 'Angle:', [-180, 180]],
		['distance', 'Distance:', [0, 100]], ['spread', 'Spread:', [0, 100]], ['size', 'Size:', [0, 100]],
	],
	inner_shadow: [
		['color', 'Color:'], ['composition', 'Composition:'], ['opacity', 'Opacity:', [0, 100]],
		['angle', 'Angle:', [-180, 180]], ['distance', 'Distance:', [0, 100]], ['choke', 'Choke:', [0, 100]],
		['size', 'Size:', [0, 100]],
	],
	outer_glow: [['color', 'Color:'], ['size', 'Size:', [1, 200]], ['spread', 'Spread:', [0, 100]], ['opacity', 'Opacity:', [0, 100]]],
	inner_glow: [
		['color', 'Color:'], ['composition', 'Composition:'], ['opacity', 'Opacity:', [0, 100]], ['source', 'Source:'],
		['choke', 'Choke:', [0, 100]], ['size', 'Size:', [1, 100]],
	],
	bevel: [
		['style', 'Style:', 'bevel_style'], ['depth', 'Depth:', [1, 1000]], ['direction', 'Direction:'],
		['size', 'Size:', [1, 100]], ['soften', 'Soften:', [0, 20]], ['angle', 'Angle:', [-180, 180]],
		['altitude', 'Altitude:', [0, 90]],
		['highlight_color', 'Highlight:'], ['highlight_composition', 'Highlight mode:'],
		['highlight_opacity', 'Highlight opacity:', [0, 100]],
		['shadow_color', 'Shadow:'], ['shadow_composition', 'Shadow mode:'], ['shadow_opacity', 'Shadow opacity:', [0, 100]],
	],
	stroke: [['size', 'Size:', [1, 100]], ['position', 'Position:'], ['color', 'Color:'], ['opacity', 'Opacity:', [0, 100]]],
	color_overlay: [['color', 'Color:'], ['composition', 'Composition:'], ['opacity', 'Opacity:', [0, 100]]],
	gradient_overlay: [
		['color_1', 'Start color:'], ['color_2', 'End color:'], ['reverse', 'Reverse:'], ['style', 'Style:', 'gradient_style'],
		['angle', 'Angle:', [-180, 180]], ['scale', 'Scale:', [10, 150]], ['composition', 'Composition:'],
		['opacity', 'Opacity:', [0, 100]],
	],
};

//copied styles, same for all documents
var clipboard = null;

//opened dialog {layer_id, close}, shared because menu and layers panel have own instances of this class
var opened = null;

/**
 * Layer > Layer Style: shadows, glows, bevel, stroke and overlays of layer or group, see libs/layer-styles.js. Pixels
 * are not changed. Dialog shows result on canvas while values are changed.
 */
class Layer_style_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	drop_shadow() {
		this.edit('drop_shadow');
	}

	inner_shadow() {
		this.edit('inner_shadow');
	}

	outer_glow() {
		this.edit('outer_glow');
	}

	inner_glow() {
		this.edit('inner_glow');
	}

	bevel() {
		this.edit('bevel');
	}

	stroke() {
		this.edit('stroke');
	}

	color_overlay() {
		this.edit('color_overlay');
	}

	gradient_overlay() {
		this.edit('gradient_overlay');
	}

	/**
	 * copies styles of active layer
	 */
	copy() {
		var styles = get_valid_styles(config.layer ? config.layer.styles : null);
		if (styles == null) {
			alertify.error('Layer has no styles.');
			return;
		}
		clipboard = styles;
		alertify.success('Layer style copied.');
	}

	/**
	 * replaces styles of selected layers with copied styles
	 */
	paste() {
		if (clipboard == null) {
			alertify.error('Copy layer style first.');
			return;
		}
		var layers = this.get_target_layers();
		if (layers.length == 0) {
			alertify.error('Layer can not have styles.');
			return;
		}
		return this.save_layers(layers.map((layer) => [layer.id, JSON.parse(JSON.stringify(clipboard))]), 'Paste Layer Style');
	}

	/**
	 * removes all styles of selected layers
	 */
	clear() {
		this.close_dialog();
		var layers = this.get_target_layers().filter((layer) => layer.styles != null);
		if (layers.length == 0) {
			alertify.error('Layer has no styles.');
			return;
		}
		return this.save_layers(layers.map((layer) => [layer.id, null]), 'Clear Layer Style');
	}

	/**
	 * returns selected layers that can have styles
	 */
	get_target_layers() {
		var layers = this.Base_layers.get_selected_top_layers();
		if (layers.length == 0 && config.layer != null) {
			layers = [config.layer];
		}
		return layers.filter((layer) => this.Base_layers.can_have_styles(layer));
	}

	/**
	 * cancels opened dialog, so layer has its saved styles instead of preview
	 *
	 * @param {int} [layer_id] only if dialog is for this layer
	 */
	close_dialog(layer_id) {
		if (opened != null && (layer_id === undefined || opened.layer_id == layer_id)) {
			opened.close();
		}
	}

	/**
	 * removes one style, opened dialog of this layer is closed
	 *
	 * @param {int} layer_id
	 * @param {string} type
	 */
	delete(layer_id, type) {
		this.close_dialog(layer_id);
		var styles = Object.assign({}, this.Base_layers.get_layer(layer_id).styles);
		if (styles[type] == null) {
			//was only a preview of new style
			app.GUI.GUI_layers.render_layers();
			return;
		}
		delete styles[type];
		return this.save(layer_id, Object.keys(styles).length > 0 ? styles : null, 'Delete Layer Style');
	}

	/**
	 * @param {int} layer_id
	 * @param {object|null} styles new object
	 * @param {string} description
	 */
	save(layer_id, styles, description) {
		return this.save_layers([[layer_id, styles]], description);
	}

	/**
	 * @param {Array[]} changes [layer_id, styles] pairs
	 * @param {string} description
	 */
	save_layers(changes, description) {
		return app.State.do_action(
			new app.Actions.Bundle_action('layer_style', description, [
				new app.Actions.Refresh_layers_gui_action('undo'),
				...changes.map(([layer_id, styles]) => new app.Actions.Update_layer_action(layer_id, { styles: styles })),
				new app.Actions.Refresh_layers_gui_action('do'),
			])
		);
	}

	/**
	 * opens settings of style for active layer, style is added if layer does not have it
	 *
	 * @param {string} type key of STYLE_TITLES
	 */
	edit(type) {
		var layer = config.layer;
		if (this.Base_layers.is_adjustment(layer)) {
			alertify.error('Adjustment layer can not have styles.');
			return;
		}
		if (layer.type == null) {
			alertify.error('Layer is empty.');
			return;
		}
		this.close_dialog();
		var layer_id = layer.id;
		var original = layer.styles;
		var old_style = original ? original[type] : null;
		var values = Object.assign(get_default_style(type), old_style);
		var finished = false;

		var find_layer = () => config.layers.find((item) => item.id == layer_id);
		var get_styles = (params) => {
			//new object each time: it is used to detect changes
			var style = {};
			for (var name in values) {
				style[name] = params[name] === undefined ? values[name] : this.get_value(type, name, params[name]);
			}
			return Object.assign({}, original, { [type]: style });
		};
		//shows styles on canvas, not undoable
		var set_styles = (styles) => {
			var target = find_layer();
			if (target != null) {
				target.styles = styles;
				config.need_render = true;
			}
			return target;
		};

		this.POP.show({
			title: STYLE_TITLES[type],
			className: 'side_panel',
			overlay: false,
			live: true,
			params: this.get_params(type, values),
			on_load: (params) => {
				opened = { layer_id: layer_id, close: () => this.POP.hide(false) };
				set_styles(get_styles(params));
			},
			on_change: (params) => {
				set_styles(get_styles(params));
			},
			on_finish: (params) => {
				finished = true;
				var styles = get_styles(params);
				if (set_styles(original) == null
					|| (old_style && JSON.stringify(styles) == JSON.stringify(original))) {
					return;
				}
				return this.save(layer_id, styles, (old_style ? 'Edit ' : 'Add ') + STYLE_TITLES[type]);
			},
			on_close: () => {
				opened = null;
				if (!finished) {
					//canceled, or replaced by other dialog
					set_styles(original);
				}
			},
		});
	}

	/**
	 * returns list of [value, title] for field that has fixed values, or null
	 */
	get_value_titles(type, field) {
		var key = typeof field[2] == 'string' ? field[2] : field[0];
		return VALUE_TITLES[key] || null;
	}

	/**
	 * converts value of dialog to value of style
	 */
	get_value(type, name, value) {
		var field = FIELDS[type].find((item) => item[0] == name);
		var titles = field ? this.get_value_titles(type, field) : null;
		if (titles != null) {
			var found = titles.find((item) => item[1] == value);
			return found ? found[0] : value;
		}
		return value;
	}

	/**
	 * returns dialog parameters
	 *
	 * @param {string} type
	 * @param {object} values
	 * @returns {object[]}
	 */
	get_params(type, values) {
		return FIELDS[type].map((field) => {
			var [name, title, range] = field;
			var value = values[name];
			var result = { name: name, title: title, value: value };
			var titles = this.get_value_titles(type, field);
			if (titles != null) {
				var found = titles.find((item) => item[0] == value);
				result.value = found ? found[1] : titles[0][1];
				result.values = titles.map((item) => item[1]);
				if (titles.length > 3) {
					result.type = 'select';
				}
			}
			else if (/(^|_)composition$/.test(name)) {
				result.values = BLEND_MODES;
				result.type = 'select';
			}
			else if (/(^|_)color(_\d)?$/.test(name)) {
				result.type = 'color';
			}
			else if (Array.isArray(range)) {
				//recorded action can have bigger value, if document of its layer was resized
				result.range = app.Recorder.is_playing() ? get_value_limits(type, name)
					: [Math.min(range[0], value), Math.max(range[1], value)];
				//resized with document
				result.step = Number.isInteger(value) ? 1 : 0.1;
			}
			return result;
		});
	}

}

export default Layer_style_class;
