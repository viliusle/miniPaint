import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_gui_class from "../../core/base-gui.js";
import { PASS_THROUGH, is_group } from './../../libs/layer-groups.js';

//no-translate BEGIN
export const COMPOSITIONS = [
	'source-over',
	'color',
	'color-burn',
	'color-dodge',
	'copy',
	'darken',
	'darker',
	'destination-atop',
	'destination-in',
	'destination-out',
	'destination-over',
	'difference',
	'exclusion',
	'hard-light',
	'hue',
	'lighten',
	'lighter',
	'luminosity',
	'multiply',
	'overlay',
	'saturation',
	'screen',
	'soft-light',
	'source-atop',
	'source-in',
	'source-out',
	'xor',
];
//no-translate END

class Layer_composition_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_gui_class = new Base_gui_class();
	}

	composition() {
		var compositions = ['-- Default --', ...COMPOSITIONS];

		//active layer and other selected layers
		var layers = app.Layers.get_selected_layers();
		var all_groups = layers.every((layer) => is_group(layer));
		if (all_groups) {
			//group does not change how its layers are blended
			compositions.splice(1, 0, PASS_THROUGH);
		}
		var get_value = (layer, composition) => {
			if (composition == '-- Default --') {
				return is_group(layer) ? PASS_THROUGH : 'source-over';
			}
			return composition;
		};

		if (app.Layers.warn_if_locked(layers)) {
			//preview changes layer
			return;
		}
		var initial = layers.map((layer) => layer.composition);
		var restore = () => layers.forEach((layer, index) => layer.composition = initial[index]);
		var _this = this;

		var settings = {
			title: 'Composition',
			//preview: true,
			params: [
				{name: "composition", title: "Composition:", value: config.layer.composition, values: compositions},
			],
			on_change: function (params, canvas_preview, w, h) {
				//redraw preview
				for (var layer of layers) {
					layer.composition = get_value(layer, params.composition);
				}
				app.Layers.invalidate_render_cache();
				config.need_render = true;
				_this.Base_gui_class.GUI_layers.render_layers();
			},
			on_finish: function (params) {
				restore();
				var changed = layers.filter((layer) => layer.composition !== get_value(layer, params.composition));
				if (changed.length == 0) {
					return;
				}
				app.State.do_action(
					new app.Actions.Bundle_action('change_composition', 'Change Composition',
						changed.map((layer) => new app.Actions.Update_layer_action(layer.id, {
							composition: get_value(layer, params.composition)
						})))
				);
			},
			on_cancel: function (params) {
				restore();
				app.Layers.invalidate_render_cache();
				config.need_render = true;
				_this.Base_gui_class.GUI_layers.render_layers();
			},
		};
		this.POP.show(settings);
	}
}

export default Layer_composition_class;
