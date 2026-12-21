/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './base-brush.js';
import { get_dabs_rect } from './../libs/retouch.js';
import { Dab_walker, draw_dab } from './../libs/brush-engine.js';
import {
	can_expand_layer, is_over_edge, expand_stroke, show_expanded, restore_layer, get_expand_actions,
} from './brush-layer-expand.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base class for brushes that need only the shape of stroke, not pixels under it (erase, clone). Everything is drawn
 * with canvas, so it is fast on big layers. Works on moved, resized and rotated layers, also on layer mask.
 *
 * Shape of stroke is painted into separate canvas, then changed part of layer is drawn again from original pixels, so
 * opacity applies to whole stroke. Tool must have "size" and "hardness" attributes and this method:
 * - compose(ctx, rect, stroke) - ctx has original pixels, changes rect (layer pixels) using shape stroke.shape
 *
 * With this.expand_layer = true, layer pixels grow when stroke goes over edge of layer (see brush-layer-expand.js).
 * Tool is notified with on_expand(dx, dy, stroke): layer pixels moved by dx, dy in preview.
 */
class Base_stamp_brush_class extends Base_brush_class {

	constructor(ctx, name, title) {
		super();
		this.ctx = ctx;
		this.name = name;
		this.title = title;
		this.stroke = null;
		this.expand_layer = false;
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
			//null: layer can not grow, false: not grown yet, object: temporary enlarged layer
			expand: this.can_expand(layer) ? false : null,
		};
		this.stroke.shape.getContext('2d').setTransform(this.stroke.matrix);
		layer.link_canvas = this.stroke.preview; //enlarged layer shows other canvas
		this.draw_points([point]);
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
		if (stroke.expand) {
			restore_layer(stroke);
		}
		config.need_render = true;

		if (stroke.changed != null && app.Layers.get_layer(stroke.layer.id) != null) {
			var actions = stroke.expand
				? get_expand_actions(stroke)
				: [new app.Actions.Update_layer_image_action(stroke.preview, stroke.layer.id, stroke.changed,
					{ target: stroke.target })];
			app.State.do_action(
				new app.Actions.Bundle_action(this.name + '_tool', this.title, actions)
			);
		}
		if (stroke.expand) {
			stroke.preview.width = 1;
			stroke.preview.height = 1;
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
		var dabs = [];
		for (var point of points) {
			dabs.push(...stroke.walker.add(point));
		}
		var get_areas = () => dabs.map((dab) => {
			var position = stroke.matrix.transformPoint(new DOMPoint(dab.x, dab.y));
			//square mark on rotated layer needs more space
			var radius = dab.size * 0.75 + 2;
			return { x: position.x, y: position.y, rx: radius * stroke.scale_x + 1, ry: radius * stroke.scale_y + 1 };
		});
		var areas = get_areas();
		if (stroke.expand === false && is_over_edge(stroke, areas)) {
			this.expand_stroke(stroke);
			areas = get_areas();
		}
		var shape_ctx = stroke.shape.getContext('2d');
		for (var dab of dabs) {
			this.draw_mark(shape_ctx, dab, stroke);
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
		if (stroke.expand) {
			show_expanded(stroke, rect);
		}
		config.need_render = true;
	}

	/**
	 * true if pixels of layer can grow with stroke
	 */
	can_expand(layer) {
		return this.expand_layer === true && can_expand_layer(layer);
	}

	expand_stroke(stroke) {
		expand_stroke(stroke, (grow, dx, dy) => {
			var shape = grow(stroke.shape);
			stroke.shape.width = 1;
			stroke.shape.height = 1;
			stroke.shape = shape;
			stroke.shape.getContext('2d').setTransform(stroke.matrix);
			stroke.source = grow(stroke.source);
			stroke.preview = grow(stroke.preview);
			this.on_expand(dx, dy, stroke);
		});
	}

	/**
	 * layer pixels were moved by dx, dy in stroke.preview, because layer was enlarged
	 */
	on_expand(dx, dy, stroke) {}

}

export default Base_stamp_brush_class;
