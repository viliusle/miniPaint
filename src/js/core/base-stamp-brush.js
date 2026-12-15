/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './base-brush.js';
import { get_dabs_rect } from './../libs/retouch.js';
import { Dab_walker, draw_dab } from './../libs/brush-engine.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base class for brushes that need only the shape of stroke, not pixels under it (erase, clone). Everything is drawn
 * with canvas, so it is fast on big layers. Works on moved, resized and rotated layers, also on layer mask.
 *
 * Shape of stroke is painted into separate canvas, then changed part of layer is drawn again from original pixels, so
 * opacity applies to whole stroke. Tool must have "size" and "hardness" attributes and this method:
 * - compose(ctx, rect, stroke) - ctx has original pixels, changes rect (layer pixels) using shape stroke.shape
 */
class Base_stamp_brush_class extends Base_brush_class {

	constructor(ctx, name, title) {
		super();
		this.ctx = ctx;
		this.name = name;
		this.title = title;
		this.stroke = null;
	}

	create_canvas(width, height) {
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		return canvas;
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
		var preview = this.create_canvas(width, height);
		preview.getContext('2d').drawImage(source, 0, 0);

		this.stroke = {
			layer: layer,
			params: params,
			target: app.Layers.is_mask_edit(layer) ? 'gray' : 'link',
			width: width,
			height: height,
			//document -> layer pixels
			matrix: app.Selection.get_layer_matrix(layer).invertSelf(),
			scale_x: width / Math.abs(layer.width),
			scale_y: height / Math.abs(layer.height),
			walker: new Dab_walker((params.spacing || 10) / 100, 0.5),
			source: source,
			shape: this.create_canvas(width, height),
			preview: preview,
			changed: null,
		};
		this.stroke.shape.getContext('2d').setTransform(this.stroke.matrix);
		this.draw_points([point]);
		layer.link_canvas = preview;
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

		if (stroke.changed != null && app.Layers.get_layer(stroke.layer.id) != null) {
			app.State.do_action(
				new app.Actions.Bundle_action(this.name + '_tool', this.title, [
					new app.Actions.Update_layer_image_action(stroke.preview, stroke.layer.id, stroke.changed,
						{ target: stroke.target })
				])
			);
		}

		//decrease memory
		stroke.shape.width = 1;
		stroke.shape.height = 1;
	}

	/**
	 * adds one brush mark to the shape, ctx is in document coordinates
	 */
	draw_mark(ctx, dab, stroke) {
		draw_dab(ctx, dab, stroke.params.hardness / 100, '#ffffff');
	}

	draw_points(points) {
		var stroke = this.stroke;
		var shape_ctx = stroke.shape.getContext('2d');
		var areas = [];
		for (var point of points) {
			for (var dab of stroke.walker.add(point)) {
				this.draw_mark(shape_ctx, dab, stroke);
				var position = stroke.matrix.transformPoint(new DOMPoint(dab.x, dab.y));
				//square mark on rotated layer needs more space
				var radius = dab.size * 0.75 + 2;
				areas.push({ x: position.x, y: position.y, rx: radius * stroke.scale_x + 1, ry: radius * stroke.scale_y + 1 });
			}
		}
		var rect = get_dabs_rect(areas, stroke.width, stroke.height);
		if (rect == null) {
			return;
		}

		var ctx = stroke.preview.getContext('2d');
		var area = [rect.x, rect.y, rect.width, rect.height];
		ctx.save();
		ctx.clearRect(...area);
		ctx.drawImage(stroke.source, ...area, ...area);
		this.compose(ctx, rect, stroke);
		ctx.restore();

		var old = stroke.changed || rect;
		var x = Math.min(old.x, rect.x);
		var y = Math.min(old.y, rect.y);
		stroke.changed = {
			x: x,
			y: y,
			width: Math.max(old.x + old.width, rect.x + rect.width) - x,
			height: Math.max(old.y + old.height, rect.y + rect.height) - y,
		};
		config.need_render = true;
	}

}

export default Base_stamp_brush_class;
