/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './base-brush.js';
import { get_dabs_rect } from './../libs/retouch.js';
import { Dab_walker } from './../libs/brush-engine.js';
import {
	can_expand_layer, is_over_edge, expand_stroke, show_expanded, add_content, restore_layer, get_expand_actions,
} from './brush-layer-expand.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Base class for brushes that change existing pixels of layer, or of layer mask if it is edited (dodge, burn, smudge,
 * blur, sharpen, desaturate, bulge / pinch).
 *
 * Stroke is a row of round brush marks ("dabs") at equal distances, so result does not depend on mouse speed. Works on
 * moved, resized and rotated layers. Tool must have "size" attribute and these methods:
 * - init_stroke(e, stroke) - prepares own data of stroke, sets stroke.margin (pixels around dabs that paint() reads)
 *   and stroke.change_margin (pixels around dabs that paint() changes), if needed
 * - paint(pixels, rect, dabs, stroke) - changes pixels (RGBA array) of rect (layer pixels), that contains all dabs
 *
 * With this.expand_layer = true, layer pixels grow when stroke (with margin) goes over edge of layer, for tools that
 * move pixels (see brush-layer-expand.js). Layer grows only to pixels that are not transparent. Tool is notified with on_expand(dx, dy, stroke): layer pixels moved by dx, dy.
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
		//true: layer grows when stroke goes over its edge
		this.expand_layer = false;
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
			change_margin: 0, //pixels around dabs that paint() can change
			walker: new Dab_walker(this.spacing, 1),
			pixels: pixels,
			pixels_ctx: pixels_ctx,
			preview: preview,
			changed: null, //rect of changed layer pixels
			//null: layer can not grow, false: not grown yet, object: temporary enlarged layer
			expand: this.expand_layer === true && can_expand_layer(layer) ? false : null,
		};
		this.init_stroke(e, this.stroke);
		layer.link_canvas = preview; //enlarged layer shows other canvas
		this.draw_points([point]);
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
		if (stroke.expand) {
			restore_layer(stroke);
		}
		config.need_render = true;

		if (stroke.changed != null && app.Layers.get_layer(stroke.layer.id) != null) {
			var actions = stroke.expand
				? get_expand_actions(stroke)
				: [new app.Actions.Update_layer_image_action(stroke.preview, stroke.layer.id, null, { target: stroke.target })];
			app.State.do_action(
				new app.Actions.Bundle_action(this.name + '_tool', this.title, actions)
			);
		}
		if (stroke.expand) {
			stroke.preview.width = 1;
			stroke.preview.height = 1;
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
		if (stroke.expand === false && is_over_edge(stroke, dabs.map((dab) =>
			({ x: dab.x, y: dab.y, rx: dab.rx + stroke.margin, ry: dab.ry + stroke.margin })))) {
			this.expand_stroke(stroke, dabs);
		}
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

		//pixels change only under dabs (and change_margin), margin is only read
		var dabs_rect = get_dabs_rect(dabs, stroke.width, stroke.height, stroke.change_margin) || rect;
		var old = stroke.changed || dabs_rect;
		var x = Math.min(old.x, dabs_rect.x);
		var y = Math.min(old.y, dabs_rect.y);
		stroke.changed = {
			x: x,
			y: y,
			width: Math.max(old.x + old.width, dabs_rect.x + dabs_rect.width) - x,
			height: Math.max(old.y + old.height, dabs_rect.y + dabs_rect.height) - y,
		};
		if (stroke.expand) {
			add_content(stroke, image_data.data, rect, dabs_rect);
			show_expanded(stroke, rect);
		}
		config.need_render = true;
	}

	/**
	 * enlarges layer to whole document, dabs (layer pixels) are moved with layer pixels
	 */
	expand_stroke(stroke, dabs) {
		expand_stroke(stroke, (grow, dx, dy) => {
			var pixels = grow(stroke.pixels, { willReadFrequently: true });
			stroke.pixels.width = 1;
			stroke.pixels.height = 1;
			stroke.pixels = pixels;
			stroke.pixels_ctx = pixels.getContext('2d', { willReadFrequently: true });
			stroke.preview = grow(stroke.preview);
			for (var dab of dabs) {
				dab.x += dx;
				dab.y += dy;
			}
			this.on_expand(dx, dy, stroke);
		}, true);
	}

	/**
	 * layer pixels were moved by dx, dy, because layer was enlarged
	 */
	on_expand(dx, dy, stroke) {}

}

export default Base_pixel_brush_class;
