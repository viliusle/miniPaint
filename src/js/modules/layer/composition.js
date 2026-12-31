import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_gui_class from "../../core/base-gui.js";
import { PASS_THROUGH, is_group } from './../../libs/layer-groups.js';
import { BLEND_MODES } from './../../libs/adjustments.js';

/*
 * Composition of layer: globalCompositeOperation of canvas, one of CUSTOM_BLEND_MODES, or PASS_THROUGH for group.
 * Clipping is separate property (layer.clipped), so clipped layer also has blend mode.
 * Sections are in order of other editors: blend modes by what they do, then compositing operations (Porter-Duff).
 */
export const COMPOSITION_SECTIONS = [
	{ title: null, values: ['source-over'] },
	{ title: 'Darken', values: ['darken', 'multiply', 'color-burn', 'linear-burn'] },
	{ title: 'Lighten', values: ['lighten', 'screen', 'color-dodge', 'lighter'] },
	{ title: 'Contrast', values: ['overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix'] },
	{ title: 'Inversion', values: ['difference', 'exclusion', 'subtract', 'divide'] },
	{ title: 'Component', values: ['hue', 'saturation', 'color', 'luminosity'] },
	{ title: 'Compositing', values: ['destination-over', 'destination-out', 'xor'] },
	//canvas clears everything below outside of layer (whole document, or whole group if it is not pass through)
	{ title: 'Compositing: clears outside of layer', values: ['source-in', 'source-out', 'destination-in',
		'destination-atop', 'copy'] },
];

export const COMPOSITIONS = COMPOSITION_SECTIONS.flatMap((section) => section.values);

export const COMPOSITION_TITLES = {
	[PASS_THROUGH]: 'Pass through',
	'source-over': 'Normal',
	'darken': 'Darken',
	'multiply': 'Multiply',
	'color-burn': 'Color burn',
	'linear-burn': 'Linear burn',
	'lighten': 'Lighten',
	'screen': 'Screen',
	'color-dodge': 'Color dodge',
	'lighter': 'Add',
	'overlay': 'Overlay',
	'soft-light': 'Soft light',
	'hard-light': 'Hard light',
	'vivid-light': 'Vivid light',
	'linear-light': 'Linear light',
	'pin-light': 'Pin light',
	'hard-mix': 'Hard mix',
	'difference': 'Difference',
	'exclusion': 'Exclusion',
	'subtract': 'Subtract',
	'divide': 'Divide',
	'hue': 'Hue',
	'saturation': 'Saturation',
	'color': 'Color',
	'luminosity': 'Luminosity',
	'destination-over': 'Behind',
	'destination-out': 'Erase below',
	'xor': 'XOR',
	'source-in': 'Inside of below',
	'source-out': 'Outside of below',
	'destination-in': 'Keep below inside',
	'destination-atop': 'Below on top',
	'copy': 'Replace',
};

//values of old versions, not supported by browsers
const OLD_COMPOSITIONS = { 'darker': 'darken' };

/**
 * returns composition that is supported, for layers of files and older versions (clipping, see Insert_layer_action)
 *
 * @param {string|null} composition
 * @returns {string|null}
 */
export function normalize_composition(composition) {
	if (composition == null || composition === PASS_THROUGH || COMPOSITIONS.includes(composition)) {
		return composition;
	}
	return OLD_COMPOSITIONS[composition] || 'source-over';
}

/**
 * returns compositions that work on all layers: pass through only for groups, adjustment and clipped layers have
 * only blend modes.
 *
 * @param {object[]} layers
 * @returns {object[]} sections: {title, values}
 */
export function get_composition_sections(layers) {
	var sections = COMPOSITION_SECTIONS;
	if (layers.some((layer) => app.Layers.is_adjustment(layer) || layer.clipped)) {
		sections = sections.map((section) => ({
			title: section.title,
			values: section.values.filter((value) => BLEND_MODES.includes(value)),
		}));
	}
	if (layers.length > 0 && layers.every((layer) => is_group(layer))) {
		sections = [{ title: null, values: [PASS_THROUGH] }, ...sections];
	}
	//current values stay visible, also if they are not offered
	var values = sections.flatMap((section) => section.values);
	var other = [...new Set(layers.map((layer) => get_layer_composition(layer)))]
		.filter((value) => !values.includes(value));
	if (other.length > 0) {
		sections = [...sections, { title: 'Other', values: other }];
	}
	return sections.filter((section) => section.values.length > 0);
}

/**
 * @param {object} layer
 * @returns {string} composition, as it is shown
 */
export function get_layer_composition(layer) {
	if (layer.composition == null) {
		return is_group(layer) ? PASS_THROUGH : 'source-over';
	}
	return layer.composition;
}

/**
 * @param {object[]} layers
 * @returns {string|undefined} undefined if layers have different compositions
 */
export function get_shared_composition(layers) {
	var values = [...new Set(layers.map((layer) => get_layer_composition(layer)))];
	return values.length == 1 ? values[0] : undefined;
}

class Layer_composition_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_gui_class = new Base_gui_class();
	}

	composition() {
		//active layer and other selected layers
		var layers = app.Layers.get_selected_layers();
		if (app.Layers.warn_if_locked(layers)) {
			//preview changes layer
			return;
		}

		var sections = get_composition_sections(layers);
		var value = get_shared_composition(layers);
		if (value === undefined) {
			//different values: nothing is changed until other value is chosen
			sections = [{ title: null, values: [''] }, ...sections];
		}
		var titles = Object.assign({ '': '(Mixed)' }, COMPOSITION_TITLES);

		var initial = layers.map((layer) => layer.composition);
		var restore = () => layers.forEach((layer, index) => layer.composition = initial[index]);
		var redraw = () => {
			app.Layers.invalidate_render_cache();
			config.need_render = true;
			this.Base_gui_class.GUI_layers.render_layers();
		};

		var settings = {
			title: 'Composition',
			params: [
				{
					name: "composition", title: "Composition:", type: 'select', value: value ?? '',
					values: sections.flatMap((section) => section.values), sections: sections, titles: titles,
				},
			],
			on_change: function (params) {
				restore();
				if (params.composition !== '') {
					for (var layer of layers) {
						layer.composition = params.composition;
					}
				}
				redraw();
			},
			on_finish: function (params) {
				restore();
				var changed = params.composition === '' ? []
					: layers.filter((layer) => get_layer_composition(layer) !== params.composition);
				if (changed.length == 0) {
					redraw();
					return;
				}
				return app.State.do_action(
					new app.Actions.Bundle_action('change_composition', 'Change Composition',
						changed.map((layer) => new app.Actions.Update_layer_action(layer.id, {
							composition: params.composition
						})))
				);
			},
			on_cancel: function () {
				restore();
				redraw();
			},
		};
		this.POP.show(settings);
	}
}

export default Layer_composition_class;
