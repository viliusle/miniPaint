/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './base-brush.js';
import { get_dabs_rect } from './../libs/retouch.js';
import { Dab_walker } from './../libs/brush-engine.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base class for brushes that change existing pixels of layer, or of layer mask if it is edited (dodge, burn, smudge,
 * blur, sharpen, desaturate, bulge / pinch).
 *
 * Stroke is a row of round brush marks ("dabs") at equal distances, so result does not depend on mouse speed. Works on
 * moved, resized and rotated layers. Tool must have "size" attribute and these methods:
 * - init_stroke(e, stroke) - prepares own data of stroke
 * - paint(pixels, rect, dabs, stroke) - changes pixels (RGBA array) of rect (layer pixels), that contains all dabs
 */
class Base_pixel_brush_class extends Base_brush_class {

	constructor(ctx, name, title) {
		super();
		this.ctx = ctx;
		this.name = name;
		this.title = title;
		this.stroke = null;
		//distance between dabs, part of brush size
		this.spacing = 0.1;
		//true: dab changes result of previous dabs. False: paint() always gets pixels from before the stroke.
		this.accumulate = true;
	}

	stroke_start(e, point, input) {
		if (app.Layers.warn_if_locked()) {
			return false;
		}
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return false;
		}

		var layer = app.Layers.get_pixel_layer();
		var params = input.params;
		var width = layer.width_original;
		var height = layer.height_original;
		var source = app.Layers.get_pixel_source(layer);
		var scale_x = width / Math.abs(layer.width);
		var scale_y = height / Math.abs(layer.height);
		var max_size = Math.max(1, this.get_max_size(params));

		//pixels are read from canvas in normal memory, preview is on GPU and gets only changed parts
		var pixels = document.createElement('canvas');
		pixels.width = width;
		pixels.height = height;
		var pixels_ctx = pixels.getContext('2d', { willReadFrequently: true });
		pixels_ctx.drawImage(source, 0, 0);
		var preview = document.createElement('canvas');
		preview.width = width;
		preview.height = height;
		preview.getContext('2d').drawImage(source, 0, 0);

		this.stroke = {
			layer: layer,
			params: params,
			target: app.Layers.is_mask_edit(layer) ? 'gray' : 'link',
			width: width,
			height: height,
			//document -> layer pixels
			matrix: app.Selection.get_layer_matrix(layer).invertSelf(),
			scale_x: scale_x,
			scale_y: scale_y,
			//biggest possible dab
			max_rx: Math.max(1, max_size / 2 * scale_x),
			max_ry: Math.max(1, max_size / 2 * scale_y),
			margin: 0, //pixels around dabs that paint() needs
			walker: new Dab_walker(this.spacing, 1),
			pixels: pixels,
			pixels_ctx: pixels_ctx,
			preview: preview,
			changed: false,
		};
		this.init_stroke(e, this.stroke);
		this.draw_points([point]);
		layer.link_canvas = preview;
		config.need_render = true;
	}

	stroke_move(e, points) {
		this.draw_points(points);
	}

	stroke_end() {
		var stroke = this.stroke;
		this.stroke = null;
		if (stroke.layer.link_canvas === stroke.preview) {
			delete stroke.layer.link_canvas;
		}
		config.need_render = true;

		if (stroke.changed && app.Layers.get_layer(stroke.layer.id) != null) {
			app.State.do_action(
				new app.Actions.Bundle_action(this.name + '_tool', this.title, [
					new app.Actions.Update_layer_image_action(stroke.preview, stroke.layer.id, null, { target: stroke.target })
				])
			);
		}

		//decrease memory
		stroke.pixels.width = 1;
		stroke.pixels.height = 1;
	}

	/**
	 * @param {object[]} points {x, y, size} in document
	 */
	draw_points(points) {
		var stroke = this.stroke;
		var dabs = [];
		for (var point of points) {
			for (var dab of stroke.walker.add(point)) {
				var position = stroke.matrix.transformPoint(new DOMPoint(dab.x, dab.y));
				dabs.push({
					x: position.x,
					y: position.y,
					rx: Math.max(1, dab.size / 2 * stroke.scale_x),
					ry: Math.max(1, dab.size / 2 * stroke.scale_y),
					size: dab.size,
					distance: dab.distance,
				});
			}
		}
		this.draw_dabs(dabs);
	}

	/**
	 * @param {object[]} dabs in layer pixels
	 */
	draw_dabs(dabs) {
		var stroke = this.stroke;
		var rect = get_dabs_rect(dabs, stroke.width, stroke.height, stroke.margin);
		if (rect == null) {
			return;
		}
		var image_data = stroke.pixels_ctx.getImageData(rect.x, rect.y, rect.width, rect.height);
		this.paint(image_data.data, rect, dabs, stroke);
		if (this.accumulate) {
			stroke.pixels_ctx.putImageData(image_data, rect.x, rect.y);
		}
		stroke.preview.getContext('2d').putImageData(image_data, rect.x, rect.y);
		stroke.changed = true;
		config.need_render = true;
	}

}

export default Base_pixel_brush_class;
