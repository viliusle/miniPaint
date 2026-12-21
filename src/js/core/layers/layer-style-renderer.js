/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from "./../../config.js";
import { normalize_styles, get_styles_margin, render_styles } from "./../../libs/layer-styles.js";
import { is_group } from "./../../libs/layer-groups.js";

/**
 * Draws layers with their styles (layer.styles: drop shadow, stroke, glow...), see libs/layer-styles.js.
 * Methods used by modules are also available on app.Layers.
 */
class Layer_style_renderer_class {
	/**
	 * @param {Base_layers_class} layers
	 */
	constructor(layers) {
		this.layers = layers;
		this.styles_enabled = true;
		this.normalized_styles = new WeakMap();
	}

	/**
	 * true if layer can have styles: shadows, stroke, glows, bevel, overlays
	 */
	can_have_styles(layer) {
		return layer != null && layer.type != null && !this.layers.is_adjustment(layer);
	}

	/**
	 * returns styles to draw, or null
	 *
	 * @param {object} layer
	 * @returns {object|null}
	 */
	get_active_styles(layer) {
		if (layer.styles == null || typeof layer.styles != "object" || !this.styles_enabled || !this.can_have_styles(layer)) {
			return null;
		}
		//called many times per frame
		var styles = this.normalized_styles.get(layer.styles);
		if (styles === undefined) {
			styles = normalize_styles(layer.styles);
			this.normalized_styles.set(layer.styles, styles);
		}
		return styles;
	}

	/**
	 * true if layer is rendered with styles
	 */
	has_styles(layer) {
		return this.get_active_styles(layer) != null;
	}

	/**
	 * Calls function while layer styles are not rendered. Use it when rendered layer becomes new pixels of the same
	 * layer, or when position of its pixels is needed.
	 *
	 * @param {function} callback synchronous
	 * @returns {*} result of callback
	 */
	without_styles(callback) {
		var enabled = this.styles_enabled;
		this.styles_enabled = false;
		try {
			return callback();
		}
		finally {
			this.styles_enabled = enabled;
		}
	}

	/**
	 * Draws layer with its styles, with opacity and composition that are set on ctx. Works in resolution of ctx canvas,
	 * so edges are sharp when zoomed. Shadow is added to the result, other layer filters change layer before styles.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} object
	 * @param {function} draw function(ctx) draws layer without filters and styles
	 * @param {boolean} [is_clip_group] draw() also draws clipped layers, and applies layer filters (except shadow)
	 */
	render_styled(ctx, object, draw, is_clip_group = false) {
		var styles = this.get_active_styles(object);
		var matrix = ctx.getTransform();
		var scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));
		var is_shadow = (name) => name === "shadow";
		var is_content_filter = (name) => name !== "shadow";
		var has_filters = object.filters.some((filter) => !/shadow$/.test(filter.name));

		//visible part of layer, with margin: styles also depend on pixels outside of canvas
		var margin = get_styles_margin(styles, scale);
		var left = -margin;
		var top = -margin;
		var right = ctx.canvas.width + margin;
		var bottom = ctx.canvas.height + margin;
		if (object.type == "image" && !has_filters) {
			//size is known
			var position = this.layers.renderer.get_transform_preview(object) || object;
			var layer_matrix = matrix.translate(position.x + position.width / 2, position.y + position.height / 2)
				.rotate(position.rotate || 0);
			var points = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) =>
				layer_matrix.transformPoint(new DOMPoint(x * position.width / 2, y * position.height / 2)));
			left = Math.max(left, Math.floor(Math.min(...points.map((point) => point.x))) - margin);
			top = Math.max(top, Math.floor(Math.min(...points.map((point) => point.y))) - margin);
			right = Math.min(right, Math.ceil(Math.max(...points.map((point) => point.x))) + margin);
			bottom = Math.min(bottom, Math.ceil(Math.max(...points.map((point) => point.y))) + margin);
			if (right <= left || bottom <= top) {
				return;
			}
		}
		//big styles at big zoom: lower resolution
		var quality = Math.min(1, 1000 / margin);
		//rounded, so canvases can be reused while layer is moved
		var width = Math.ceil((right - left) * quality / 64) * 64;
		var height = Math.ceil((bottom - top) * quality / 64) * 64;
		var get_canvas = (name) => this.layers.renderer.get_temp_canvas("style_" + name, width, height);
		var canvas_matrix = new DOMMatrix().scaleSelf(quality, quality).translateSelf(-left, -top).multiplySelf(matrix);
		var prepare = (canvas) => {
			var canvas_ctx = canvas.getContext("2d");
			canvas_ctx.setTransform(canvas_matrix);
			canvas_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
			canvas_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
			return canvas_ctx;
		};
		var draw_canvas = (target_ctx, canvas, ...position) => {
			target_ctx.save();
			target_ctx.setTransform(1, 0, 0, 1, 0, 0);
			target_ctx.drawImage(canvas, ...position);
			target_ctx.restore();
		};

		var canvas = get_canvas("source");
		var canvas_ctx = prepare(canvas);
		//layers inside can also have styles, they need other canvases
		this.layers.renderer.group_depth++;
		canvas_ctx.save();
		try {
			draw(canvas_ctx);
		}
		finally {
			canvas_ctx.restore();
			this.layers.renderer.group_depth--;
		}
		if (has_filters && !is_clip_group) {
			var filtered = get_canvas("filtered");
			var filtered_ctx = prepare(filtered);
			this.layers.filter_renderer.apply_render_filters(filtered_ctx, object, "render_pre", is_content_filter);
			draw_canvas(filtered_ctx, canvas, 0, 0);
			this.layers.filter_renderer.apply_render_filters(filtered_ctx, object, "render_post", is_content_filter);
			canvas = filtered;
		}

		var area = styles.gradient_overlay ? { matrix: canvas_matrix, bounds: this.get_styles_bounds(object) } : null;
		canvas = render_styles(canvas, styles, scale * quality, get_canvas, area);

		this.layers.filter_renderer.apply_render_filters(ctx, object, "render_pre", is_shadow);
		draw_canvas(ctx, canvas, left, top, width / quality, height / quality);
		this.layers.filter_renderer.apply_render_filters(ctx, object, "render_post", is_shadow);
	}

	/**
	 * returns bounds of layer content in document, for gradient overlay. Group: all its layers.
	 *
	 * @param {object} layer
	 * @returns {{x: number, y: number, width: number, height: number}}
	 */
	get_styles_bounds(layer) {
		var items = is_group(layer) ? this.layers.get_group_layers(layer) : [layer];
		var left = Infinity;
		var top = Infinity;
		var right = -Infinity;
		var bottom = -Infinity;
		for (var item of items) {
			if (is_group(item) || this.layers.is_adjustment(item) || item.type == null || item.visible == false) {
				continue;
			}
			var position = this.layers.renderer.get_transform_preview(item) || item;
			var width = Number(position.width);
			var height = Number(position.height);
			if (!(Math.abs(width) > 0 && Math.abs(height) > 0) || !isFinite(position.x) || !isFinite(position.y)) {
				//size is not known
				left = Math.min(left, 0);
				top = Math.min(top, 0);
				right = Math.max(right, config.WIDTH);
				bottom = Math.max(bottom, config.HEIGHT);
				continue;
			}
			var angle = (position.rotate || 0) * Math.PI / 180;
			var half_width = (Math.abs(width * Math.cos(angle)) + Math.abs(height * Math.sin(angle))) / 2;
			var half_height = (Math.abs(width * Math.sin(angle)) + Math.abs(height * Math.cos(angle))) / 2;
			var center_x = position.x + width / 2;
			var center_y = position.y + height / 2;
			left = Math.min(left, center_x - half_width);
			top = Math.min(top, center_y - half_height);
			right = Math.max(right, center_x + half_width);
			bottom = Math.max(bottom, center_y + half_height);
		}
		if (!isFinite(left)) {
			return { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT };
		}
		return { x: left, y: top, width: right - left, height: bottom - top };
	}

	/**
	 * Draws layer that has styles, and layers clipped to it: styles are drawn over clipped layers.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {object[]} clipped top first
	 */
	render_styled_clip_group(ctx, layer, clipped) {
		if (layer.type == "image" && this.layers.has_active_mask(layer)) {
			//caches image with mask on layer itself, not on its copy
			this.layers.masks.get_image_render_source(layer);
		}
		var base = Object.assign({}, layer, {
			styles: null,
			opacity: 100,
			composition: "source-over",
			filters: layer.filters.filter((filter) => !/shadow$/.test(filter.name)),
		});
		ctx.save();
		ctx.globalAlpha = layer.opacity / 100;
		ctx.globalCompositeOperation = this.layers.get_composition(layer);
		this.layers.filter_renderer.render_filtered(ctx, layer, clipped, (target_ctx) => {
			this.render_styled(target_ctx, layer, (styled_ctx) => {
				//saved state is restored and saved again during render, one stays at the end
				this.layers.renderer.render_items(styled_ctx, null, [...clipped, base], () => styled_ctx.save());
				styled_ctx.restore();
			}, true);
		});
		ctx.restore();
	}
}

export default Layer_style_renderer_class;
