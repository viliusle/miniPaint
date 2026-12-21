/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from "./../../config.js";
import { adjust_canvas } from "./../../libs/adjustments-gl.js";
import { is_group, get_ancestors } from "./../../libs/layer-groups.js";

/**
 * Draws layers of app.Layers: groups, clipping, adjustment layers, masks and render cache used while dragging.
 * Frame loop (render(), preview, overlay) is in core/base-layers.js.
 * Methods used by modules are also available on app.Layers.
 */
class Layers_renderer_class {
	/**
	 * @param {Base_layers_class} layers
	 */
	constructor(layers) {
		this.layers = layers;
		this.render_cache_enabled = true;
		this.render_cache = null;
		this.temp_canvases = {};
		this.group_depth = 0;
		this.object_ids = new WeakMap();
		this.object_id_counter = 0;
		this.is_screen_render = false; //true while main canvas and preview are rendered, not export
	}

	/**
	 * Renders objects based on the provided layers. Layers whose group is also in the list are rendered as part of group.
	 * @param {canvas.context} ctx - Main canvas context where it needs to be rendered
	 * @param {canvas} tempCanvas - A temporary canvas which is a copy of the original canvas, but will be used if there will be needed to isolate an effect from others
	 * @param {Object[]} layers - Array of layers
	 * @param {Function} prepare - An optional function to prepare temporary and main canvases before the render if needed
	 * @param {Function} shouldSkip - An optional boolean function for skipping those layers which are not needed to be rendered
	 */
	render_objects(ctx, tempCanvas, layers, prepare, shouldSkip) {
		this.render_items(ctx, tempCanvas, this.get_render_items(layers), prepare, shouldSkip);
	}

	/**
	 * Returns layers that are rendered one by one. Pass through groups are replaced with their layers where result is the
	 * same, other groups stay in list without their layers: they must be rendered as one object.
	 *
	 * @param {Object[]} layers sorted, top layer first
	 * @returns {Object[]}
	 */
	get_render_items(layers) {
		//drafts of painting tools on layer mask are rendered as part of target layer
		layers = layers.filter((layer) => layer._mask_target_id == null);
		if (!layers.some(is_group)) {
			return layers;
		}
		const children = new Map(layers.filter(is_group).map((group) => [group.id, []]));
		const roots = [];
		for (let layer of layers) {
			(children.get(layer.parent_id) || roots).push(layer);
		}
		const expand = (list) => {
			const result = [];
			list.forEach((layer, index) => {
				const inside = children.get(layer.id);
				if (!is_group(layer) || !this.layers.is_pass_through(layer) || layer.opacity != 100
					|| this.layers.has_active_mask(layer)
					|| list[index - 1]?.composition === "source-atop"
					|| inside[inside.length - 1]?.composition === "source-atop") {
					result.push(layer);
				}
				else if (layer.visible != false) {
					result.push(...expand(inside));
				}
			});
			return result;
		};
		return expand(roots);
	}

	/**
	 * renders layers from get_render_items(), other parameters are same as in render_objects()
	 */
	render_items(ctx, tempCanvas, layers, prepare, shouldSkip) {
		// Temporary canvas is needed only for clip masking. If not provided, shared one is created when needed.
		let tempCtx = null;
		let group_opened = false;
		const get_temp_ctx = () => {
			if (tempCtx == null) {
				if (tempCanvas == null) {
					tempCanvas = this.get_temp_canvas("clip", Math.max(1, config.WIDTH), Math.max(1, config.HEIGHT));
				}
				tempCtx = tempCanvas.getContext("2d");
			}
			return tempCtx;
		};
		// Prepare the temporary canvas if needed
		prepare && prepare();
		
		for (var i = layers.length - 1; i >= 0; i--) {
			var layer = layers[i];
			const nextLayer = layers[i - 1];

			// If the previous layer has clip masking effect and the current one is not the other end of the pair,
			// then render the temporary canvas for clip masking on top of the current.
			
			// Skip the layer if not needed to be rendered
			if (shouldSkip && shouldSkip(layer)) {
				continue;
			}

			// Styles are drawn around this layer together with layers clipped to it
			if (nextLayer?.composition === "source-atop" && layer.composition !== "source-atop"
					&& layer.visible != false && this.layers.style_renderer.has_styles(layer)) {
				let first = i;
				while (first > 0 && layers[first - 1].composition === "source-atop") {
					first--;
				}
				this.layers.style_renderer.render_styled_clip_group(ctx, layer,
					layers.slice(first, i).filter((item) => !shouldSkip || !shouldSkip(item)));
				i = first;
				continue;
			}

			// Adjustment layers clipped to this layer change only this layer
			const clipped = this.get_clipped_adjustments(layers, i);
			if (clipped.length > 0) {
				this.render_clipped_adjustments(ctx, layer, clipped.filter((item) => !shouldSkip || !shouldSkip(item)));
				i -= clipped.length;
				continue;
			}
			if (this.layers.is_adjustment(layer)) {
				// Inside of clip masking group it changes only the group, which is in temporary canvas
				const in_group = tempCtx != null && group_opened;
				this.render_object(in_group ? tempCtx : ctx, layer);
				if (in_group && nextLayer?.composition !== "source-atop") {
					ctx.save();
					ctx.globalAlpha = 1;
					ctx.globalCompositeOperation = "source-over";
					ctx.drawImage(tempCanvas, 0, 0);
					ctx.restore();
					tempCtx.clearRect(0, 0, tempCanvas.width, tempCanvas.height);
					group_opened = false;
				}
				continue;
			}

			// Group whose layers are blended with everything below it
			if (this.layers.is_pass_through(layer) && nextLayer?.composition !== "source-atop") {
				this.render_pass_through(ctx, layer);
				continue;
			}

			// If the layer or next layer has clip masking effect (source-atop).
			// If there are such layers, this will make sure that layers will be rendered
			// in an isolated temporary canvas
			if (
				layer.composition === "source-atop" ||
				(nextLayer && nextLayer.composition === "source-atop")
			) {
				// Apply the effect in a isolated temporary canvas
				get_temp_ctx();
				tempCtx.globalAlpha = layer.opacity / 100;
				tempCtx.globalCompositeOperation = this.layers.get_composition(layer);

				// If the next layer has the clip masking effect then
				// isolated the shadow filter from temporary canvas and keep that in the original canvas
				if (nextLayer?.composition === "source-atop") {
					group_opened = true;
					// Render the layer
					this.render_object(ctx, layer);
					// Then remove the shadow (if it exists) from the render process in the temporary canvas
					const filters = layer.filters.filter((filter) => {
						return filter.name !== "shadow";
					});
					this.render_object(tempCtx, {
						...layer,
						filters,
					});
				} else {
					// If we are in this condition, then it means this is the last layer of clipped layers pair.
					// Render clipped layers on the temporary canvas
					this.render_object(tempCtx, layer);
					
					// Render the clipped layers on top of the current canvas
					ctx.restore();
					ctx.drawImage(tempCanvas, 0, 0);

					
					// Prepare canvas to since we called restore
					prepare && prepare();
					// Clear temporary canvas 
					tempCtx.globalCompositeOperation = null;
					tempCtx.clearRect(0, 0, tempCanvas.width, tempCanvas.height);
					group_opened = false;
				}
			} else {
				ctx.globalAlpha = layer.opacity / 100;
				ctx.globalCompositeOperation = this.layers.get_composition(layer);
				this.render_object(ctx, layer);
			}
		}

	}

	/**
	 * Returns shared temporary canvas, cleared. Used during render. Layers inside of group get other canvas than group
	 * itself, so it can be used while group is rendered. Canvases of last 2 sizes (main canvas, preview) are kept.
	 *
	 * @param {string} name purpose
	 * @param {int} width
	 * @param {int} height
	 * @returns {canvas}
	 */
	get_temp_canvas(name, width, height) {
		var key = name + this.group_depth;
		var list = this.temp_canvases[key] || (this.temp_canvases[key] = []);
		var index = list.findIndex((item) => item.width == width && item.height == height);
		var canvas;
		if (index == -1) {
			canvas = this.layers.create_new_canvas(null, width, height);
			list.length = Math.min(list.length, 1);
		}
		else {
			canvas = list.splice(index, 1)[0];
			canvas.getContext("2d").reset();
		}
		list.unshift(canvas);
		return canvas;
	}

	/**
	 * Renders layers of group and draws result as one object: with opacity and composition that are set on ctx, and
	 * filters of group.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} group
	 * @param {function} [render_layers] see render_group_layers()
	 */
	render_group(ctx, group, render_layers) {
		if (group.visible == false) {
			return;
		}
		this.layers.filter_renderer.render_filtered(ctx, group, [],
			(target_ctx) => this.render_group_object(target_ctx, group, render_layers));
	}

	/**
	 * render_group() without cache of filters
	 */
	render_group_object(ctx, group, render_layers) {
		if (this.layers.style_renderer.has_styles(group)) {
			this.layers.style_renderer.render_styled(ctx, group, (styled_ctx) => {
				this.render_group_layers(styled_ctx, group, render_layers);
				this.layers.masks.apply_screen_mask(styled_ctx, group);
			});
			return;
		}
		var canvas = this.get_temp_canvas("group", ctx.canvas.width, ctx.canvas.height);
		var temp_ctx = canvas.getContext("2d");
		temp_ctx.setTransform(ctx.getTransform());
		temp_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		temp_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
		this.render_group_layers(temp_ctx, group, render_layers);
		this.layers.masks.apply_screen_mask(temp_ctx, group);

		this.layers.filter_renderer.pre_render_object(ctx, group);
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(canvas, 0, 0);
		ctx.restore();
		this.layers.filter_renderer.after_render_object(ctx, group);
	}

	/**
	 * Renders layers of pass through group directly on ctx. Opacity of group mixes pixels that were there before with
	 * the result.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} group
	 * @param {function} [render_layers] see render_group_layers()
	 */
	render_pass_through(ctx, group, render_layers) {
		if (group.visible == false || group.opacity == 0) {
			return;
		}
		var width = ctx.canvas.width;
		var height = ctx.canvas.height;
		//whole numbers, so both parts of opaque pixel always add up to opaque
		var alpha = Math.round(group.opacity * 2.55);
		var has_mask = this.layers.has_active_mask(group);
		var before = null;
		if (alpha < 255 || has_mask) {
			before = this.get_temp_canvas("group", width, height);
			before.getContext("2d").drawImage(ctx.canvas, 0, 0);
		}

		ctx.save();
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = "source-over";
		ctx.filter = "none";
		this.render_group_layers(ctx, group, render_layers);
		if (has_mask) {
			//result = new pixels * mask * opacity + pixels before * (1 - mask * opacity)
			var weight = this.get_temp_canvas("group_weight", width, height);
			var weight_ctx = weight.getContext("2d");
			var mask = this.layers.masks.get_screen_mask(ctx, group, this.layers.masks.get_mask_preview(group));
			if (mask != null) {
				weight_ctx.globalAlpha = alpha / 255;
				weight_ctx.drawImage(mask.canvas, 0, 0, mask.width, mask.height, mask.x, mask.y, mask.width, mask.height);
			}
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.globalCompositeOperation = "destination-in";
			ctx.drawImage(weight, 0, 0);
			var before_ctx = before.getContext("2d");
			before_ctx.globalCompositeOperation = "destination-out";
			before_ctx.drawImage(weight, 0, 0);
			ctx.globalCompositeOperation = "lighter";
			ctx.drawImage(before, 0, 0);
		}
		else if (before != null) {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.globalCompositeOperation = "destination-in";
			ctx.globalAlpha = alpha / 255;
			ctx.fillStyle = "#000000";
			ctx.fillRect(0, 0, width, height);
			ctx.globalCompositeOperation = "lighter";
			ctx.globalAlpha = 1 - alpha / 255;
			ctx.drawImage(before, 0, 0);
		}
		ctx.restore();
	}

	/**
	 * @param {CanvasRenderingContext2D} ctx document coordinates, its state does not change
	 * @param {object} group
	 * @param {function} [render_layers] function(ctx, layers) renders layers other way, e.g. with cache
	 */
	render_group_layers(ctx, group, render_layers) {
		var layers = this.layers.get_group_layers(group);
		this.group_depth++;
		ctx.save();
		try {
			if (render_layers) {
				render_layers(ctx, layers);
			}
			else {
				//saved state is restored and saved again during render, one stays at the end
				this.render_objects(ctx, null, layers, () => ctx.save());
				ctx.restore();
			}
		}
		finally {
			ctx.restore();
			this.group_depth--;
		}
	}

	/**
	 * forces layers in render cache to be rendered again on next frame
	 */
	invalidate_render_cache() {
		this.render_cache = null;
		this.layers.filter_renderer.filter_cache.clear();
		config.need_render = true;
	}

	/**
	 * true while mouse button or touch is down
	 *
	 * @returns {boolean}
	 */
	is_dragging() {
		return config.mouse != null && config.mouse.is_drag === true;
	}

	/**
	 * Renders layers on main canvas.
	 *
	 * Usually only active layer changes between frames (painting, moving), so layers below and above it are
	 * rendered into cache canvases of screen size, and frames draw only cache + active layer.
	 * Cache is validated with layer signatures (properties, identity of link/data), view and zoom, so any change
	 * of cached layers renders them again. Code that changes rendering of other layers without changing their
	 * properties (e.g. mutating layer.data in place) must call invalidate_render_cache().
	 *
	 * @param {canvas.context} ctx main canvas context, with zoom transform applied
	 * @param {Object[]} layers_sorted
	 */
	render_main(ctx, layers_sorted) {
		this.is_screen_render = true;
		this.layers.filter_renderer.filter_cache.prune((entry) => config.layers.some((layer) =>
			layer.id === entry.layer_id && layer.filters.length > 0));
		try {
			this.render_cache = this.render_with_cache(ctx, layers_sorted, this.render_cache);
		}
		finally {
			this.is_screen_render = false;
		}
	}

	/**
	 * Renders layers using cache, see render_main(). If active layer is inside of group that must be rendered as one
	 * object, layers inside of it are rendered the same way, with own cache.
	 *
	 * @param {canvas.context} ctx
	 * @param {Object[]} layers_sorted top layer first
	 * @param {object|null} cache returned for previous frame
	 * @returns {object|null} cache, null if not used
	 */
	render_with_cache(ctx, layers_sorted, cache) {
		const prepare = () => {
			ctx.save();
		};

		const items = this.get_render_items(layers_sorted);
		const plan = this.get_render_cache_plan(items);
		if (plan == null) {
			this.render_items(ctx, null, items, prepare);
			ctx.restore();
			return null;
		}

		const view_key = [
			ctx.canvas.width, ctx.canvas.height, config.WIDTH, config.HEIGHT,
			ctx.getTransform().toString(), ctx.imageSmoothingEnabled, this.layers.disabled_filter_id,
		].join('|');
		if (cache == null) {
			cache = {
				below: { canvas: null, key: null },
				above: { canvas: null, key: null },
				group: null,
			};
		}

		prepare();

		//layers below active: also any composition, because they are rendered from transparent like main canvas
		if (plan.below.length > 0) {
			this.draw_cached_layers(ctx, cache.below, plan.below, view_key);
		}

		//active layer, with adjustment layers clipped to it
		ctx.save();
		if (plan.active.length > 1) {
			this.render_items(ctx, null, plan.active, prepare);
			ctx.restore();
		}
		else if (is_group(plan.active[0])) {
			const group = plan.active[0];
			const render_layers = (group_ctx, layers) => {
				cache.group = this.render_with_cache(group_ctx, layers, cache.group);
			};
			if (this.layers.is_pass_through(group)) {
				this.render_pass_through(ctx, group, render_layers);
			}
			else {
				ctx.globalAlpha = group.opacity / 100;
				ctx.globalCompositeOperation = this.layers.get_composition(group);
				this.render_group(ctx, group, render_layers);
			}
		}
		else {
			ctx.globalAlpha = plan.active[0].opacity / 100;
			ctx.globalCompositeOperation = plan.active[0].composition;
			this.render_object(ctx, plan.active[0]);
		}
		ctx.restore();

		//layers above active
		if (plan.above.length > 0) {
			if (plan.above_cacheable) {
				this.draw_cached_layers(ctx, cache.above, plan.above, view_key);
			}
			else {
				cache.above = { canvas: null, key: null };
				this.render_items(ctx, null, plan.above, prepare);
				ctx.restore();
			}
		}
		ctx.restore();
		return cache;
	}

	/**
	 * decides if render cache can be used, returns layers split by active layer or null
	 *
	 * @param {Object[]} layers_sorted from get_render_items()
	 * @returns {{below: Object[], active: Object[], above: Object[], above_cacheable: boolean}|null}
	 */
	get_render_cache_plan(layers_sorted) {
		if (this.render_cache_enabled !== true || config.layer == null) {
			return null;
		}
		//while painting on layer mask, draft layer is rendered as part of target layer, which changes every frame
		const active_id = config.layer._mask_target_id != null ? config.layer._mask_target_id : config.layer.id;
		const active_layer = config.layers.find((layer) => layer.id == active_id);
		if (active_layer == null) {
			return null;
		}
		//active layer, or group that contains it
		const active_path = [active_layer, ...get_ancestors(config.layers, active_layer)];
		const index = layers_sorted.findIndex((layer) => active_path.includes(layer));
		if (index == -1) {
			return null;
		}
		//layer and adjustment layers clipped to it are rendered together
		const is_clipped = (layer) => layer != null && this.layers.is_adjustment(layer)
			&& layer.composition === "source-atop";
		let first = index;
		let last = index;
		while (is_clipped(layers_sorted[last]) && last + 1 < layers_sorted.length) {
			last++;
		}
		while (first > 0 && is_clipped(layers_sorted[first - 1])) {
			first--;
		}
		const active = layers_sorted.slice(first, last + 1);
		const base = active[active.length - 1];
		const above = layers_sorted.slice(0, first);
		const below = layers_sorted.slice(last + 1);
		if (above.length + below.length < 2 && (!is_group(base) || active.length > 1 || base === active_layer)) {
			//nothing to gain
			return null;
		}
		//clip masking groups and unset composition depend on neighbour layers, don't split them
		if (base.composition == null || (base.composition === "source-atop" && !this.layers.is_adjustment(base))
			|| (above.length > 0 && above[above.length - 1].composition === "source-atop")) {
			return null;
		}
		return {
			below: below,
			active: active,
			above: above,
			//cache is drawn with source-over, so it equals rendering layers directly only if they use it too.
			//adjustment layers need pixels below them.
			above_cacheable: above.every((layer) => layer.composition === "source-over" && !this.layers.is_adjustment(layer)),
		};
	}

	/**
	 * draws layers from cache, renders cache again if layers or view changed
	 */
	draw_cached_layers(ctx, cache, layers, view_key) {
		const key = view_key + '#' + layers.map((layer) => this.get_layer_signature(layer)).join('#');
		if (cache.canvas == null || cache.canvas.width != ctx.canvas.width || cache.canvas.height != ctx.canvas.height) {
			cache.canvas = this.layers.create_new_canvas(ctx);
			cache.key = null;
		}
		if (cache.key !== key) {
			const cache_ctx = cache.canvas.getContext("2d");
			cache_ctx.reset();
			cache_ctx.setTransform(ctx.getTransform());
			cache_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
			cache_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
			this.render_items(cache_ctx, null, layers, () => {
				cache_ctx.save();
			});
			cache.key = key;
		}

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = "source-over";
		ctx.filter = "none";
		ctx.drawImage(cache.canvas, 0, 0);
		ctx.restore();
	}

	/**
	 * returns string that changes when layer would render differently
	 *
	 * @param {Object} layer
	 * @returns {string}
	 */
	get_layer_signature(layer) {
		if (is_group(layer)) {
			//rendered with its layers
			return [
				layer.id, layer.type, layer.visible, layer.opacity, layer.composition, JSON.stringify(layer.filters),
				JSON.stringify(layer.styles), this.get_object_id(layer.mask), layer.mask_enabled, layer.mask_x, layer.mask_y,
				this.get_object_id(layer._mask_draft), this.get_object_id(layer.link_canvas),
				...this.layers.get_group_layers(layer).map((item) => is_group(item) ? [
					item.id, item.visible, item.opacity, item.composition, item.parent_id, item.order, JSON.stringify(item.filters),
					JSON.stringify(item.styles), this.get_object_id(item.mask), item.mask_enabled, item.mask_x, item.mask_y,
				].join(",") : item.parent_id + "," + this.get_layer_signature(item)),
			].join("|");
		}
		let params = '';
		let filters = '';
		try {
			params = JSON.stringify(layer.params);
			filters = JSON.stringify(layer.filters);
		} catch (e) {
			params = this.get_object_id(layer.params);
			filters = this.get_object_id(layer.filters);
		}
		const link = layer.link;
		return [
			layer.id, layer.type, layer.x, layer.y, layer.width, layer.height, layer.visible, layer.opacity,
			layer.composition, layer.rotate, layer.order, layer.color, layer.render_function,
			this.get_object_id(link), link && link.complete === false ? 'loading' : '',
			this.get_object_id(layer.link_canvas), this.get_object_id(layer.data), layer._needs_update_data,
			this.get_object_id(layer.mask), layer.mask_enabled, this.get_object_id(layer._mask_draft),
			layer.mask_x, layer.mask_y, this.get_object_id(layer._transform_preview),
			params, filters, JSON.stringify(layer.styles),
		].join('|');
	}

	/**
	 * returns unique id of object, by identity
	 */
	get_object_id(object) {
		if (object == null || (typeof object != 'object' && typeof object != 'function')) {
			return String(object);
		}
		let id = this.object_ids.get(object);
		if (id === undefined) {
			id = ++this.object_id_counter;
			this.object_ids.set(object, id);
		}
		return 'o' + id;
	}

	/**
	 * export current layers to given canvas
	 *
	 * @param {canvas.context} ctx
	 * @param {object} object
	 * @param {boolean} is_preview
	 */
	render_object(ctx, object, is_preview) {
		if (object.visible == false || object.type == null) return;
		if (object._mask_target_id != null && this.layers.rendering_mask_draft !== object) {
			//draft of painting tool on layer mask: shown as part of target layer, see Layer_masks_class.render_mask_preview()
			return;
		}

		if (this.layers.is_adjustment(object)) {
			this.render_adjustment(ctx, object);
			return;
		}
		if (is_group(object)) {
			this.render_group(ctx, object);
			return;
		}

		if (object._clip_selection === true && this.layers.Selection.has_selection()) {
			//draft of painting tool, shown inside pixel selection only (see Base_tools_class.start_draft_in_selection)
			var temp = this.layers.Selection.get_temp_canvas(2, ctx.canvas.width, ctx.canvas.height);
			var temp_ctx = temp.getContext('2d');
			temp_ctx.setTransform(ctx.getTransform());
			object._clip_selection = false;
			try {
				this.render_object(temp_ctx, object, is_preview);
			}
			finally {
				object._clip_selection = true;
			}
			this.layers.Selection.clip_context(temp_ctx);
			ctx.save();
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.drawImage(temp, 0, 0);
			ctx.restore();
			return;
		}

		this.layers.filter_renderer.render_filtered(ctx, object, [], (target_ctx) => {
			if (this.layers.style_renderer.has_styles(object)) {
				this.layers.style_renderer.render_styled(target_ctx, object,
					(styled_ctx) => this.draw_object(styled_ctx, object, is_preview));
				return;
			}
			this.layers.filter_renderer.pre_render_object(target_ctx, object);
			this.draw_object(target_ctx, object, is_preview);
			this.layers.filter_renderer.after_render_object(target_ctx, object);
		});
	}

	/**
	 * draws content of layer (not group or adjustment layer), without its filters and styles
	 */
	draw_object(ctx, object, is_preview) {
		if (object.type != "image" && this.layers.has_active_mask(object)) {
			//vector or text layer through its mask
			this.layers.masks.render_masked(ctx, object,
				(masked_ctx) => this.draw_object_content(masked_ctx, object, is_preview));
			return;
		}
		this.draw_object_content(ctx, object, is_preview);
	}

	/**
	 * draw_object() without mask of vector layer
	 */
	draw_object_content(ctx, object, is_preview) {
		var transform_preview = this.get_transform_preview(object);
		if (transform_preview != null) {
			//free transform is not applied yet, also for vector layers
			ctx.drawImage(transform_preview.canvas, transform_preview.x, transform_preview.y,
				transform_preview.width, transform_preview.height);
			return;
		}
		//example with canvas object - other types should overwrite this method
		if (object.type == "image") {
			//image - default behavior
			var mask_preview = this.layers.masks.get_mask_preview(object);
			if (mask_preview != null) {
				//layer mask is being painted: rendered in screen resolution
				this.layers.masks.render_mask_preview(ctx, object, mask_preview);
			}
			else {
				ctx.save();
				this.layers.draw_layer_source(ctx, object, this.layers.masks.get_image_render_source(object));
				ctx.restore();
			}
		} else {
			//call render function from other module
			var render_class = object.render_function[0];
			var render_function = object.render_function[1];
			if (
				typeof this.layers.Base_gui.GUI_tools.tools_modules[render_class] !=
				"undefined"
			) {
				this.layers.Base_gui.GUI_tools.tools_modules[render_class].object[
					render_function
				](ctx, object, is_preview);
			} else {
				this.layers.render_success = false;
				console.log("Error: unknown layer type: " + object.type);
			}
		}
	}

	/**
	 * returns image that is shown on screen instead of layer image while free transform is not applied, or null
	 */
	get_transform_preview(layer) {
		return this.is_screen_render && layer._transform_preview != null ? layer._transform_preview : null;
	}

	/**
	 * returns adjustment layers clipped to layer (composition source-atop, directly above it), from bottom to top.
	 * Empty if there are other kinds of layers clipped to same layer: then they are rendered as clip masking group.
	 *
	 * @param {object[]} layers sorted, top layer first
	 * @param {int} index
	 * @returns {object[]}
	 */
	get_clipped_adjustments(layers, index) {
		var result = [];
		if (this.layers.is_adjustment(layers[index]) || layers[index].composition === 'source-atop') {
			return result;
		}
		for (var i = index - 1; i >= 0 && layers[i].composition === 'source-atop'; i--) {
			if (!this.layers.is_adjustment(layers[i])) {
				return [];
			}
			result.push(layers[i]);
		}
		return result;
	}

	/**
	 * renders layer separately, changes it with its clipped adjustment layers, then draws result with opacity and
	 * composition of layer
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {object[]} adjustments
	 */
	render_clipped_adjustments(ctx, layer, adjustments) {
		if (layer.visible == false || layer.type == null) {
			return;
		}
		var width = ctx.canvas.width;
		var height = ctx.canvas.height;
		var canvas = this.get_temp_canvas('adjustment', width, height);
		var temp_ctx = canvas.getContext('2d');
		temp_ctx.setTransform(ctx.getTransform());
		temp_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		temp_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
		temp_ctx.save();
		this.render_object(temp_ctx, layer);
		temp_ctx.restore();
		for (var adjustment of adjustments) {
			this.render_object(temp_ctx, adjustment);
		}

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.filter = 'none';
		ctx.globalAlpha = layer.opacity / 100;
		ctx.globalCompositeOperation = this.layers.get_composition(layer);
		ctx.drawImage(canvas, 0, 0);
		ctx.restore();
	}

	/**
	 * changes colors that are already drawn on canvas. Opacity, composition (as blend mode) and mask of adjustment
	 * layer are used here, alpha of canvas does not change.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 */
	render_adjustment(ctx, layer) {
		var mask = null;
		if (this.layers.has_active_mask(layer)) {
			mask = this.layers.masks.get_screen_mask(ctx, layer, this.layers.masks.get_mask_preview(layer));
			if (mask == null) {
				//mask is outside of canvas
				return;
			}
		}
		adjust_canvas(ctx, layer.data, {
			opacity: layer.opacity / 100,
			mode: layer.composition,
			mask: mask,
		});
	}
}

export default Layers_renderer_class;
