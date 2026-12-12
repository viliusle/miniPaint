/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './base-tools.js';
import Base_layers_class from './base-layers.js';
import { get_dabs_rect } from './../libs/retouch.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base class for brushes that change existing pixels of layer, or of layer mask if it is edited (dodge, burn, smudge).
 *
 * Stroke is a row of round brush marks ("dabs") at equal distances, so result does not depend on mouse speed. Works on
 * moved, resized and rotated layers. Tool must have "size" attribute and these methods:
 * - start_stroke(e, stroke) - prepares own data of stroke
 * - paint(pixels, rect, dabs, stroke) - changes pixels (RGBA array) of rect (layer pixels), that contains all dabs
 */
class Base_pixel_brush_class extends Base_tools_class {

	constructor(ctx, name, title) {
		super();
		this.Base_layers = new Base_layers_class();
		this.ctx = ctx;
		this.name = name;
		this.title = title;
		this.stroke = null;
		//distance between dabs, part of brush size
		this.spacing = 0.1;
		//true: dab changes result of previous dabs. False: paint() always gets pixels from before the stroke.
		this.accumulate = true;
	}

	load() {
		this.default_events();
	}

	default_dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);

		//mouse cursor
		var mouse = this.get_mouse_info(event);
		this.show_mouse_cursor(mouse.x, mouse.y, this.getParams().size, 'circle');
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var layer = config.layer;
		var params = this.getParams();
		var width = layer.width_original;
		var height = layer.height_original;
		var source = app.Layers.get_pixel_source(layer);
		//document -> layer pixels
		var matrix = app.Selection.get_layer_matrix(layer).invertSelf();
		var size = Math.max(1, params.size);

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
			matrix: matrix,
			rx: Math.max(1, size / 2 * width / Math.abs(layer.width)),
			ry: Math.max(1, size / 2 * height / Math.abs(layer.height)),
			spacing: Math.max(1, size * this.spacing),
			last: { x: mouse.x, y: mouse.y },
			pixels: pixels,
			pixels_ctx: pixels_ctx,
			preview: preview,
			changed: false,
		};
		this.start_stroke(e, this.stroke);
		this.draw_dabs([this.stroke.last]);

		layer.link_canvas = preview;
		config.need_render = true;
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.stroke == null || mouse.is_drag == false || mouse.click_valid == false) {
			return;
		}

		//dabs from last dab to mouse
		var stroke = this.stroke;
		var dx = mouse.x - stroke.last.x;
		var dy = mouse.y - stroke.last.y;
		var count = Math.floor(Math.hypot(dx, dy) / stroke.spacing);
		if (count == 0) {
			return;
		}
		var step = stroke.spacing / Math.hypot(dx, dy);
		var points = [];
		for (var i = 1; i <= count; i++) {
			points.push({ x: stroke.last.x + dx * step * i, y: stroke.last.y + dy * step * i });
		}
		stroke.last = points[points.length - 1];
		this.draw_dabs(points);
		config.need_render = true;
	}

	mouseup(e) {
		var stroke = this.stroke;
		if (stroke == null) {
			return;
		}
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
	 * @param {object[]} points {x, y} in document
	 */
	draw_dabs(points) {
		var stroke = this.stroke;
		var dabs = points.map((point) => {
			var position = stroke.matrix.transformPoint(new DOMPoint(point.x, point.y));
			return { x: position.x, y: position.y, rx: stroke.rx, ry: stroke.ry };
		});
		var rect = get_dabs_rect(dabs, stroke.width, stroke.height);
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
	}

}

export default Base_pixel_brush_class;
