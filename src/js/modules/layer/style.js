import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Dialog_class from './../../libs/popup.js';
import { STYLE_TITLES, STROKE_POSITIONS, get_default_style } from './../../libs/layer-styles.js';
import { BLEND_MODES } from './../../libs/adjustments.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Layer > Layer Style: stroke, outer glow and color overlay of layer or group, see libs/layer-styles.js. Pixels are not
 * changed. Dialog shows result on canvas while values are changed.
 */
class Layer_style_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	stroke() {
		this.edit('stroke');
	}

	outer_glow() {
		this.edit('outer_glow');
	}

	color_overlay() {
		this.edit('color_overlay');
	}

	/**
	 * removes all styles of active layer
	 */
	clear() {
		if (config.layer.styles == null) {
			alertify.error('Layer has no styles.');
			return;
		}
		return this.save(config.layer.id, null, 'Clear Layer Style');
	}

	/**
	 * removes one style
	 *
	 * @param {int} layer_id
	 * @param {string} type
	 */
	delete(layer_id, type) {
		var styles = Object.assign({}, this.Base_layers.get_layer(layer_id).styles);
		delete styles[type];
		return this.save(layer_id, Object.keys(styles).length > 0 ? styles : null, 'Delete Layer Style');
	}

	/**
	 * @param {int} layer_id
	 * @param {object|null} styles new object
	 * @param {string} description
	 */
	save(layer_id, styles, description) {
		return app.State.do_action(
			new app.Actions.Bundle_action('layer_style', description, [
				new app.Actions.Refresh_layers_gui_action('undo'),
				new app.Actions.Update_layer_action(layer_id, { styles: styles }),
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
				style[name] = params[name] === undefined ? values[name] : params[name];
			}
			if (style.position != undefined) {
				style.position = style.position.toLowerCase();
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
				this.save(layer_id, styles, (old_style ? 'Edit ' : 'Add ') + STYLE_TITLES[type]);
			},
			on_close: () => {
				if (!finished) {
					//canceled, or replaced by other dialog
					set_styles(original);
				}
			},
		});
	}

	/**
	 * returns dialog parameters
	 *
	 * @param {string} type
	 * @param {object} values
	 * @returns {object[]}
	 */
	get_params(type, values) {
		var range = (name, title, min, max) => ({
			name: name, title: title + ':', value: values[name], range: [Math.min(min, values[name]), Math.max(max, values[name])],
			step: Number.isInteger(values[name]) ? 1 : 0.1, //resized with document
		});
		var color = { name: 'color', title: 'Color:', value: values.color, type: 'color' };
		var opacity = range('opacity', 'Opacity', 0, 100);

		if (type == 'stroke') {
			var titles = STROKE_POSITIONS.map((position) => position[0].toUpperCase() + position.slice(1));
			return [
				range('size', 'Size', 1, 100),
				{ name: 'position', title: 'Position:', value: titles[STROKE_POSITIONS.indexOf(values.position)], values: titles },
				color,
				opacity,
			];
		}
		if (type == 'outer_glow') {
			return [
				color,
				range('size', 'Size', 1, 200),
				range('spread', 'Spread', 0, 100),
				opacity,
			];
		}
		return [
			color,
			{ name: 'composition', title: 'Composition:', value: values.composition, values: BLEND_MODES, type: 'select' },
			opacity,
		];
	}

}

export default Layer_style_class;
