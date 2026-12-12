import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import { create_mask, mask_from_alpha, invert_mask, apply_mask } from './../../libs/layer-mask.js';

//adjustment layer without mask
export const NO_POSITION = { x: null, y: null, width: null, height: null, width_original: null,
	height_original: null, rotate: null };

/**
 * Layer > Mask: layer masks of image and adjustment layers. Mask is alpha canvas in layer pixel space (layer.mask), see
 * libs/layer-mask.js. When mask is edited (Layers.is_mask_edit()), tools and effects change mask instead of pixels:
 * paint black to hide, white to show.
 */
class Layer_mask_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * returns active layer if it can have mask, shows error otherwise
	 *
	 * @param {boolean} need_mask layer must already have mask
	 * @returns {object|null}
	 */
	get_layer(need_mask) {
		var layer = config.layer;
		if (!this.Base_layers.can_have_mask(layer)) {
			alertify.error('Layer mask can be used only on image or adjustment layer. Convert layer to raster first.');
			return null;
		}
		if (need_mask && layer.mask == null) {
			alertify.error('Layer has no mask.');
			return null;
		}
		if (!need_mask && layer.mask != null) {
			alertify.error('Layer already has a mask.');
			return null;
		}
		return layer;
	}

	/**
	 * adds mask that shows whole layer, or only selected area if something is selected
	 */
	add() {
		return this.add_mask(false);
	}

	/**
	 * adds mask that hides whole layer, or only selected area if something is selected
	 */
	add_hidden() {
		return this.add_mask(true);
	}

	add_mask(hide) {
		var layer = this.get_layer(false);
		if (layer == null) {
			return;
		}
		var result = this.create_layer_mask(layer, hide);
		var actions = [
			new app.Actions.Update_layer_action(layer.id, result.settings),
			...(result.from_selection ? [new app.Actions.Set_selection_mask_action(null)] : []),
		];

		var layer_id = layer.id;
		return app.State.do_action(
			new app.Actions.Bundle_action('add_layer_mask', 'Add Layer Mask', actions)
		).then(() => {
			//new mask is edited, like in Photoshop
			this.Base_layers.set_mask_edit(layer_id, true);
		});
	}

	/**
	 * creates mask from selection, or mask that shows or hides everything. Mask of adjustment layer has document
	 * size, other adjustment layer settings (position) describe only the mask.
	 *
	 * @param {object} layer
	 * @param {boolean} hide
	 * @returns {{settings: object, from_selection: boolean}} settings: layer properties to set
	 */
	create_layer_mask(layer, hide) {
		var settings = { mask: null, mask_enabled: true };
		if (this.Base_layers.is_adjustment(layer)) {
			Object.assign(settings, { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT,
				width_original: config.WIDTH, height_original: config.HEIGHT, rotate: 0 });
			layer = Object.assign({}, layer, settings);
		}
		var width = layer.width_original || layer.width;
		var height = layer.height_original || layer.height;
		var selection = app.Selection.get_layer_mask(layer);
		if (selection != null) {
			//like Photoshop: mask from selection, then selection is cleared
			settings.mask = mask_from_alpha(selection, width, height, hide);
		}
		else {
			settings.mask = create_mask(width, height, hide ? 0 : 255);
		}
		return { settings: settings, from_selection: selection != null };
	}

	/**
	 * removes mask without applying it
	 */
	delete() {
		var layer = this.get_layer(true);
		if (layer == null) {
			return;
		}
		var settings = { mask: null, mask_enabled: true };
		if (this.Base_layers.is_adjustment(layer)) {
			//position is used only by mask
			Object.assign(settings, NO_POSITION);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('delete_layer_mask', 'Delete Layer Mask', [
				new app.Actions.Update_layer_action(layer.id, settings),
			])
		);
	}

	/**
	 * multiplies layer pixels by mask, then removes mask
	 */
	apply() {
		var layer = this.get_layer(true);
		if (layer == null) {
			return;
		}
		if (this.Base_layers.is_adjustment(layer)) {
			alertify.error('Mask can not be applied to adjustment layer.');
			return;
		}
		var actions = [];
		if (layer.mask_enabled !== false) {
			var canvas = apply_mask(layer.link, layer.mask);
			actions.push(
				new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' })
			);
		}
		actions.push(new app.Actions.Update_layer_action(layer.id, { mask: null, mask_enabled: true }));
		return app.State.do_action(
			new app.Actions.Bundle_action('apply_layer_mask', 'Apply Layer Mask', actions)
		);
	}

	/**
	 * disables or enables mask
	 */
	toggle_enabled() {
		var layer = this.get_layer(true);
		if (layer == null) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('toggle_layer_mask', 'Toggle Layer Mask', [
				new app.Actions.Update_layer_action(layer.id, { mask_enabled: layer.mask_enabled === false }),
			])
		);
	}

	/**
	 * inverts mask (inside selection, if something is selected)
	 */
	invert() {
		var layer = this.get_layer(true);
		if (layer == null) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('invert_layer_mask', 'Invert Layer Mask', [
				new app.Actions.Update_layer_image_action(invert_mask(layer.mask), layer.id, null, { target: 'mask' }),
			])
		);
	}

	/**
	 * switches between editing mask and editing layer pixels
	 */
	edit() {
		var layer = this.get_layer(true);
		if (layer == null) {
			return;
		}
		this.Base_layers.set_mask_edit(layer.id, !this.Base_layers.is_mask_edit(layer));
	}

}

export default Layer_mask_class;
