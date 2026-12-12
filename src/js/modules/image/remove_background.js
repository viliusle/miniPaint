import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import { create_canvas, get_source_size } from './../../libs/layer-image.js';
import { create_mask, apply_mask } from './../../libs/layer-mask.js';
import { get_model, get_subject_mask, needs_download, run_with_progress } from './../../libs/ai/ai.js';

/**
 * Image > Remove Background and Select > Subject: main subject of active image layer is found with AI model, which runs
 * on this computer, see libs/ai/.
 */
class Image_removeBackground_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * hides background of active layer with layer mask, pixels are not changed
	 */
	remove_background() {
		return this.start((layer) => this.hide_background(layer));
	}

	/**
	 * replaces selection with main subject of active layer
	 */
	select_subject() {
		return this.start((layer) => this.make_selection(layer));
	}

	/**
	 * checks layer, and asks before the first download of model
	 *
	 * @param {function} callback async function(layer)
	 */
	async start(callback) {
		var layer = config.layer;
		if (layer == null || layer.type != 'image' || !get_source_size(layer.link)) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (!await needs_download('background')) {
			return callback(layer);
		}

		var model = get_model('background');
		this.POP.show({
			title: 'AI Model',
			params: [
				{
					title: 'Download:',
					html: '<span class="trn">This feature needs AI model, it will be downloaded only once.</span><br />'
						+ Math.round(model.size / 1000 / 1000) + ' MB, ' + model.host,
				},
				{
					title: 'Privacy:',
					html: '<span class="trn">Your image stays on this computer, it is not sent anywhere.</span>',
				},
			],
			on_finish: () => {
				callback(layer);
			},
		});
	}

	/**
	 * finds subject of layer
	 *
	 * @param {object} layer
	 * @param {string} title
	 * @returns {Promise<HTMLCanvasElement|null>} mask in pixel space of layer, null if it can not be used
	 */
	async find_subject(layer, title) {
		var link = layer.link;
		var layer_mask = layer.mask;
		var mask = await run_with_progress(title, (options) => get_subject_mask(link, options));
		if (mask === undefined) {
			//failed or canceled
			return null;
		}
		if (mask === null) {
			alertify.error('Subject was not found.');
			return null;
		}
		var current = this.Base_layers.get_layer(layer.id);
		if (current !== layer || layer.link !== link || layer.mask !== layer_mask) {
			alertify.error('Layer was changed while processing, change was canceled.');
			return null;
		}
		return mask;
	}

	async hide_background(layer) {
		var mask = await this.find_subject(layer, 'Removing background');
		if (mask == null) {
			return;
		}

		//what is hidden already stays hidden, and only selected area changes
		var width = mask.width;
		var height = mask.height;
		var old_mask = layer.mask || create_mask(width, height, 255);
		mask = apply_mask(old_mask, mask);
		var selected = app.Selection.apply_to_layer_image(layer, old_mask, mask, width, height);
		if (selected != null) {
			if (selected.rect == null) {
				alertify.error('Selection does not cover the layer.');
				return;
			}
			mask = selected.canvas;
		}

		var actions = [];
		if (layer.mask == null) {
			actions.push(new app.Actions.Update_layer_action(layer.id, { mask: mask, mask_enabled: true }));
		}
		else {
			actions.push(new app.Actions.Update_layer_image_action(mask, layer.id, null, { selection: false, target: 'mask' }));
			if (layer.mask_enabled === false) {
				actions.push(new app.Actions.Update_layer_action(layer.id, { mask_enabled: true }));
			}
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('remove_background', 'Remove Background', actions)
		);
	}

	async make_selection(layer) {
		var mask = await this.find_subject(layer, 'Selecting subject');
		if (mask == null) {
			return;
		}
		var canvas = create_canvas(config.WIDTH, config.HEIGHT);
		this.Base_layers.draw_layer_source(canvas.getContext('2d'), layer, mask);
		var selection = app.Selection.Mask.from_canvas(canvas, 0, 0, config.WIDTH, config.HEIGHT);
		if (selection == null) {
			alertify.error('Subject was not found.');
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('select_subject', 'Select Subject', [
				new app.Actions.Set_selection_mask_action(selection),
			])
		);
	}

}

export default Image_removeBackground_class;
