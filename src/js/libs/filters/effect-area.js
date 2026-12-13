/**
 * Area of layer that effects process: selected part, or whole layer if nothing is selected (also its pixels outside of
 * document, so they do not show without effect when layer is moved). Only these pixels are computed and changed.
 *
 * Effects with ImageFilters functions run in workers (apply_filter_to_layer() in filters.js), all others use
 * apply_effect_to_layer() or apply_pixel_effect_to_layer().
 */
import app from './../../app.js';
import config from './../../config.js';
import { create_canvas } from './../layer-image.js';

/**
 * returns part of rect inside of width x height, in whole pixels, or null if empty
 */
export function clip_rect(rect, width, height) {
	var x = Math.max(0, Math.floor(rect.x));
	var y = Math.max(0, Math.floor(rect.y));
	var right = Math.min(width, Math.ceil(rect.x + rect.width));
	var bottom = Math.min(height, Math.ceil(rect.y + rect.height));
	if (!(right > x && bottom > y))
		return null;
	return { x: x, y: y, width: right - x, height: bottom - y };
}

/**
 * returns area of layer that effect must process
 *
 * @param {object} layer
 * @param {int} width layer pixels size
 * @param {int} height
 * @returns {object|null} {x, y, width, height} in layer pixels, null if selection does not cover layer
 */
export function get_effect_area(layer, width, height) {
	var selection = app.Selection.get_layer_selection(layer, width, height);
	if (selection != null)
		return selection.rect;
	return { x: 0, y: 0, width: width, height: height };
}

/**
 * returns canvas with part of source
 *
 * @param {CanvasImageSource} source
 * @param {object} rect {x, y, width, height}
 * @param {object} [context_options]
 */
function copy_rect(source, rect, context_options) {
	var canvas = create_canvas(rect.width, rect.height);
	canvas.getContext('2d', context_options).drawImage(source, rect.x, rect.y, rect.width, rect.height,
		0, 0, rect.width, rect.height);
	return canvas;
}

/**
 * returns copy of active layer pixels that effect will process, e.g. to calculate default settings
 *
 * @returns {HTMLCanvasElement}
 */
export function get_effect_canvas() {
	var layer = app.Layers.get_pixel_layer();
	var width = layer.width_original;
	var height = layer.height_original;
	var area = get_effect_area(layer, width, height) || { x: 0, y: 0, width: width, height: height };
	return copy_rect(app.Layers.get_pixel_source(layer), area, { willReadFrequently: true });
}

/**
 * saves effect result of area, other pixels of layer do not change
 *
 * @param {object} layer
 * @param {CanvasImageSource} source pixels before effect, of whole layer
 * @param {HTMLCanvasElement} result
 * @param {object} result_rect place of result in layer
 * @param {object} area part of result that is used
 * @param {object|null} changed_rect place of changed pixels if known, otherwise whole area
 * @param {string} description name of history step
 * @returns {Promise}
 */
export function save_effect_area(layer, source, result, result_rect, area, changed_rect, description) {
	layer = app.Layers.get_pixel_layer(layer);
	var width = layer.width_original;
	var height = layer.height_original;
	var canvas = result;
	if (area.width != width || area.height != height || result.width != width || result.height != height) {
		canvas = create_canvas(width, height);
		var ctx = canvas.getContext('2d');
		if (!app.Selection.has_selection()) {
			//with selection, action itself takes other pixels from layer
			ctx.drawImage(source, 0, 0);
			ctx.clearRect(area.x, area.y, area.width, area.height);
		}
		ctx.drawImage(result, area.x - result_rect.x, area.y - result_rect.y, area.width, area.height,
			area.x, area.y, area.width, area.height);
		changed_rect = changed_rect || area;
	}
	return app.State.do_action(
		new app.Actions.Update_layer_image_action(canvas, layer.id, changed_rect, {
			target: app.Layers.is_mask_edit(layer) ? 'gray' : 'link',
			description: description,
		})
	);
}

/**
 * applies effect to active layer (pixels, or mask if it is edited): only to selected part of it.
 *
 * @param {function(HTMLCanvasElement, object): HTMLCanvasElement} change gets copy of pixels that it can change, and
 *     its place: {x, y, width, height}, where x, y is position of canvas in layer and width, height is size of whole
 *     layer. Effects that depend on position (gradients, centers, sizes in %) must use it. Returns canvas of same size.
 * @param {object} options
 * @param {string} options.description name of history step
 * @param {int|function(object, object): object} [options.margin] how far effect reads neighbour pixels, or
 *     function(area, {width, height}) that returns rectangle of all pixels needed for area
 * @param {object} [options.context] options of 2d context of canvas
 * @returns {Promise|undefined} undefined if selection does not cover layer
 */
export function apply_effect_to_layer(change, options) {
	var layer = app.Layers.get_pixel_layer();
	var size = { width: layer.width_original, height: layer.height_original };
	var area = get_effect_area(layer, size.width, size.height);
	if (area == null)
		return;

	var needed;
	if (typeof options.margin == 'function') {
		needed = options.margin(area, size);
	}
	else {
		var margin = options.margin || 0;
		needed = {
			x: area.x - margin,
			y: area.y - margin,
			width: area.width + margin * 2,
			height: area.height + margin * 2,
		};
	}
	needed = clip_rect(needed, size.width, size.height);

	var source = app.Layers.get_pixel_source(layer);
	var canvas = copy_rect(source, needed, options.context);
	var result = change(canvas, { x: needed.x, y: needed.y, width: size.width, height: size.height });
	if (result !== canvas) {
		//result can be shared WebGL canvas, its pixels are available only now
		var ctx = canvas.getContext('2d');
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(result, 0, 0);
	}
	return save_effect_area(layer, source, canvas, needed, area, null, options.description);
}

/**
 * same as apply_effect_to_layer(), for effects that change ImageData
 *
 * @param {function(ImageData, object): ImageData} change
 * @param {object} options
 */
export function apply_pixel_effect_to_layer(change, options) {
	return apply_effect_to_layer(function (canvas, place) {
		var ctx = canvas.getContext('2d');
		var data = change(ctx.getImageData(0, 0, canvas.width, canvas.height), place);
		ctx.putImageData(data, 0, 0);
		return canvas;
	}, Object.assign({ context: { willReadFrequently: true } }, options));
}

/**
 * place of canvas that contains whole layer, see apply_effect_to_layer()
 */
export function whole_place(canvas) {
	return { x: 0, y: 0, width: canvas.width, height: canvas.height };
}
