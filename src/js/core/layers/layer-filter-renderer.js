/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from "./../../config.js";
import { get_styles_margin } from "./../../libs/layer-styles.js";
import { Filter_cache } from "./../../libs/filter-cache.js";
import { is_group } from "./../../libs/layer-groups.js";

/**
 * Draws layers with their filters (layer.filters): CSS filters with cache of results between frames
 * (libs/filter-cache.js), and filters of effect modules.
 * Methods used by modules are also available on app.Layers.
 */
class Layer_filter_renderer_class {
	/**
	 * @param {Base_layers_class} layers
	 */
	constructor(layers) {
		this.layers = layers;
		this.filter_modules = null;
		this.filter_cache = new Filter_cache(); //see render_filtered()
		this.filter_cache_view = "main";
		this.filter_cache_moved = false; //some results were drawn between pixels while dragging
	}

	/**
	 * Draws layer with filters. On screen its result is kept (libs/filter-cache.js) and filters run again only when
	 * layer content, filters or zoom changes. Result of image layer is also reused when layer or view is moved.
	 * Without cache: export, layers without filters, and layers whose content is being changed now.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates, with opacity and composition of layer
	 * @param {object} object
	 * @param {object[]} clipped other layers that are drawn by draw()
	 * @param {function} draw function(ctx) draws layer with filters and styles
	 */
	render_filtered(ctx, object, clipped, draw) {
		var renderer = this.layers.renderer;
		var margin = renderer.is_screen_render && renderer.render_cache_enabled === true ? this.get_filters_margin(object) : null;
		if (margin == null || !this.is_content_stable(object) || !clipped.every((layer) => this.is_content_stable(layer))) {
			draw(ctx);
			return;
		}
		var matrix = ctx.getTransform();
		var is_movable = object.type == "image" && clipped.length == 0;
		//other layer types can draw many times, each time with opacity and composition of ctx
		var is_single_draw = object.type == "image" || is_group(object);
		//these also change pixels outside of the drawn image, so the size of cached part would be visible
		var is_unbounded = ["source-in", "source-out", "destination-in", "destination-atop", "copy"]
			.includes(ctx.globalCompositeOperation);
		if (is_unbounded || (!is_single_draw && ctx.globalCompositeOperation !== "source-over")) {
			draw(ctx);
			return;
		}

		//shadow is visible through half transparent layer, so browser must get opacity before filter
		var is_opacity_inside = !is_single_draw || object.filters.some((filter) => /shadow$/.test(filter.name));

		var key = [is_opacity_inside ? ctx.globalAlpha : "", this.layers.disabled_filter_id,
			this.layers.style_renderer.styles_enabled, ctx.imageSmoothingEnabled, ctx.imageSmoothingQuality, matrix.a, matrix.b, matrix.c, matrix.d];
		var canvas_width = ctx.canvas.width;
		var canvas_height = ctx.canvas.height;
		var bounds = { left: 0, top: 0, right: canvas_width, bottom: canvas_height };
		var anchor = { x: 0, y: 0 };
		if (is_movable) {
			key.push(this.layers.renderer.get_object_id(object.link), object.width, object.height, object.rotate,
				this.layers.renderer.get_object_id(object.mask), object.mask_enabled,
				JSON.stringify(object.filters), JSON.stringify(object.styles));
			anchor = matrix.transformPoint(new DOMPoint(object.x + object.width / 2, object.y + object.height / 2));
			bounds = this.get_filtered_bounds(object, matrix, anchor, margin);
		}
		else {
			key.push(matrix.e, matrix.f, canvas_width, canvas_height,
				...[object, ...clipped].map((layer) => this.layers.renderer.get_layer_signature(layer)));
		}
		key = key.join("|");

		var visible = {
			left: Math.max(0, bounds.left),
			top: Math.max(0, bounds.top),
			right: Math.min(canvas_width, bounds.right),
			bottom: Math.min(canvas_height, bounds.bottom),
		};
		if (!(visible.right > visible.left && visible.bottom > visible.top)) {
			//not visible, or wrong position
			draw(ctx);
			return;
		}

		//clip masking draws same layer in document size too, and without its shadow
		var slot = [this.filter_cache_view, matrix.isIdentity, object.id, object.filters.map((filter) => filter.id)].join("|");
		var entry = this.filter_cache.get(slot);
		var position = null;
		if (entry != null && entry.key === key) {
			//edge of layer is rounded to whole pixels, so it can differ by 1 px in other position
			position = this.get_filter_cache_position(entry, anchor, {
				left: Math.max(0, bounds.left + 1),
				top: Math.max(0, bounds.top + 1),
				right: Math.min(canvas_width, bounds.right - 1),
				bottom: Math.min(canvas_height, bounds.bottom - 1),
			});
			if (position == null && is_movable) {
				//layer or view is moved: render also pixels around visible part, so next frames can use them
				visible = {
					left: Math.max(bounds.left, visible.left - Math.ceil(canvas_width / 2)),
					top: Math.max(bounds.top, visible.top - Math.ceil(canvas_height / 2)),
					right: Math.min(bounds.right, visible.right + Math.ceil(canvas_width / 2)),
					bottom: Math.min(bounds.bottom, visible.bottom + Math.ceil(canvas_height / 2)),
				};
			}
		}
		if (position == null) {
			var canvas = this.filter_cache.take_canvas(slot, visible.right - visible.left, visible.bottom - visible.top);
			var cache_ctx = canvas.getContext("2d");
			cache_ctx.setTransform(new DOMMatrix().translateSelf(-visible.left, -visible.top).multiplySelf(matrix));
			cache_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
			cache_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
			cache_ctx.globalAlpha = is_opacity_inside ? ctx.globalAlpha : 1;
			draw(cache_ctx);
			position = { x: visible.left, y: visible.top };
			entry = {
				key: key, layer_id: object.id, canvas: canvas,
				left: visible.left, top: visible.top, anchor_x: anchor.x, anchor_y: anchor.y,
			};
			this.filter_cache.set(slot, entry);
		}

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		if (is_opacity_inside) {
			ctx.globalAlpha = 1;
		}
		ctx.drawImage(entry.canvas, position.x, position.y);
		ctx.restore();
	}

	/**
	 * returns where cached result must be drawn, or null if it can not be used
	 *
	 * @param {object} entry
	 * @param {{x: number, y: number}} anchor position of layer on screen
	 * @param {object} visible part of screen that must be covered
	 * @returns {{x: number, y: number}|null}
	 */
	get_filter_cache_position(entry, anchor, visible) {
		var x = entry.left + anchor.x - entry.anchor_x;
		var y = entry.top + anchor.y - entry.anchor_y;
		var rounded_x = Math.round(x);
		var rounded_y = Math.round(y);
		if (rounded_x > visible.left || rounded_x + entry.canvas.width < visible.right
			|| rounded_y > visible.top || rounded_y + entry.canvas.height < visible.bottom) {
			return null;
		}
		if (Math.abs(x - rounded_x) > 0.01 || Math.abs(y - rounded_y) > 0.01) {
			//not whole pixels: good enough while moving, rendered again after that
			if (!this.layers.renderer.is_dragging()) {
				return null;
			}
			this.filter_cache_moved = true;
			return { x: x, y: y };
		}
		return { x: rounded_x, y: rounded_y };
	}

	/**
	 * returns part of screen that image layer with filters and styles can cover, whole pixels
	 */
	get_filtered_bounds(layer, matrix, center, margin) {
		var angle = (layer.rotate || 0) * Math.PI / 180;
		var cos = Math.abs(Math.cos(angle));
		var sin = Math.abs(Math.sin(angle));
		var width = Math.abs(layer.width);
		var height = Math.abs(layer.height);
		//half size of rotated layer in document, then on screen
		var w = (width * cos + height * sin) / 2;
		var h = (width * sin + height * cos) / 2;
		var styles = this.layers.style_renderer.get_active_styles(layer);
		if (styles != null) {
			margin += get_styles_margin(styles, Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)));
		}
		var half_width = Math.abs(matrix.a) * w + Math.abs(matrix.c) * h + margin;
		var half_height = Math.abs(matrix.b) * w + Math.abs(matrix.d) * h + margin;
		return {
			left: Math.floor(center.x - half_width),
			top: Math.floor(center.y - half_height),
			right: Math.ceil(center.x + half_width),
			bottom: Math.ceil(center.y + half_height),
		};
	}

	/**
	 * returns how far from layer its filters can draw, in pixels of canvas (ctx.filter does not depend on zoom)
	 *
	 * @param {object} layer
	 * @returns {number|null} null if there are no enabled filters, or they are not CSS filters
	 */
	get_filters_margin(layer) {
		var margin = null;
		for (var filter of layer.filters) {
			if (filter.id == this.layers.disabled_filter_id) {
				continue;
			}
			var modules = this.get_filter_modules(filter.name.replace("drop-shadow", "shadow"));
			if (modules.length == 0) {
				return null;
			}
			for (var filter_class of modules) {
				if (typeof filter_class.get_margin != "function") {
					return null;
				}
				margin += filter_class.get_margin(filter.params || {});
			}
		}
		return Number.isFinite(margin) ? margin + 2 : null;
	}

	/**
	 * false if content of layer can change without change of its signature: tool preview, or active vector layer,
	 * whose data can be changed in place
	 */
	is_content_stable(layer) {
		if (layer._mask_target_id != null || layer._clip_selection === true) {
			return false;
		}
		if (is_group(layer)) {
			if (layer._mask_draft != null || layer.link_canvas != null) {
				//mask is being painted
				return false;
			}
			return this.layers.get_group_layers(layer).every((item) => is_group(item)
				? item._mask_draft == null && item.link_canvas == null : this.is_content_stable(item));
		}
		if (layer.link_canvas != null || layer._mask_draft != null || layer._transform_preview != null) {
			return false;
		}
		if (layer.type == "image") {
			return layer.link != null && layer.link.complete !== false;
		}
		return this.layers.is_adjustment(layer) || config.layer == null || layer.id !== config.layer.id;
	}

	/**
	 * Gets called before render_object starts it's job
	 * @param {canvas.context} ctx
	 * @param {object} object
	 */
	pre_render_object(ctx, object) {
		this.apply_render_filters(ctx, object, 'render_pre');
	}

	/**
	 * Gets called after when render_object finishes it's job
	 * @param {canvas.context} ctx
	 * @param {object} object
	 */
	after_render_object(ctx, object) {
		this.apply_render_filters(ctx, object, 'render_post');
	}

	/**
	 * calls render_pre or render_post of effect modules for layer filters
	 *
	 * @param {canvas.context} ctx
	 * @param {object} object
	 * @param {string} method
	 * @param {function} [condition] function(name) returns false to skip filter
	 */
	apply_render_filters(ctx, object, method, condition) {
		for (var i in object.filters) {
			var filter = object.filters[i];
			if (filter.id == this.layers.disabled_filter_id) {
				continue;
			}
			filter.name = filter.name.replace("drop-shadow", "shadow");
			if (condition && !condition(filter.name)) {
				continue;
			}

			var filter_modules = this.get_filter_modules(filter.name);
			if (filter_modules.length == 0) {
				this.layers.render_success = false;
				console.log("Error: can not find filter: " + filter.name);
				continue;
			}
			for (var filter_class of filter_modules) {
				filter_class[method](ctx, filter, object);
			}
		}
	}

	/**
	 * returns effect modules by filter name (module file name), list is built once
	 *
	 * @param {string} name
	 * @returns {object[]}
	 */
	get_filter_modules(name) {
		if (this.filter_modules == null) {
			var modules = this.layers.Base_gui.modules;
			if (modules == null || Object.keys(modules).length == 0) {
				return [];
			}
			this.filter_modules = {};
			for (var key in modules) {
				if (key.indexOf("effects") == -1 || key.indexOf("abstract") > -1) continue;
				var module_name = key.split("/").pop();
				if (this.filter_modules[module_name] == undefined) {
					this.filter_modules[module_name] = [];
				}
				this.filter_modules[module_name].push(modules[key]);
			}
		}
		return this.filter_modules[name] || [];
	}
}

export default Layer_filter_renderer_class;
