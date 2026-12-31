import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import Image_resize_class from './resize.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import { get_source_size } from './../../libs/layer-image.js';
import { scale_styles } from './../../libs/layer-styles.js';
import { upscale_canvas, run_with_progress } from './../../libs/ai/ai.js';

//limits of result: one side, and total count of pixels in one image
const MAX_SIZE = 16384;
const MAX_PIXELS = 100 * 1000 * 1000;

/**
 * Image > AI Upscale: enlarges images with AI model that restores details. It runs on this computer, see libs/ai/.
 * Other layers (text, shapes, masks) are enlarged like in Image > Resize.
 */
class Image_upscale_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.Resize = new Image_resize_class();
	}

	upscale() {
		this.POP.show({
			title: 'AI Upscale',
			params: [
				{ name: 'scale', title: 'Scale:', values: ['2x', '4x'], value: '2x' },
				{ name: 'layers', title: 'Layers:', values: ['All', 'Active'], value: 'All' },
				{
					title: 'Privacy:',
					html: '<span class="trn">Your image stays on this computer, it is not sent anywhere.</span>',
				},
			],
			on_finish: (params) => {
				return this.do_upscale(parseInt(params.scale), params.layers == 'All');
			},
		});
	}

	/**
	 * @param {int} scale 2 or 4
	 * @param {boolean} all true: whole document, false: only active layer (if document has no other layers, canvas is
	 *     enlarged too, otherwise only corner of result would be visible)
	 */
	async do_upscale(scale, all) {
		var layers = all ? config.layers.slice() : [config.layer];
		if (!all && (config.layer == null || config.layer.type != 'image' || !get_source_size(config.layer.link))) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		var ignore_locks = all;
		if (config.layers.length == 1) {
			all = true;
		}

		var images = layers.filter((layer) => layer.type == 'image' && get_source_size(layer.link));
		if (images.length == 0) {
			alertify.error('There are no image layers. Use Image > Resize.');
			return;
		}
		var sizes = images.map((layer) => get_source_size(layer.link));
		if (all) {
			sizes.push({ width: config.WIDTH, height: config.HEIGHT });
		}
		if (sizes.some((size) => Math.max(size.width, size.height) * scale > MAX_SIZE
			|| size.width * size.height * scale * scale > MAX_PIXELS)) {
			alertify.error('Image is too big to be enlarged this much.');
			return;
		}

		//any change made while models are running cancels the result
		var get_last_step = () => app.State.action_history[app.State.action_history_index - 1];
		var last_step = get_last_step();

		var total = sizes.slice(0, images.length).reduce((sum, size) => sum + size.width * size.height, 0);
		var canvases = await run_with_progress('Upscaling', async (options) => {
			var result = new Map();
			var done = 0;
			for (var i = 0; i < images.length; i++) {
				var pixels = sizes[i].width * sizes[i].height;
				var canvas = await upscale_canvas(images[i].link, scale, {
					signal: options.signal,
					on_progress: (progress) => options.on_progress(Object.assign({}, progress, {
						value: progress.stage == 'run' ? (done + pixels * progress.value) / total : progress.value,
					})),
				});
				result.set(images[i].id, canvas);
				done += pixels;
			}
			return result;
		});
		if (canvases === undefined) {
			return;
		}
		if (get_last_step() !== last_step) {
			alertify.error('Document was changed while processing, change was canceled.');
			return;
		}

		var actions = [];
		var resize_params = { width_percent: scale * 100, height_percent: scale * 100, layers: 'All' };
		var skips = 0;
		for (var layer of layers) {
			if (canvases.has(layer.id)) {
				actions.push(...this.get_image_actions(layer, canvases.get(layer.id), scale, all));
			}
			else {
				try {
					actions.push(...await this.Resize.resize_layer(layer, resize_params));
				}
				catch (error) {
					skips++;
					continue;
				}
			}
			if (all && layer.styles) {
				actions.push(new app.Actions.Update_layer_action(layer.id, { styles: scale_styles(layer.styles, scale) }));
			}
		}
		if (skips > 0) {
			alertify.error(skips + ' layer(s) were skipped.');
		}
		if (all) {
			actions.push(...this.Resize.resize_gui(resize_params));
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('upscale', 'AI Upscale', actions),
			{ ignore_locks: ignore_locks }
		);
	}

	/**
	 * returns actions that replace image of layer with enlarged one, together with its mask
	 */
	get_image_actions(layer, canvas, scale, move) {
		var mask_action = this.Base_layers.get_mask_transform_action(layer, canvas.width, canvas.height, (ctx, mask) => {
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
		});
		return [
			new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
			...(mask_action ? [mask_action] : []),
			new app.Actions.Update_layer_action(layer.id, {
				x: move ? layer.x * scale : layer.x,
				y: move ? layer.y * scale : layer.y,
				width: layer.width * scale,
				height: layer.height * scale,
				width_original: canvas.width,
				height_original: canvas.height,
			}),
		];
	}

}

export default Image_upscale_class;
