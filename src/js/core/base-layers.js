/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from "./../app.js";
import config from "./../config.js";
import Base_gui_class from "./base-gui.js";
import Base_selection_class from "./base-selection.js";
import Base_selection_mask_class from "./base-selection-mask.js";
import Image_trim_class from "./../modules/image/trim.js";
import View_ruler_class from "./../modules/view/ruler.js";
import zoomView from "./../libs/zoomView.js";
import Helper_class from "./../libs/helpers.js";
import { apply_mask, mask_to_gray, gray_data_to_mask, transform_mask } from "./../libs/layer-mask.js";
import { adjust_canvas } from "./../libs/adjustments-gl.js";
import alertify from "./../../../node_modules/alertifyjs/build/alertify.min.js";

var instance = null;

/**
 * Layers class - manages layers. Each layer is object with various types. Keys:
 * - id (int)
 * - link (canvas, or image until first edit) - pixels of image layer. Read only: never draw on it, change
 *   pixels with Update_layer_image_action, which assigns a new canvas. See libs/layer-image.js
 * - parent_id (int)
 * - name (string)
 * - type (string)
 * - x (int)
 * - y (int)
 * - width (int)
 * - height (int)
 * - width_original (int)
 * - height_original (int)
 * - visible (bool)
 * - is_vector (bool)
 * - hide_selection_if_active (bool)
 * - opacity (0-100)
 * - order (int)
 * - composition (string)
 * - rotate (int) 0-359
 * - data (various data here)
 * - params (object)
 * - color {hex}
 * - status (string)
 * - filters (array)
 * - render_function (function)
 * - mask (canvas), mask_enabled (bool) - layer mask of image or adjustment layer, see libs/layer-mask.js
 *
 * Layer of type "adjustment" has no pixels, it changes colors of layers below it, see libs/adjustments.js.
 * Its x, y, width, height are only position of its mask, null without mask (then it affects whole document).
 */
class Base_layers_class {
	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_gui = new Base_gui_class();
		this.Helper = new Helper_class();
		this.Image_trim = new Image_trim_class();
		this.View_ruler = new View_ruler_class();

		this.canvas = document.getElementById("canvas_minipaint");
		this.ctx = document.getElementById("canvas_minipaint").getContext("2d");
		this.ctx_preview = document
			.getElementById("canvas_preview")
			.getContext("2d");
		this.ctx_overlay = document.getElementById("canvas_minipaint_overlay").getContext("2d");
		this.last_zoom = 1;
		this.auto_increment = 1;
		this.stable_dimensions = [];
		this.debug_rendering = false;
		this.render_success = null;
		this.disabled_filter_id = null;
		this.compare_preview = null;
		this.Selection = new Base_selection_mask_class();

		//layer masks: id of layer whose mask is edited instead of pixels, see is_mask_edit()
		this.mask_edit_layer_id = null;
		this.rendering_mask_draft = null;
		this.mask_temp = null;
		this.mask_temp_canvases = [];
		this.adjustment_temp = null;

		//render cache, used while dragging, see render_main()
		this.render_cache_enabled = true;
		this.render_cache = null;
		this.temp_canvas = null;
		this.object_ids = new WeakMap();
		this.object_id_counter = 0;
		this.filter_modules = null;
		this.preview_pending = false;
		this.last_preview_time = 0;
		this.PREVIEW_DRAG_INTERVAL = 250;

		//loaded fonts change how text layers look, without changing layers
		if (document.fonts && document.fonts.addEventListener) {
			document.fonts.addEventListener('loadingdone', () => this.invalidate_render_cache());
		}
	}

	/**
	 * do preparation on start
	 */
	init() {
		this.init_zoom_lib();

		new app.Actions.Insert_layer_action({}).do();

		var sel_config = {
			enable_background: false,
			enable_borders: true,
			enable_controls: false,
			enable_rotation: false,
			enable_move: false,
			data_function: function () {
				return config.layer;
			},
		};
		this.Base_selection = new Base_selection_class(
			this.ctx,
			sel_config,
			"main"
		);

		this.render(true);
	}

	init_zoom_lib() {
		zoomView.setBounds(0, 0, config.WIDTH, config.HEIGHT);
		zoomView.setContext(this.ctx);
		this.stable_dimensions = [config.WIDTH, config.HEIGHT];
	}

	pre_render() {
		this.ctx.save();
		zoomView.canvasDefault();
		this.ctx.clearRect(
			0,
			0,
			config.WIDTH * config.ZOOM,
			config.HEIGHT * config.ZOOM
		);
		this.ctx_overlay.reset();
		this.ctx_overlay.clearRect(
			0,
			0,
			this.ctx_overlay.canvas.width,
			this.ctx_overlay.canvas.height
		);
	}

	after_render() {
		config.need_render = false;
		config.need_render_changed_params = false;
		this.ctx.restore();
		zoomView.canvasDefault();
	}

	/**
	 * renders all layers objects on main canvas
	 *
	 * @param {bool} force
	 */
	render(force) {
		var _this = this;
		if (force !== true) {
			//request render and exit
			config.need_render = true;
			return;
		}

		if (
			this.stable_dimensions[0] != config.WIDTH ||
			this.stable_dimensions[1] != config.HEIGHT
		) {
			//dimensions changed - re-init zoom lib
			this.init_zoom_lib();
		}

		if (config.need_render == true) {
			this.render_success = null;

			if (this.debug_rendering === true) {
				console.log("Rendering...");
			}

			if (this.last_zoom != config.ZOOM) {
				//change zoom
				zoomView.scaleAt(
					this.Base_gui.GUI_preview.zoom_data.x,
					this.Base_gui.GUI_preview.zoom_data.y,
					config.ZOOM / this.last_zoom
				);
			} else if (this.Base_gui.GUI_preview.zoom_data.move_pos != null) {
				//move visible window
				var pos = this.Base_gui.GUI_preview.zoom_data.move_pos;
				var pos_global = zoomView.toScreen(pos);
				zoomView.move(-pos_global.x, -pos_global.y);
				this.Base_gui.GUI_preview.zoom_data.move_pos = null;
			}

			//prepare
			this.pre_render();

			//take data
			var layers_sorted = this.get_sorted_layers();

			zoomView.apply();
			this.ctx_overlay.translate(
				(Math.max(this.ctx_overlay.canvas.width, this.ctx.canvas.width) - this.ctx.canvas.width) / 2,
				(Math.max(this.ctx_overlay.canvas.height, this.ctx.canvas.height) - this.ctx.canvas.height) / 2
			);
			this.ctx_overlay.transform(
				zoomView.matrix[0], zoomView.matrix[1], zoomView.matrix[2],
				zoomView.matrix[3], zoomView.matrix[4], zoomView.matrix[5]
			);

			this.render_main(this.ctx, layers_sorted);

			if (this.compare_preview != null) {
				//compare with result, e.g. encoded image before saving
				this.render_compare_preview(this.ctx);
				this.Selection.render(null);
			}
			else {
				//pixel selection outline (marching ants), on own canvas
				this.Selection.render(this.ctx_overlay.getTransform());

				//grid
				this.Base_gui.draw_grid(this.ctx);

				//guides
				this.Base_gui.draw_guides(this.ctx);

				//render selected object controls
				this.Base_selection.draw_selection();

				//active tool overlay
				this.render_overlay();
			}

			//render preview, throttled while dragging
			if (this.is_dragging() && performance.now() - this.last_preview_time < this.PREVIEW_DRAG_INTERVAL) {
				this.preview_pending = true;
			}
			else {
				this.render_preview(layers_sorted);
			}

			//reset
			this.after_render();

			this.last_zoom = config.ZOOM;

			this.Base_gui.GUI_details.render_details();
			this.View_ruler.render_ruler();
			if (this.Base_gui.GUI_layers) {
				//layer masks can change without layers list update
				this.Base_gui.GUI_layers.render_mask_thumbnails();
			}

			if (this.render_success === false) {
				alertify.error("Rendered with errors.");
			}
		}
		else if (this.preview_pending && !this.is_dragging()) {
			this.render_preview(this.get_sorted_layers());
		}
		else {
			this.Selection.animate();
		}

		requestAnimationFrame(function () {
			_this.render(force);
		});
	}

	/**
	 * shows other image (e.g. encoded result) over canvas, right from split line. Not undoable, view only.
	 *
	 * @param {object|null} data {image, x, y, split (0-1), label_left, label_right, show_original}, null to disable
	 */
	set_compare_preview(data) {
		this.compare_preview = data;
		//split line can be dragged on canvas
		document.getElementById('main_wrapper').classList.toggle('compare_preview', data != null);
		this.render();
	}

	/**
	 * updates compare preview params, e.g. split position or image
	 *
	 * @param {object} data
	 */
	update_compare_preview(data) {
		if (this.compare_preview == null)
			return;
		Object.assign(this.compare_preview, data);
		this.render();
	}

	render_compare_preview(ctx) {
		var data = this.compare_preview;
		var width = config.WIDTH;
		var height = config.HEIGHT;
		var split = Math.min(1, Math.max(0, data.split));
		var split_x = Math.round(width * split);
		var px = 1 / config.ZOOM; //one screen pixel in image coordinates

		//visible part of image, in image coordinates
		var view_top = Math.max(0, zoomView.toWorld(0, 0).y);
		var view_bottom = Math.min(height, zoomView.toWorld(0, ctx.canvas.height).y);

		ctx.save();
		ctx.globalAlpha = 1;
		ctx.globalCompositeOperation = 'source-over';
		ctx.filter = 'none';
		ctx.font = (12 * px) + 'px Arial';
		ctx.textBaseline = 'middle';

		if (data.show_original == true) {
			//only original, without split line
			var view_left = Math.max(0, zoomView.toWorld(0, 0).x);
			this.render_compare_label(ctx, data.label_left, view_left + 8 * px, view_top, false);
			ctx.restore();
			return;
		}

		//result on right side
		if (data.image != null) {
			ctx.save();
			ctx.beginPath();
			ctx.rect(split_x, 0, width - split_x, height);
			ctx.clip();
			ctx.clearRect(split_x, 0, width - split_x, height);
			//show real pixels when zoomed in
			ctx.imageSmoothingEnabled = config.ZOOM < 1;
			ctx.drawImage(data.image, data.x || 0, data.y || 0);
			ctx.restore();
		}

		//split line
		ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
		ctx.fillRect(split_x - 2 * px, 0, 4 * px, height);
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(split_x - 1 * px, 0, 2 * px, height);

		//handle in the middle of visible part
		var handle_y = (view_top + view_bottom) / 2;
		ctx.beginPath();
		ctx.arc(split_x, handle_y, 14 * px, 0, Math.PI * 2);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
		ctx.fill();
		ctx.lineWidth = 2 * px;
		ctx.strokeStyle = '#ffffff';
		ctx.stroke();
		//arrows
		ctx.fillStyle = '#ffffff';
		for (var direction of [-1, 1]) {
			ctx.beginPath();
			ctx.moveTo(split_x + direction * 9 * px, handle_y);
			ctx.lineTo(split_x + direction * 3 * px, handle_y - 5 * px);
			ctx.lineTo(split_x + direction * 3 * px, handle_y + 5 * px);
			ctx.closePath();
			ctx.fill();
		}

		//labels
		this.render_compare_label(ctx, data.label_left, split_x - 8 * px, view_top, true);
		this.render_compare_label(ctx, data.label_right, split_x + 8 * px, view_top, false);

		ctx.restore();
	}

	render_compare_label(ctx, text, x, view_top, right_align) {
		if (text == undefined || text == '')
			return;
		var px = 1 / config.ZOOM;
		var box_width = ctx.measureText(text).width + 12 * px;
		var box_height = 20 * px;
		var box_x = right_align ? x - box_width : x;
		var box_y = view_top + 8 * px;

		ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
		ctx.fillRect(box_x, box_y, box_width, box_height);
		ctx.fillStyle = '#ffffff';
		ctx.fillText(text, box_x + 6 * px, box_y + box_height / 2);
	}

	render_overlay() {
		var render_class = config.TOOL.name;
		var render_function = "render_overlay";

		if (
			typeof this.Base_gui.GUI_tools.tools_modules[render_class].object[
				render_function
			] != "undefined"
		) {
			this.Base_gui.GUI_tools.tools_modules[render_class].object[
				render_function
			](this.ctx);
		}
	}

	/**
	 * LEGACY: use create_new_canvas();
	 */
	createNewCanvas(ctx, h, w) {
		this.create_new_canvas(ctx, w, h);
	}

	/**
	 * Creates a fresh new canvas with the same height and width as the provided one
	 * @param {canvas.context|null} ctx
	 * @param {number} [width]
	 * @param {number} [height]
	 */
	create_new_canvas(ctx, width, height) {
		const newCanvas = document.createElement("canvas");
		if(width){
			newCanvas.width = width;
		}
		else{
			newCanvas.width = ctx.canvas.width;
		}

		if(height){
			newCanvas.height = height;
		}
		else{
			newCanvas.height = ctx.canvas.height;
		}

		return newCanvas;
	}

	/**
	 * LEGACY: use render_objects()
	 */
	renderObjects(ctx, tempCanvas, layers, prepare, shouldSkip) {
		this.render_objects(ctx, tempCanvas, layers, prepare, shouldSkip);
	}

	/**
	 * Renders objects based on the provided layers
	 * @param {canvas.context} ctx - Main canvas context where it needs to be rendered
	 * @param {canvas} tempCanvas - A temporary canvas which is a copy of the original canvas, but will be used if there will be needed to isolate an effect from others
	 * @param {Object[]} layers - Array of layers
	 * @param {Function} prepare - An optional function to prepare temporary and main canvases before the render if needed
	 * @param {Function} shouldSkip - An optional boolean function for skipping those layers which are not needed to be rendered
	 */
	render_objects(ctx, tempCanvas, layers, prepare, shouldSkip) {
		// Temporary canvas is needed only for clip masking. If not provided, shared one is created when needed.
		let tempCtx = null;
		let group_opened = false;
		const get_temp_ctx = () => {
			if (tempCtx == null) {
				if (tempCanvas == null) {
					tempCanvas = this.get_temp_canvas();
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

			// Adjustment layers clipped to this layer change only this layer
			const clipped = this.get_clipped_adjustments(layers, i);
			if (clipped.length > 0) {
				this.render_clipped_adjustments(ctx, layer, clipped.filter((item) => !shouldSkip || !shouldSkip(item)));
				i -= clipped.length;
				continue;
			}
			if (this.is_adjustment(layer)) {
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
				tempCtx.globalCompositeOperation = layer.composition;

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
				ctx.globalCompositeOperation = layer.composition;
				this.render_object(ctx, layer);
			}
		}

	}

	/**
	 * returns shared temporary canvas of document size, cleared. Used for clip masking during render.
	 *
	 * @returns {canvas}
	 */
	get_temp_canvas() {
		var width = Math.max(1, config.WIDTH);
		var height = Math.max(1, config.HEIGHT);
		if (this.temp_canvas == null || this.temp_canvas.width != width || this.temp_canvas.height != height) {
			this.temp_canvas = this.create_new_canvas(null, width, height);
		}
		else {
			var temp_ctx = this.temp_canvas.getContext("2d");
			temp_ctx.reset();
		}
		return this.temp_canvas;
	}

	/**
	 * forces layers in render cache to be rendered again on next frame
	 */
	invalidate_render_cache() {
		this.render_cache = null;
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
		const prepare = () => {
			ctx.save();
		};

		const plan = this.get_render_cache_plan(layers_sorted);
		if (plan == null) {
			this.render_cache = null;
			this.render_objects(ctx, null, layers_sorted, prepare);
			return;
		}

		const view_key = [
			ctx.canvas.width, ctx.canvas.height, config.WIDTH, config.HEIGHT,
			ctx.getTransform().toString(), ctx.imageSmoothingEnabled, this.disabled_filter_id,
		].join('|');
		if (this.render_cache == null) {
			this.render_cache = {
				below: { canvas: null, key: null },
				above: { canvas: null, key: null },
			};
		}

		prepare();

		//layers below active: also any composition, because they are rendered from transparent like main canvas
		if (plan.below.length > 0) {
			this.draw_cached_layers(ctx, this.render_cache.below, plan.below, view_key);
		}

		//active layer, with adjustment layers clipped to it
		if (plan.active.length > 1) {
			this.render_objects(ctx, null, plan.active, prepare);
		}
		else {
			ctx.globalAlpha = plan.active[0].opacity / 100;
			ctx.globalCompositeOperation = plan.active[0].composition;
			this.render_object(ctx, plan.active[0]);
		}

		//layers above active
		if (plan.above.length > 0) {
			if (plan.above_cacheable) {
				this.draw_cached_layers(ctx, this.render_cache.above, plan.above, view_key);
			}
			else {
				this.render_cache.above = { canvas: null, key: null };
				this.render_objects(ctx, null, plan.above, prepare);
			}
		}
	}

	/**
	 * decides if render cache can be used, returns layers split by active layer or null
	 *
	 * @param {Object[]} layers_sorted
	 * @returns {{below: Object[], active: Object[], above: Object[], above_cacheable: boolean}|null}
	 */
	get_render_cache_plan(layers_sorted) {
		if (this.render_cache_enabled !== true || config.layer == null) {
			return null;
		}
		//while painting on layer mask, draft layer is rendered as part of target layer, which changes every frame
		const active_id = config.layer._mask_target_id != null ? config.layer._mask_target_id : config.layer.id;
		layers_sorted = layers_sorted.filter((layer) => layer._mask_target_id == null);
		const index = layers_sorted.findIndex((layer) => layer.id == active_id);
		if (index == -1) {
			return null;
		}
		//layer and adjustment layers clipped to it are rendered together
		const is_clipped = (layer) => layer != null && this.is_adjustment(layer) && layer.composition === "source-atop";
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
		if (above.length + below.length < 2) {
			//nothing to gain
			return null;
		}
		//clip masking groups and unset composition depend on neighbour layers, don't split them
		if (base.composition == null || (base.composition === "source-atop" && !this.is_adjustment(base))
			|| (above.length > 0 && above[above.length - 1].composition === "source-atop")) {
			return null;
		}
		return {
			below: below,
			active: active,
			above: above,
			//cache is drawn with source-over, so it equals rendering layers directly only if they use it too.
			//adjustment layers need pixels below them.
			above_cacheable: above.every((layer) => layer.composition === "source-over" && !this.is_adjustment(layer)),
		};
	}

	/**
	 * draws layers from cache, renders cache again if layers or view changed
	 */
	draw_cached_layers(ctx, cache, layers, view_key) {
		const key = view_key + '#' + layers.map((layer) => this.get_layer_signature(layer)).join('#');
		if (cache.canvas == null || cache.canvas.width != ctx.canvas.width || cache.canvas.height != ctx.canvas.height) {
			cache.canvas = this.create_new_canvas(ctx);
			cache.key = null;
		}
		if (cache.key !== key) {
			const cache_ctx = cache.canvas.getContext("2d");
			cache_ctx.reset();
			cache_ctx.setTransform(ctx.getTransform());
			cache_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
			cache_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
			this.render_objects(cache_ctx, null, layers, () => {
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
			params, filters,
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

	render_preview(layers) {
		var w = this.Base_gui.GUI_preview.PREVIEW_SIZE.w;
		var h = this.Base_gui.GUI_preview.PREVIEW_SIZE.h;
		this.preview_pending = false;
		this.last_preview_time = performance.now();

		this.ctx_preview.save();
		this.ctx_preview.clearRect(0, 0, w, h);

		const newCanvas = this.create_new_canvas(this.ctx_preview);
		newCanvas.getContext("2d").scale(w / config.WIDTH, h / config.HEIGHT);
		this.render_objects(this.ctx_preview, newCanvas, layers, () => {
			this.ctx_preview.save();
			//prepare scale
			this.ctx_preview.scale(w / config.WIDTH, h / config.HEIGHT);
		});

		this.ctx_preview.restore();
		this.Base_gui.GUI_preview.render_preview_active_zone();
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
		if (object._mask_target_id != null && this.rendering_mask_draft !== object) {
			//draft of painting tool on layer mask: shown as part of target layer, see render_mask_preview()
			return;
		}

		if (this.is_adjustment(object)) {
			this.render_adjustment(ctx, object);
			return;
		}

		if (object._clip_selection === true && this.Selection.has_selection()) {
			//draft of painting tool, shown inside pixel selection only (see Base_tools_class.start_draft_in_selection)
			var temp = this.Selection.get_temp_canvas(2, ctx.canvas.width, ctx.canvas.height);
			var temp_ctx = temp.getContext('2d');
			temp_ctx.setTransform(ctx.getTransform());
			object._clip_selection = false;
			try {
				this.render_object(temp_ctx, object, is_preview);
			}
			finally {
				object._clip_selection = true;
			}
			this.Selection.clip_context(temp_ctx);
			ctx.save();
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.drawImage(temp, 0, 0);
			ctx.restore();
			return;
		}

		this.pre_render_object(ctx, object);

		//example with canvas object - other types should overwrite this method
		if (object.type == "image") {
			//image - default behavior
			var mask_preview = this.get_mask_preview(object);
			if (mask_preview != null) {
				//layer mask is being painted: rendered in screen resolution
				this.render_mask_preview(ctx, object, mask_preview);
			}
			else {
				ctx.save();
				this.draw_layer_source(ctx, object, this.get_image_render_source(object));
				ctx.restore();
			}
		} else {
			//call render function from other module
			var render_class = object.render_function[0];
			var render_function = object.render_function[1];
			if (
				typeof this.Base_gui.GUI_tools.tools_modules[render_class] !=
				"undefined"
			) {
				this.Base_gui.GUI_tools.tools_modules[render_class].object[
					render_function
				](ctx, object, is_preview);
			} else {
				this.render_success = false;
				console.log("Error: unknown layer type: " + object.type);
			}
		}

		this.after_render_object(ctx, object);
	}

	//adjustment layers

	/**
	 * true if layer changes colors of layers below it, instead of drawing something
	 *
	 * @param {object} layer
	 * @returns {boolean}
	 */
	is_adjustment(layer) {
		return layer != null && layer.type == 'adjustment';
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
		if (this.is_adjustment(layers[index]) || layers[index].composition === 'source-atop') {
			return result;
		}
		for (var i = index - 1; i >= 0 && layers[i].composition === 'source-atop'; i--) {
			if (!this.is_adjustment(layers[i])) {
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
		var canvas = this.adjustment_temp;
		if (canvas == null || canvas.width != width || canvas.height != height) {
			canvas = this.adjustment_temp = this.create_new_canvas(null, width, height);
		}
		var temp_ctx = canvas.getContext('2d');
		temp_ctx.reset();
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
		ctx.globalCompositeOperation = layer.composition;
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
		if (this.has_active_mask(layer)) {
			mask = this.get_screen_mask(ctx, layer, this.get_mask_preview(layer));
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

	//layer masks

	/**
	 * true if layer of this type can have mask
	 */
	can_have_mask(layer) {
		return layer != null && (layer.type == 'image' || layer.type == 'adjustment');
	}

	/**
	 * true if tools and effects can edit pixels of layer: image layer, or mask of adjustment layer. Use
	 * get_pixel_source() to read them.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {boolean}
	 */
	has_pixels(layer) {
		layer = layer || config.layer;
		return layer != null && (layer.type == 'image' || this.is_mask_edit(layer));
	}

	/**
	 * draws image of image layer with layer position, size and rotation. Changes ctx transform.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {CanvasImageSource} source layer pixels
	 */
	draw_layer_source(ctx, layer, source) {
		ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
		ctx.rotate((layer.rotate * Math.PI) / 180);
		ctx.drawImage(source, -layer.width / 2, -layer.height / 2, layer.width, layer.height);
	}

	/**
	 * true if layer is rendered through its mask
	 *
	 * @param {object} layer
	 * @returns {boolean}
	 */
	has_active_mask(layer) {
		return this.can_have_mask(layer) && layer.mask != null && layer.mask_enabled !== false;
	}

	/**
	 * true if layer mask is edited instead of layer pixels: tools and effects get gray view of mask from
	 * get_pixel_source(), and Update_layer_image_action saves result into mask. Adjustment layer has only mask, so
	 * it is always edited.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {boolean}
	 */
	is_mask_edit(layer) {
		layer = layer || config.layer;
		if (!this.can_have_mask(layer) || layer.mask == null) {
			return false;
		}
		return this.is_adjustment(layer) || this.mask_edit_layer_id == layer.id;
	}

	/**
	 * selects what is edited on layer with mask: mask (true) or pixels. Not part of history, like tool selection.
	 *
	 * @param {int} layer_id
	 * @param {boolean} enabled
	 */
	set_mask_edit(layer_id, enabled) {
		this.mask_edit_layer_id = enabled ? parseInt(layer_id) : null;
		config.need_render = true;
		this.refresh_gui();
	}

	/**
	 * returns image that tools and effects edit for image layer: layer pixels, or gray view of mask
	 * (white = visible) if mask is edited (see is_mask_edit()). Read only.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {CanvasImageSource}
	 */
	get_pixel_source(layer) {
		layer = layer || config.layer;
		if (this.is_mask_edit(layer)) {
			return mask_to_gray(layer.mask);
		}
		return layer.link;
	}

	/**
	 * Returns action that changes layer mask same way as layer pixels are changed by geometry change (flip, crop,
	 * resize, skew), or null if layer has no mask. Use it in same history step as pixel change.
	 *
	 * @param {object} layer
	 * @param {int} width new pixels size
	 * @param {int} height
	 * @param {function} draw function(ctx, mask) draws mask on new canvas, same way as layer pixels
	 * @returns {Update_layer_image_action|null}
	 */
	get_mask_transform_action(layer, width, height, draw) {
		if (!this.can_have_mask(layer) || layer.mask == null) {
			return null;
		}
		var mask = transform_mask(layer.mask, width, height, draw);
		return new app.Actions.Update_layer_image_action(mask, layer.id, null, { selection: false, target: 'mask' });
	}

	/**
	 * returns image to draw for image layer: pixels (or tool preview) multiplied by mask
	 *
	 * @param {object} layer
	 * @returns {CanvasImageSource}
	 */
	get_image_render_source(layer) {
		//link_canvas: live preview of tool, shown through pixel selection. If mask is edited, it is preview of
		//mask (see render_mask_preview()), not shown while mask is disabled.
		var source = layer.link_canvas != null && !this.is_mask_preview_canvas(layer)
			? this.Selection.get_render_source(layer) : layer.link;
		if (!this.has_active_mask(layer) || source == null || source.complete === false || !source.width) {
			return source;
		}
		if (source !== layer.link) {
			//tool preview changes every frame
			this.mask_temp = apply_mask(source, layer.mask, this.mask_temp);
			return this.mask_temp;
		}
		var cache = layer._mask_render;
		if (cache == null || cache.link !== layer.link || cache.mask !== layer.mask) {
			cache = layer._mask_render = {
				link: layer.link,
				mask: layer.mask,
				canvas: apply_mask(layer.link, layer.mask),
			};
		}
		return cache.canvas;
	}

	/**
	 * returns info about mask being painted on image layer, or null
	 *
	 * @param {object} layer
	 * @returns {{draft: object|null}|null}
	 */
	get_mask_preview(layer) {
		if (!this.has_active_mask(layer)) {
			return null;
		}
		var draft = layer._mask_draft;
		if (draft != null) {
			if (config.layers.indexOf(draft) != -1 && draft._mask_target_id == layer.id) {
				return { draft: draft };
			}
			delete layer._mask_draft;
		}
		if (this.is_mask_preview_canvas(layer)) {
			//tool preview (e.g. erase) of gray view of mask
			return { draft: null };
		}
		return null;
	}

	/**
	 * true if layer.link_canvas (live tool preview) is gray view of mask, not pixels
	 */
	is_mask_preview_canvas(layer) {
		return layer.link_canvas != null && layer.link_canvas_mask !== false && this.is_mask_edit(layer);
	}

	/**
	 * Renders image layer whose mask is being painted (tool preview or draft layer of brush, pencil, gradient),
	 * in resolution of target canvas: gray view of mask with changes is converted to mask values only for
	 * visible pixels, so it is fast enough for every frame.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {{draft: object|null}} preview see get_mask_preview()
	 */
	render_mask_preview(ctx, layer, preview) {
		var mask = this.get_screen_mask(ctx, layer, preview);
		if (mask == null) {
			return;
		}
		var width = mask.width;
		var height = mask.height;

		//layer pixels through mask
		var b = this.get_mask_temp_canvas(1, width, height);
		var b_ctx = b.getContext('2d');
		b_ctx.save();
		b_ctx.setTransform(new DOMMatrix().translateSelf(-mask.x, -mask.y).multiplySelf(ctx.getTransform()));
		b_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		this.draw_layer_source(b_ctx, layer, layer.link);
		b_ctx.restore();
		b_ctx.globalCompositeOperation = 'destination-in';
		b_ctx.drawImage(mask.canvas, 0, 0, width, height, 0, 0, width, height);
		b_ctx.globalCompositeOperation = 'source-over';

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(b, 0, 0, width, height, mask.x, mask.y, width, height);
		ctx.restore();
	}

	/**
	 * Renders layer mask in resolution of target canvas, only visible part.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {{draft: object|null}|null} preview mask is being painted, see get_mask_preview()
	 * @returns {{canvas: HTMLCanvasElement, x: int, y: int, width: int, height: int}|null} position on ctx canvas.
	 *     Mask is in top left part of canvas, alpha = value. Canvas is reused for next mask. null if not visible.
	 */
	get_screen_mask(ctx, layer, preview) {
		var matrix = ctx.getTransform();
		var pixels_matrix = matrix.multiply(this.Selection.get_layer_matrix(layer));
		var w = layer.width_original || layer.width;
		var h = layer.height_original || layer.height;
		var points = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => pixels_matrix.transformPoint(new DOMPoint(x, y)));
		var left = Math.max(0, Math.floor(Math.min(...points.map((p) => p.x))));
		var top = Math.max(0, Math.floor(Math.min(...points.map((p) => p.y))));
		var right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...points.map((p) => p.x))));
		var bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...points.map((p) => p.y))));
		if (right <= left || bottom <= top) {
			return null;
		}
		var width = right - left;
		var height = bottom - top;
		var offset = new DOMMatrix().translateSelf(-left, -top).multiplySelf(matrix);
		var result = { canvas: null, x: left, y: top, width: width, height: height };

		if (preview == null) {
			var canvas = result.canvas = this.get_mask_temp_canvas(2, width, height);
			var mask_ctx = canvas.getContext('2d');
			mask_ctx.save();
			mask_ctx.setTransform(offset);
			mask_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
			this.draw_layer_source(mask_ctx, layer, layer.mask);
			mask_ctx.restore();
			return result;
		}

		//gray view of mask with changes
		var a = this.get_mask_temp_canvas(0, width, height);
		var a_ctx = a.getContext('2d', { willReadFrequently: true });
		a_ctx.save();
		a_ctx.setTransform(offset);
		a_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		if (preview.draft != null) {
			var draft = preview.draft;
			this.draw_layer_source(a_ctx, layer, mask_to_gray(layer.mask));
			a_ctx.setTransform(offset);
			a_ctx.globalAlpha = draft.opacity == null ? 1 : draft.opacity / 100;
			a_ctx.globalCompositeOperation = draft.composition || 'source-over';
			this.rendering_mask_draft = draft;
			try {
				this.render_object(a_ctx, draft);
			}
			finally {
				this.rendering_mask_draft = null;
			}
		}
		else {
			this.draw_layer_source(a_ctx, layer, this.Selection.get_render_source(layer));
		}
		a_ctx.restore();
		//to mask values
		var image_data = a_ctx.getImageData(0, 0, width, height);
		gray_data_to_mask(image_data.data);
		a_ctx.putImageData(image_data, 0, 0);
		result.canvas = a;
		return result;
	}

	/**
	 * returns reused temporary canvas for mask preview, at least of given size, transparent
	 */
	get_mask_temp_canvas(index, width, height) {
		var canvas = this.mask_temp_canvases[index];
		if (canvas == null || canvas.width < width || canvas.height < height) {
			canvas = document.createElement('canvas');
			canvas.width = Math.max(width, canvas ? canvas.width : 0);
			canvas.height = Math.max(height, canvas ? canvas.height : 0);
			this.mask_temp_canvases[index] = canvas;
		}
		else {
			var ctx = canvas.getContext('2d', { willReadFrequently: index == 0 });
			ctx.reset();
		}
		return canvas;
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
	 */
	apply_render_filters(ctx, object, method) {
		for (var i in object.filters) {
			var filter = object.filters[i];
			if (filter.id == this.disabled_filter_id) {
				continue;
			}
			filter.name = filter.name.replace("drop-shadow", "shadow");

			var filter_modules = this.get_filter_modules(filter.name);
			if (filter_modules.length == 0) {
				this.render_success = false;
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
			var modules = this.Base_gui.modules;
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

	/**
	 * creates new layer
	 *
	 * @param {array} settings
	 * @param {boolean} can_automate
	 */
	async insert(settings, can_automate = true) {
		return app.State.do_action(
			new app.Actions.Insert_layer_action(settings, can_automate)
		);
	}

	/**
	 * autoresize layer, based on dimensions, up - always, if 1 layer - down.
	 *
	 * @param {int} width
	 * @param {int} height
	 * @param {int} layer_id
	 * @param {boolean} can_automate
	 */
	async autoresize(width, height, layer_id, can_automate = true) {
		return app.State.do_action(
			new app.Actions.Autoresize_canvas_action(
				width,
				height,
				layer_id,
				can_automate
			)
		);
	}

	/**
	 * returns layer
	 *
	 * @param {int} id
	 * @returns {object}
	 */
	get_layer(id) {
		if (id == undefined) {
			id = config.layer.id;
		}
		for (var i in config.layers) {
			if (config.layers[i].id == id) {
				return config.layers[i];
			}
		}
		alertify.error("Error: can not find layer with id:" + id);
		return null;
	}

	/**
	 * removes layer
	 *
	 * @param {int} id
	 * @param {boolean} force - Force to delete first layer?
	 */
	async delete(id, force) {
		return app.State.do_action(new app.Actions.Delete_layer_action(id, force));
	}

	/*
	 * removes all layers
	 */
	async reset_layers(auto_insert) {
		return app.State.do_action(
			new app.Actions.Reset_layers_action(auto_insert)
		);
	}

	/**
	 * toggle layer visibility
	 *
	 * @param {int} id
	 */
	async toggle_visibility(id) {
		return app.State.do_action(
			new app.Actions.Toggle_layer_visibility_action(id)
		);
	}

	/*
	 * renew layers HTML
	 */
	refresh_gui() {
		this.Base_gui.GUI_layers.render_layers();
	}

	/**
	 * marks layer as selected, active
	 *
	 * @param {int} id
	 */
	async select(id) {
		return app.State.do_action(new app.Actions.Select_layer_action(id));
	}

	/**
	 * change layer opacity
	 *
	 * @param {int} id
	 * @param {int} value 0-100
	 */
	async set_opacity(id, value) {
		value = parseInt(value);
		if (value < 0 || value > 100) {
			//reset
			value = 100;
		}
		return app.State.do_action(
			new app.Actions.Update_layer_action(id, {
				opacity: value,
			})
		);
	}

	/**
	 * clear layer data
	 *
	 * @param {int} id
	 */
	async layer_clear(id) {
		return app.State.do_action(new app.Actions.Clear_layer_action(id));
	}

	/**
	 * move layer up or down
	 *
	 * @param {int} id
	 * @param {int} direction
	 */
	async move(id, direction) {
		return app.State.do_action(
			new app.Actions.Reorder_layer_action(id, direction)
		);
	}

	/**
	 * clone and sort.
	 */
	get_sorted_layers() {
		return config.layers.concat().sort(
			//sort function
			(a, b) => b.order - a.order
		);
	}

	/**
	 * checks if layer empty
	 *
	 * @param {int} id
	 * @returns {Boolean}
	 */
	is_layer_empty(id) {
		var link = this.get_layer(id);

		if (
			(link.width == 0 || link.width === null) &&
			(link.height == 0 || link.height === null) &&
			link.data == null
		) {
			return true;
		}

		return false;
	}

	/**
	 * find next layer
	 *
	 * @param {int} id layer id
	 * @returns {layer|null}
	 */
	find_next(id) {
		id = parseInt(id);
		var link = this.get_layer(id);
		var layers_sorted = this.get_sorted_layers();

		var last = null;
		for (var i = layers_sorted.length - 1; i >= 0; i--) {
			var value = layers_sorted[i];

			if (last != null && last.id == link.id) {
				return value;
			}
			last = value;
		}

		return null;
	}

	/**
	 * find previous layer
	 *
	 * @param {int} id layer id
	 * @returns {layer|null}
	 */
	find_previous(id) {
		id = parseInt(id);
		var link = this.get_layer(id);
		var layers_sorted = this.get_sorted_layers();

		var last = null;
		for (var i in layers_sorted) {
			var value = layers_sorted[i];

			if (last != null && last.id == link.id) {
				return value;
			}
			last = value;
		}

		return null;
	}

	/**
	 * returns global position, for example if canvas is zoomed, it will convert relative mouse position to absolute
	 * at 100% zoom.
	 *
	 * @param {int} x
	 * @param {int} y
	 * @returns {object} keys: x, y
	 */
	get_world_coords(x, y) {
		return zoomView.toWorld(x, y);
	}

	/**
	 * register new live filter
	 *
	 * @param {int} layer_id
	 * @param {string} name
	 * @param {object} params
	 */
	add_filter(layer_id, name, params) {
		return app.State.do_action(
			new app.Actions.Add_layer_filter_action(layer_id, name, params)
		);
	}

	/**
	 * delete live filter
	 *
	 * @param {int} layer_id
	 * @param {string} filter_id
	 */
	delete_filter(layer_id, filter_id) {
		return app.State.do_action(
			new app.Actions.Delete_layer_filter_action(layer_id, filter_id)
		);
	}

	/**
	 * exports all layers to canvas for saving
	 *
	 * @param {canvas.context} ctx
	 * @param {int} layer_id Optional
	 * @param {boolean} is_preview Optional
	 */
	convert_layers_to_canvas(ctx, layer_id = null, is_preview = true) {
		const newCanvas = this.create_new_canvas(ctx);
		const layers_sorted = this.get_sorted_layers();
		this.render_objects(ctx, newCanvas, layers_sorted, ()=>{
			ctx.save();
		}, (value) => {
			if (value.visible == false || value.type == null) {
				return true;
			}
			if (layer_id != null && value.id != layer_id) {
				return true;
			}
		});
	}
	/**
	 * exports (active) layer to canvas for saving
	 *
	 * @param {int} layer_id or current layer by default
	 * @param {boolean} actual_area used for resized image. Default is false. If true, returns pixels to edit, not
	 *     rendered layer: for image layer whose mask is edited (is_mask_edit()), gray view of mask.
	 * @param {boolean} can_trim default is true
	 * @returns {canvas}
	 */
	convert_layer_to_canvas(layer_id, actual_area = false, can_trim) {
		if (actual_area == null) actual_area = false;
		if (layer_id == null) layer_id = config.layer.id;
		var link = this.get_layer(layer_id);
		var offset_x = 0;
		var offset_y = 0;
		var pixels_only = actual_area === true && this.has_pixels(link);

		//create tmp canvas
		var canvas = document.createElement("canvas");
		if (pixels_only) {
			canvas.width = link.width_original;
			canvas.height = link.height_original;
			can_trim = false;
		} else {
			canvas.width = Math.max(link.width, config.WIDTH);
			canvas.height = Math.max(link.height, config.HEIGHT);
		}

		//add data
		if (pixels_only) {
			//pixels to edit: layer pixels, or gray view of mask if mask is edited
			canvas.getContext("2d").drawImage(this.get_pixel_source(link), 0, 0);
		} else {
			this.render_object(canvas.getContext("2d"), link);
		}

		//trim
		if ((can_trim == true || can_trim == undefined) && link.type != null) {
			var trim_info = this.Image_trim.get_trim_info(layer_id);
			if (
				trim_info.left > 0 ||
				trim_info.top > 0 ||
				trim_info.right > 0 ||
				trim_info.bottom > 0
			) {
				offset_x = trim_info.left;
				offset_y = trim_info.top;

				var w = canvas.width - trim_info.left - trim_info.right;
				var h = canvas.height - trim_info.top - trim_info.bottom;
				if (w > 1 && h > 1) {
					this.Helper.change_canvas_size(canvas, w, h, offset_x, offset_y);
				}
			}
		}

		canvas.dataset.x = offset_x;
		canvas.dataset.y = offset_y;

		return canvas;
	}

	/**
	 * updates layer image data
	 *
	 * @param {canvas} canvas
	 * @param {int} layer_id (optional)
	 */
	update_layer_image(canvas, layer_id) {
		return app.State.do_action(
			new app.Actions.Update_layer_image_action(canvas, layer_id)
		);
	}

	/**
	 * returns canvas dimensions.
	 *
	 * @returns {object}
	 */
	get_dimensions() {
		return {
			width: config.WIDTH,
			height: config.HEIGHT,
		};
	}

	/**
	 * returns all layers
	 *
	 * @returns {array}
	 */
	get_layers() {
		return config.layers;
	}

	/**
	 * disabled filter by id
	 *
	 * @param filter_id
	 */
	disable_filter(filter_id) {
		this.disabled_filter_id = filter_id;
	}

	/**
	 * finds layer filter by filter ID
	 *
	 * @param filter_id
	 * @param filter_name
	 * @param layer_id
	 * @returns {object}
	 */
	find_filter_by_id(filter_id, filter_name, layer_id) {
		if (typeof layer_id == "undefined") {
			var layer = config.layer;
		} else {
			var layer = this.get_layer(layer_id);
		}

		var filter = {};
		for (var i in layer.filters) {
			if (
				layer.filters[i].name == filter_name &&
				layer.filters[i].id == filter_id
			) {
				return layer.filters[i].params;
			}
		}

		return filter;
	}
}

export default Base_layers_class;
