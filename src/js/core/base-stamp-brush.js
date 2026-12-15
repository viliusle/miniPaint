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
 *
 * With this.expand_layer = true, layer pixels grow when stroke goes over edge of layer (up to document edges). While
 * painting, layer is temporarily enlarged to whole document (stroke.expand), on stroke end it gets only needed size.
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
		this.draw_points([point]);
		layer.link_canvas = this.stroke.preview; //first points may have enlarged it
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
			this.restore_layer(stroke);
		}
		config.need_render = true;

		if (stroke.changed != null && app.Layers.get_layer(stroke.layer.id) != null) {
			var actions = stroke.expand
				? this.get_expand_actions(stroke)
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
		if (stroke.expand === false && areas.some((area) => area.x - area.rx < 0 || area.y - area.ry < 0
			|| area.x + area.rx > stroke.width || area.y + area.ry > stroke.height)) {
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
		config.need_render = true;
	}

	/**
	 * true if pixels of layer can grow with stroke: tool allows it, pixels (not mask) of not rotated, not flipped layer
	 */
	can_expand(layer) {
		return this.expand_layer === true && layer.type == 'image' && !app.Layers.is_mask_edit(layer)
			&& !layer.rotate && layer.width > 0 && layer.height > 0;
	}

	/**
	 * Enlarges layer temporarily to cover whole document, so stroke over its edge is visible. Real change is done
	 * on stroke end, see get_expand_actions().
	 */
	expand_stroke(stroke) {
		var layer = stroke.layer;
		//document in layer pixels: layer is not rotated, so it is a rectangle
		var corners = [[0, 0], [config.WIDTH, config.HEIGHT]]
			.map(([x, y]) => stroke.matrix.transformPoint(new DOMPoint(x, y)));
		var left = Math.max(0, Math.ceil(-Math.min(corners[0].x, corners[1].x)));
		var top = Math.max(0, Math.ceil(-Math.min(corners[0].y, corners[1].y)));
		var right = Math.max(0, Math.ceil(Math.max(corners[0].x, corners[1].x) - stroke.width));
		var bottom = Math.max(0, Math.ceil(Math.max(corners[0].y, corners[1].y) - stroke.height));
		if (left + top + right + bottom == 0) {
			//layer already covers document
			stroke.expand = null;
			return;
		}

		var width = stroke.width + left + right;
		var height = stroke.height + top + bottom;
		var scale_x = 1 / stroke.scale_x; //layer pixels -> document
		var scale_y = 1 / stroke.scale_y;
		var original = {
			x: layer.x,
			y: layer.y,
			width: layer.width,
			height: layer.height,
			width_original: layer.width_original,
			height_original: layer.height_original,
			link: layer.link,
			mask: layer.mask,
		};
		var grow = (source) => {
			var canvas = this.create_canvas(width, height);
			canvas.getContext('2d').drawImage(source, left, top);
			return canvas;
		};
		var source = grow(stroke.source);
		var preview = grow(stroke.preview);
		var shape = grow(stroke.shape);
		var mask = app.Layers.get_mask_transform_action(layer, width, height, () => {}) != null
			? this.grow_mask(layer.mask, width, height, left, top, stroke.width, stroke.height) : null;

		//temporary state of layer, restored in restore_layer()
		Object.assign(layer, {
			x: original.x - left * scale_x,
			y: original.y - top * scale_y,
			width: original.width + (left + right) * scale_x,
			height: original.height + (top + bottom) * scale_y,
			width_original: width,
			height_original: height,
			link: source,
		});
		if (mask != null) {
			layer.mask = mask;
		}
		layer.link_canvas = preview;
		app.Layers.invalidate_render_cache();

		stroke.matrix = new DOMMatrix().translateSelf(left, top).multiplySelf(stroke.matrix);
		stroke.shape.width = 1;
		stroke.shape.height = 1;
		stroke.shape = shape;
		shape.getContext('2d').setTransform(stroke.matrix);
		stroke.source = source;
		stroke.preview = preview;
		if (stroke.changed != null) {
			stroke.changed = Object.assign({}, stroke.changed, { x: stroke.changed.x + left, y: stroke.changed.y + top });
		}
		stroke.expand = {
			original: original,
			//original pixels in enlarged pixels
			box: { x: left, y: top, width: stroke.width, height: stroke.height },
			scale_x: scale_x,
			scale_y: scale_y,
		};
		stroke.width = width;
		stroke.height = height;
		this.on_expand(left, top, stroke);
	}

	/**
	 * returns copy of layer mask on bigger canvas, new area is visible (white)
	 */
	grow_mask(mask, width, height, x, y, mask_width, mask_height) {
		var canvas = this.create_canvas(width, height);
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, width, height);
		ctx.clearRect(x, y, mask_width, mask_height);
		ctx.drawImage(mask, x, y, mask_width, mask_height);
		return canvas;
	}

	/**
	 * layer pixels were moved by dx, dy in stroke.preview, because layer was enlarged
	 */
	on_expand(dx, dy, stroke) {}

	restore_layer(stroke) {
		var layer = stroke.layer;
		var original = stroke.expand.original;
		Object.assign(layer, original);
		if (original.mask === undefined) {
			delete layer.mask;
		}
		app.Layers.invalidate_render_cache();
	}

	/**
	 * Returns actions of enlarged stroke: layer pixels grow to contain original pixels and changed area, then changed
	 * pixels are saved, so selection is applied as usual.
	 */
	get_expand_actions(stroke) {
		var layer = stroke.layer;
		var expand = stroke.expand;
		var box = expand.box;
		var changed = stroke.changed;
		//new pixels in enlarged pixels
		var x = Math.min(box.x, changed.x);
		var y = Math.min(box.y, changed.y);
		var width = Math.max(box.x + box.width, changed.x + changed.width) - x;
		var height = Math.max(box.y + box.height, changed.y + changed.height) - y;
		var rect = { x: changed.x - x, y: changed.y - y, width: changed.width, height: changed.height };

		var canvas = this.create_canvas(width, height);
		canvas.getContext('2d').drawImage(stroke.preview, -x, -y);
		if (width == box.width && height == box.height) {
			//stroke stayed inside of layer
			return [new app.Actions.Update_layer_image_action(canvas, layer.id, rect, { target: 'link' })];
		}

		//original pixels in new pixels
		var dx = box.x - x;
		var dy = box.y - y;
		var grown = this.create_canvas(width, height);
		grown.getContext('2d').drawImage(layer.link, dx, dy);
		var mask_action = app.Layers.get_mask_transform_action(layer, width, height, (ctx, mask) => {
			ctx.drawImage(this.grow_mask(mask, width, height, dx, dy, box.width, box.height), 0, 0);
		});
		var original = expand.original;
		return [
			new app.Actions.Update_layer_image_action(grown, layer.id, null, { selection: false, target: 'link' }),
			...(mask_action ? [mask_action] : []),
			//content does not move, so selection stays
			new app.Actions.Update_layer_action(layer.id, {
				x: original.x - dx * expand.scale_x,
				y: original.y - dy * expand.scale_y,
				width: original.width + (width - box.width) * expand.scale_x,
				height: original.height + (height - box.height) * expand.scale_y,
				width_original: width,
				height_original: height,
			}),
			new app.Actions.Update_layer_image_action(canvas, layer.id, rect, { target: 'link' }),
		];
	}

}

export default Base_stamp_brush_class;
