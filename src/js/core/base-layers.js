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
import { normalize_styles, get_styles_margin, render_styles } from "./../libs/layer-styles.js";
import { Filter_cache } from "./../libs/filter-cache.js";
import { PASS_THROUGH, is_group, get_parent, get_ancestors, get_descendants, sort_layers } from "./../libs/layer-groups.js";
import alertify from "./../../../node_modules/alertifyjs/build/alertify.min.js";

var instance = null;

/**
 * Layers class - manages layers. Each layer is object with various types. Keys:
 * - id (int)
 * - link (canvas, or image until first edit) - pixels of image layer. Read only: never draw on it, change
 *   pixels with Update_layer_image_action, which assigns a new canvas. See libs/layer-image.js
 * - parent_id (int) - id of group that layer is in, 0 if not in group
 * - name (string)
 * - type (string)
 * - x (int)
 * - y (int)
 * - width (int)
 * - height (int)
 * - width_original (int)
 * - height_original (int)
 * - visible (bool)
 * - locked (bool) - layer can not be changed, moved or deleted, see is_locked()
 * - is_vector (bool)
 * - hide_selection_if_active (bool)
 * - opacity (0-100)
 * - order (number) - position among layers of same group, higher is above
 * - composition (string)
 * - rotate (int) 0-359
 * - data (various data here)
 * - params (object)
 * - color {hex}
 * - status (string)
 * - filters (array)
 * - render_function (function)
 * - effects_collapsed (bool) - styles and filters are hidden in layers panel
 * - styles (object) - drop shadow, stroke, glow, bevel, overlays..., immutable, see libs/layer-styles.js
 * - _transform_preview (object) - {canvas, x, y, width, height} shown on screen instead of layer (mask of adjustment layer)
 *   while it is transformed, see tools/transform.js
 * - mask (canvas), mask_enabled (bool) - layer mask, see libs/layer-mask.js. Any layer type can have it.
 * - mask_x, mask_y (number) - position of mask of layer other than image or adjustment layer (text, vector, group):
 *   its mask has document pixel size, top left corner at layer.x + mask_x, layer.y + mask_y (group: mask_x, mask_y),
 *   so mask moves with layer. Outside of it layer is hidden. See get_mask_frame(), get_pixel_layer().
 *
 * Layer of type "adjustment" has no pixels, it changes colors of layers below it, see libs/adjustments.js.
 * Its x, y, width, height are only position of its mask, null without mask (then it affects whole document).
 *
 * Layer of type "group" contains layers whose parent_id is its id (see libs/layer-groups.js), also other groups. It has
 * no pixels and position. Composition "pass-through" (default): layers are blended with everything below group. Any
 * other composition: layers are blended only with each other, then result is drawn with composition of group.
 * params.collapsed - layers of group are hidden in layers panel.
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
		this.render_success = null;
		this.disabled_filter_id = null;
		this.compare_preview = null;
		this.Selection = new Base_selection_mask_class();

		//layer masks: id of layer whose mask is edited instead of pixels, see is_mask_edit()
		this.mask_edit_layer_id = null;
		//other selected layers, see get_selected_layers()
		this.extra_selection = null;
		this.rendering_mask_draft = null;
		this.mask_temp = null;
		this.mask_temp_canvases = [];

		//render cache, used while dragging, see render_main()
		this.render_cache_enabled = true;
		this.render_cache = null;
		this.temp_canvases = {};
		this.group_depth = 0;
		this.object_ids = new WeakMap();
		this.object_id_counter = 0;
		this.filter_modules = null;
		this.filter_cache = new Filter_cache(); //see render_filtered()
		this.filter_cache_view = "main";
		this.filter_cache_moved = false; //some results were drawn between pixels while dragging
		this.styles_enabled = true;
		this.is_screen_render = false; //true while main canvas and preview are rendered, not export
		this.normalized_styles = new WeakMap();
		this.preview_pending = false;
		this.last_preview_time = 0;
		this.PREVIEW_DRAG_INTERVAL = 250;
		this.render_paused = 0; //see pause_render()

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
			//only shows active layer, e.g. while painting
			faint: true,
			outline_layers: true,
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

	/**
	 * Stops rendering of main canvas and preview until resume_render(), e.g. while several images are added: each
	 * render would draw (and browser decode again) all large images added so far. Calls can be nested.
	 */
	pause_render() {
		this.render_paused++;
	}

	resume_render() {
		this.render_paused = Math.max(0, this.render_paused - 1);
		if (this.render_paused == 0) {
			config.need_render = true;
		}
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

		if (this.render_paused > 0) {
			//see pause_render(): requested render is done after resume
			requestAnimationFrame(function () {
				_this.render(force);
			});
			return;
		}

		if (
			this.stable_dimensions[0] != config.WIDTH ||
			this.stable_dimensions[1] != config.HEIGHT
		) {
			//dimensions changed - re-init zoom lib
			this.init_zoom_lib();
		}

		if (this.filter_cache_moved && !this.is_dragging()) {
			//dragging ended: render layers with filters at exact position
			this.filter_cache_moved = false;
			this.render_cache = null;
			config.need_render = true;
		}

		if (config.need_render == true) {
			this.render_success = null;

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
				this.Base_selection.draw_selection(this.ctx_overlay);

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
			this.Base_gui.GUI_preview.update_view();

			//reset
			this.after_render();

			this.last_zoom = config.ZOOM;

			this.Base_gui.GUI_object.update();
			this.Base_gui.GUI_status_bar.update();
			this.Base_gui.GUI_status_bar.frame_rendered();
			this.View_ruler.render_ruler();
			if (this.Base_gui.GUI_layers) {
				//pixels and masks can change without layers list update
				this.Base_gui.GUI_layers.update_thumbnails();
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

		//labels, only with result: without it both sides are original
		if (data.image != null) {
			this.render_compare_label(ctx, data.label_left, split_x - 8 * px, view_top, true);
			this.render_compare_label(ctx, data.label_right, split_x + 8 * px, view_top, false);
		}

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
	 * @deprecated use create_new_canvas(ctx, width, height)
	 */
	createNewCanvas(ctx, h, w) {
		console.warn('Layers.createNewCanvas() is deprecated, use Layers.create_new_canvas(ctx, width, height).');
		return this.create_new_canvas(ctx, w, h);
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
	 * @deprecated use render_objects()
	 */
	renderObjects(ctx, tempCanvas, layers, prepare, shouldSkip) {
		console.warn('Layers.renderObjects() is deprecated, use Layers.render_objects().');
		this.render_objects(ctx, tempCanvas, layers, prepare, shouldSkip);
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
				if (!is_group(layer) || !this.is_pass_through(layer) || layer.opacity != 100 || this.has_active_mask(layer)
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
					&& layer.visible != false && this.has_styles(layer)) {
				let first = i;
				while (first > 0 && layers[first - 1].composition === "source-atop") {
					first--;
				}
				this.render_styled_clip_group(ctx, layer,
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

			// Group whose layers are blended with everything below it
			if (this.is_pass_through(layer) && nextLayer?.composition !== "source-atop") {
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
				tempCtx.globalCompositeOperation = this.get_composition(layer);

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
				ctx.globalCompositeOperation = this.get_composition(layer);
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
			canvas = this.create_new_canvas(null, width, height);
			list.length = Math.min(list.length, 1);
		}
		else {
			canvas = list.splice(index, 1)[0];
			canvas.getContext("2d").reset();
		}
		list.unshift(canvas);
		return canvas;
	}

	//layer groups

	is_group(layer) {
		return is_group(layer);
	}

	/**
	 * true if layer is group whose layers are blended with everything below it, not only with each other
	 */
	is_pass_through(layer) {
		//layer filters and styles need result of whole group
		return is_group(layer) && (layer.composition == null || layer.composition === PASS_THROUGH)
			&& layer.filters.length == 0 && !this.has_styles(layer);
	}

	/**
	 * returns value for globalCompositeOperation, when layer is drawn as one object
	 */
	get_composition(layer) {
		return is_group(layer) && (layer.composition == null || layer.composition === PASS_THROUGH)
			? "source-over" : layer.composition;
	}

	/**
	 * returns group that layer is in, or null
	 */
	get_parent(layer) {
		return get_parent(config.layers, layer);
	}

	/**
	 * returns all layers inside of group (also in inner groups), top first
	 */
	get_group_layers(group) {
		return sort_layers(get_descendants(config.layers, group));
	}

	/**
	 * Layer lock (layer.locked): locked layer, and layers of locked group, can not be changed, moved or deleted. Name,
	 * visibility and order in the list can be changed. State.do_action() checks it (actions tell what they change, see
	 * get_changed_layer_ids()), tools check it earlier so nothing is drawn. Changes of whole document (image size,
	 * crop, flatten) ignore it.
	 *
	 * @param {object} layer
	 * @returns {boolean}
	 */
	is_locked(layer) {
		if (layer == null) {
			return false;
		}
		return layer.locked === true || get_ancestors(config.layers, layer).some((group) => group.locked === true);
	}

	/**
	 * shows error if one of layers is locked
	 *
	 * @param {object|int|Array} layers layers or ids, default active layer
	 * @returns {boolean} true if locked
	 */
	warn_if_locked(layers = config.layer) {
		var list = Array.isArray(layers) ? layers : [layers];
		var locked = list.some((item) => this.is_locked(typeof item == 'object' ? item
			: config.layers.find((layer) => layer.id == item)));
		if (locked) {
			alertify.error('Layer is locked.');
		}
		return locked;
	}

	/**
	 * returns layers that are in the same group as given layer, with it, top first
	 */
	get_siblings(layer) {
		return this.get_children(this.get_parent(layer));
	}

	/**
	 * returns layers directly inside of group, top first
	 *
	 * @param {object|null} group null for layers that are not in group
	 */
	get_children(group) {
		return this.get_sorted_layers().filter((layer) => this.get_parent(layer) === group);
	}

	/**
	 * true if layer and all its groups are visible
	 */
	is_layer_visible(layer) {
		return layer.visible != false && get_ancestors(config.layers, layer).every((group) => group.visible != false);
	}

	/**
	 * Returns id of group for new layer: active group (if it is not collapsed), or group of active layer.
	 *
	 * @returns {int} 0 if not in group
	 */
	get_insert_parent_id() {
		var layer = config.layer;
		if (layer == null || !config.layers.includes(layer)) {
			return 0;
		}
		if (is_group(layer) && !layer.params.collapsed) {
			return layer.id;
		}
		return this.get_parent(layer)?.id || 0;
	}

	/**
	 * returns position directly above or below layer, in the same group
	 *
	 * @param {object} layer
	 * @param {boolean} above
	 * @param {object[]} [siblings] layers of the group, top first, e.g. without layer that will be moved
	 * @returns {{parent_id: int, order: number}}
	 */
	get_position_beside(layer, above, siblings) {
		siblings = siblings || this.get_siblings(layer);
		var neighbour = siblings[siblings.indexOf(layer) + (above ? -1 : 1)];
		return {
			parent_id: this.get_parent(layer)?.id || 0,
			order: neighbour ? (layer.order + neighbour.order) / 2 : layer.order + (above ? 1 : -1),
		};
	}

	/**
	 * returns position directly above layer and layers clipped to it
	 *
	 * @param {object} layer
	 * @returns {{parent_id: int, order: number}}
	 */
	get_position_above(layer) {
		var siblings = this.get_siblings(layer);
		var index = siblings.indexOf(layer);
		while (index > 0 && siblings[index - 1].composition === "source-atop") {
			index--;
		}
		return this.get_position_beside(siblings[index], true, siblings);
	}

	/**
	 * returns position inside of group, above or below all its layers
	 *
	 * @param {object} group
	 * @param {boolean} top
	 * @returns {{parent_id: int, order: number}}
	 */
	get_position_inside(group, top) {
		var children = this.get_children(group);
		if (children.length == 0) {
			return { parent_id: group.id, order: group.id };
		}
		return {
			parent_id: group.id,
			order: top ? children[0].order + 1 : children[children.length - 1].order - 1,
		};
	}

	/**
	 * returns layers that adjustment layer at this place changes: in pass through group also layers below the group
	 *
	 * @param {object} layer
	 * @returns {object[]} top first, groups with their layers
	 */
	get_layers_below(layer) {
		var result = [];
		for (var item of [layer, ...get_ancestors(config.layers, layer)]) {
			if (item !== layer && !this.is_pass_through(item)) {
				break;
			}
			var siblings = this.get_siblings(item);
			for (var sibling of siblings.slice(siblings.indexOf(item) + 1)) {
				result.push(sibling, ...this.get_group_layers(sibling));
			}
		}
		return result;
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
		this.render_filtered(ctx, group, [], (target_ctx) => this.render_group_object(target_ctx, group, render_layers));
	}

	/**
	 * render_group() without cache of filters
	 */
	render_group_object(ctx, group, render_layers) {
		if (this.has_styles(group)) {
			this.render_styled(ctx, group, (styled_ctx) => {
				this.render_group_layers(styled_ctx, group, render_layers);
				this.apply_screen_mask(styled_ctx, group);
			});
			return;
		}
		var canvas = this.get_temp_canvas("group", ctx.canvas.width, ctx.canvas.height);
		var temp_ctx = canvas.getContext("2d");
		temp_ctx.setTransform(ctx.getTransform());
		temp_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		temp_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
		this.render_group_layers(temp_ctx, group, render_layers);
		this.apply_screen_mask(temp_ctx, group);

		this.pre_render_object(ctx, group);
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(canvas, 0, 0);
		ctx.restore();
		this.after_render_object(ctx, group);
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
		var has_mask = this.has_active_mask(group);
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
			var mask = this.get_screen_mask(ctx, group, this.get_mask_preview(group));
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
		var layers = this.get_group_layers(group);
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
		this.filter_cache.clear();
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
		this.filter_cache.prune((entry) => config.layers.some((layer) =>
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
			ctx.getTransform().toString(), ctx.imageSmoothingEnabled, this.disabled_filter_id,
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
			if (this.is_pass_through(group)) {
				this.render_pass_through(ctx, group, render_layers);
			}
			else {
				ctx.globalAlpha = group.opacity / 100;
				ctx.globalCompositeOperation = this.get_composition(group);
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
		if (above.length + below.length < 2 && (!is_group(base) || active.length > 1 || base === active_layer)) {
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
				...this.get_group_layers(layer).map((item) => is_group(item) ? [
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

	render_preview(layers) {
		this.preview_pending = false;
		if (!this.Base_gui.GUI_preview.is_visible()) {
			//rendered when panel is opened
			return;
		}
		this.last_preview_time = performance.now();
		this.Base_gui.GUI_preview.update_size();
		var w = this.ctx_preview.canvas.width;
		var h = this.ctx_preview.canvas.height;

		this.ctx_preview.save();
		this.ctx_preview.clearRect(0, 0, w, h);

		const newCanvas = this.create_new_canvas(this.ctx_preview);
		newCanvas.getContext("2d").scale(w / config.WIDTH, h / config.HEIGHT);
		for (const ctx of [this.ctx_preview, newCanvas.getContext("2d")]) {
			//small images are enlarged, show their real pixels
			ctx.imageSmoothingEnabled = w < config.WIDTH;
			ctx.imageSmoothingQuality = "medium";
		}
		this.is_screen_render = true;
		this.filter_cache_view = "preview";
		try {
			this.render_objects(this.ctx_preview, newCanvas, layers, () => {
				this.ctx_preview.save();
				//prepare scale
				this.ctx_preview.scale(w / config.WIDTH, h / config.HEIGHT);
			});
		}
		finally {
			this.is_screen_render = false;
			this.filter_cache_view = "main";
		}

		this.ctx_preview.restore();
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
		if (is_group(object)) {
			this.render_group(ctx, object);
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

		this.render_filtered(ctx, object, [], (target_ctx) => {
			if (this.has_styles(object)) {
				this.render_styled(target_ctx, object, (styled_ctx) => this.draw_object(styled_ctx, object, is_preview));
				return;
			}
			this.pre_render_object(target_ctx, object);
			this.draw_object(target_ctx, object, is_preview);
			this.after_render_object(target_ctx, object);
		});
	}

	//cache of layer filters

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
		var margin = this.is_screen_render && this.render_cache_enabled === true ? this.get_filters_margin(object) : null;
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

		var key = [is_opacity_inside ? ctx.globalAlpha : "", this.disabled_filter_id, this.styles_enabled, ctx.imageSmoothingEnabled, ctx.imageSmoothingQuality,
			matrix.a, matrix.b, matrix.c, matrix.d];
		var canvas_width = ctx.canvas.width;
		var canvas_height = ctx.canvas.height;
		var bounds = { left: 0, top: 0, right: canvas_width, bottom: canvas_height };
		var anchor = { x: 0, y: 0 };
		if (is_movable) {
			key.push(this.get_object_id(object.link), object.width, object.height, object.rotate,
				this.get_object_id(object.mask), object.mask_enabled,
				JSON.stringify(object.filters), JSON.stringify(object.styles));
			anchor = matrix.transformPoint(new DOMPoint(object.x + object.width / 2, object.y + object.height / 2));
			bounds = this.get_filtered_bounds(object, matrix, anchor, margin);
		}
		else {
			key.push(matrix.e, matrix.f, canvas_width, canvas_height,
				...[object, ...clipped].map((layer) => this.get_layer_signature(layer)));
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
			if (!this.is_dragging()) {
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
		var styles = this.get_active_styles(layer);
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
			if (filter.id == this.disabled_filter_id) {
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
			return this.get_group_layers(layer).every((item) => is_group(item)
				? item._mask_draft == null && item.link_canvas == null : this.is_content_stable(item));
		}
		if (layer.link_canvas != null || layer._mask_draft != null || layer._transform_preview != null) {
			return false;
		}
		if (layer.type == "image") {
			return layer.link != null && layer.link.complete !== false;
		}
		return this.is_adjustment(layer) || config.layer == null || layer.id !== config.layer.id;
	}

	/**
	 * draws content of layer (not group or adjustment layer), without its filters and styles
	 */
	draw_object(ctx, object, is_preview) {
		if (object.type != "image" && this.has_active_mask(object)) {
			//vector or text layer through its mask
			this.render_masked(ctx, object, (masked_ctx) => this.draw_object_content(masked_ctx, object, is_preview));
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
	}

	/**
	 * returns image that is shown on screen instead of layer image while free transform is not applied, or null
	 */
	get_transform_preview(layer) {
		return this.is_screen_render && layer._transform_preview != null ? layer._transform_preview : null;
	}

	//layer styles

	/**
	 * true if layer can have styles: shadows, stroke, glows, bevel, overlays
	 */
	can_have_styles(layer) {
		return layer != null && layer.type != null && !this.is_adjustment(layer);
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
			var position = this.get_transform_preview(object) || object;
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
		var get_canvas = (name) => this.get_temp_canvas("style_" + name, width, height);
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
		this.group_depth++;
		canvas_ctx.save();
		try {
			draw(canvas_ctx);
		}
		finally {
			canvas_ctx.restore();
			this.group_depth--;
		}
		if (has_filters && !is_clip_group) {
			var filtered = get_canvas("filtered");
			var filtered_ctx = prepare(filtered);
			this.apply_render_filters(filtered_ctx, object, "render_pre", is_content_filter);
			draw_canvas(filtered_ctx, canvas, 0, 0);
			this.apply_render_filters(filtered_ctx, object, "render_post", is_content_filter);
			canvas = filtered;
		}

		var area = styles.gradient_overlay ? { matrix: canvas_matrix, bounds: this.get_styles_bounds(object) } : null;
		canvas = render_styles(canvas, styles, scale * quality, get_canvas, area);

		this.apply_render_filters(ctx, object, "render_pre", is_shadow);
		draw_canvas(ctx, canvas, left, top, width / quality, height / quality);
		this.apply_render_filters(ctx, object, "render_post", is_shadow);
	}

	/**
	 * returns bounds of layer content in document, for gradient overlay. Group: all its layers.
	 *
	 * @param {object} layer
	 * @returns {{x: number, y: number, width: number, height: number}}
	 */
	get_styles_bounds(layer) {
		var items = is_group(layer) ? this.get_group_layers(layer) : [layer];
		var left = Infinity;
		var top = Infinity;
		var right = -Infinity;
		var bottom = -Infinity;
		for (var item of items) {
			if (is_group(item) || this.is_adjustment(item) || item.type == null || item.visible == false) {
				continue;
			}
			var position = this.get_transform_preview(item) || item;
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
		if (layer.type == "image" && this.has_active_mask(layer)) {
			//caches image with mask on layer itself, not on its copy
			this.get_image_render_source(layer);
		}
		var base = Object.assign({}, layer, {
			styles: null,
			opacity: 100,
			composition: "source-over",
			filters: layer.filters.filter((filter) => !/shadow$/.test(filter.name)),
		});
		ctx.save();
		ctx.globalAlpha = layer.opacity / 100;
		ctx.globalCompositeOperation = this.get_composition(layer);
		this.render_filtered(ctx, layer, clipped, (target_ctx) => {
			this.render_styled(target_ctx, layer, (styled_ctx) => {
				//saved state is restored and saved again during render, one stays at the end
				this.render_items(styled_ctx, null, [...clipped, base], () => styled_ctx.save());
				styled_ctx.restore();
			}, true);
		});
		ctx.restore();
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
		ctx.globalCompositeOperation = this.get_composition(layer);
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
		return layer != null && layer.type != null;
	}

	/**
	 * true if layer mask has own position, not layer pixels: layers other than image and adjustment layer
	 * (text, vector, group), see get_mask_frame()
	 */
	has_mask_frame(layer) {
		return this.can_have_mask(layer) && layer.type != 'image' && layer.type != 'adjustment';
	}

	/**
	 * returns position of mask pixels in document for layer with has_mask_frame(): mask has document pixel size, it
	 * moves with layer
	 *
	 * @param {object} layer
	 * @param {HTMLCanvasElement} [mask] default layer.mask
	 * @returns {{x: number, y: number, width: int, height: int, width_original: int, height_original: int, rotate: int}}
	 */
	get_mask_frame(layer, mask) {
		mask = mask || layer.mask;
		var base = this.get_mask_frame_origin(layer);
		return {
			x: base.x + (layer.mask_x || 0),
			y: base.y + (layer.mask_y || 0),
			width: mask.width,
			height: mask.height,
			width_original: mask.width,
			height_original: mask.height,
			rotate: 0,
		};
	}

	/**
	 * returns point that mask position (mask_x, mask_y) is relative to: layer position, 0 for group
	 */
	get_mask_frame_origin(layer) {
		if (is_group(layer)) {
			return { x: 0, y: 0 };
		}
		return { x: Number(layer.x) || 0, y: Number(layer.y) || 0 };
	}

	/**
	 * Returns settings that convert mask with own position (see get_mask_frame()) to mask of image layer that will have
	 * given position, rotate 0: mask stays at its place in document. Empty object if layer has no such mask.
	 *
	 * @param {object} layer
	 * @param {{x: number, y: number, width: int, height: int}} rect new position and size of layer pixels
	 * @returns {object}
	 */
	get_mask_frame_to_pixels_settings(layer, rect) {
		if (!this.has_mask_frame(layer) || layer.mask == null) {
			return {};
		}
		var frame = this.get_mask_frame(layer);
		var mask = document.createElement('canvas');
		mask.width = Math.max(1, rect.width);
		mask.height = Math.max(1, rect.height);
		mask.getContext('2d').drawImage(layer.mask, frame.x - rect.x, frame.y - rect.y);
		return { mask: mask, mask_x: null, mask_y: null };
	}

	/**
	 * Returns action that moves and scales mask with own position (see get_mask_frame()) together with document change,
	 * e.g. resize of image. null if layer has no such mask.
	 *
	 * @param {object} layer
	 * @param {DOMMatrix} matrix old document coordinates to new ones
	 * @param {object} [changes] new values of layer x, y, if they change in same step
	 * @returns {Update_layer_action|null}
	 */
	get_mask_frame_transform_action(layer, matrix, changes) {
		if (!this.has_mask_frame(layer) || layer.mask == null) {
			return null;
		}
		var frame = this.get_mask_frame(layer);
		var pixels_matrix = DOMMatrix.fromMatrix(matrix).translateSelf(frame.x, frame.y);
		var points = [[0, 0], [frame.width, 0], [0, frame.height], [frame.width, frame.height]]
			.map(([x, y]) => pixels_matrix.transformPoint(new DOMPoint(x, y)));
		var left = Math.floor(Math.min(...points.map((point) => point.x)));
		var top = Math.floor(Math.min(...points.map((point) => point.y)));
		var right = Math.ceil(Math.max(...points.map((point) => point.x)));
		var bottom = Math.ceil(Math.max(...points.map((point) => point.y)));
		var mask = document.createElement('canvas');
		mask.width = Math.max(1, right - left);
		mask.height = Math.max(1, bottom - top);
		var ctx = mask.getContext('2d');
		var mask_matrix = new DOMMatrix().translateSelf(-left, -top).multiplySelf(pixels_matrix);
		ctx.imageSmoothingEnabled = !this.Selection.is_integer_translation(mask_matrix);
		ctx.setTransform(mask_matrix);
		ctx.drawImage(layer.mask, 0, 0);
		var origin = this.get_mask_frame_origin(Object.assign({}, layer, changes));
		return new app.Actions.Update_layer_action(layer.id, {
			mask: mask,
			mask_x: left - origin.x,
			mask_y: top - origin.y,
		});
	}

	/**
	 * Returns action that moves mask with own position of group (see get_mask_frame()), e.g. when its layers are moved.
	 * null if group has no mask.
	 *
	 * @param {object} layer
	 * @param {number} dx
	 * @param {number} dy
	 * @returns {Update_layer_action|null}
	 */
	get_group_mask_move_action(layer, dx, dy) {
		if (!is_group(layer) || layer.mask == null || (dx == 0 && dy == 0)) {
			return null;
		}
		return new app.Actions.Update_layer_action(layer.id, {
			mask_x: (layer.mask_x || 0) + dx,
			mask_y: (layer.mask_y || 0) + dy,
		});
	}

	/**
	 * Returns layer as tools and effects see its pixels: same layer for image and adjustment layer. Layer with own
	 * mask position (text, vector, group, see has_mask_frame()) whose pixels are only its mask: object that reads and
	 * writes this layer, but its x, y, width, height, width_original, height_original and rotate describe mask
	 * pixels. Use it where layer geometry is used together with get_pixel_source().
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {object}
	 */
	get_pixel_layer(layer) {
		layer = layer === undefined ? config.layer : layer;
		if (layer == null || layer._pixel_frame === true || !this.has_mask_frame(layer) || layer.mask == null
			|| typeof layer.mask == 'string') {
			return layer;
		}
		var frame = this.get_mask_frame(layer);
		frame._pixel_frame = true;
		frame._transform_preview = null;
		var in_frame = (key) => Object.prototype.hasOwnProperty.call(frame, key);
		//other properties are read and written on layer itself
		return new Proxy(layer, {
			get: (target, key) => in_frame(key) ? frame[key] : target[key],
			has: (target, key) => in_frame(key) || key in target,
			ownKeys: (target) => [...new Set([...Reflect.ownKeys(target), ...Object.keys(frame)])],
			getOwnPropertyDescriptor: (target, key) => in_frame(key)
				? { value: frame[key], writable: true, enumerable: true, configurable: true }
				: Reflect.getOwnPropertyDescriptor(target, key),
		});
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
		if (!this.can_have_mask(layer) || layer.mask == null || this.has_mask_frame(layer)) {
			//mask with own position: see get_mask_frame_transform_action()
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
		layer = this.get_pixel_layer(layer);
		var transform_preview = this.get_transform_preview(layer);
		if (transform_preview != null) {
			//mask of adjustment layer, free transform is not applied yet
			preview = null;
			layer = Object.assign({}, layer, transform_preview, {
				rotate: 0,
				mask: transform_preview.canvas,
				width_original: transform_preview.canvas.width,
				height_original: transform_preview.canvas.height,
			});
		}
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
	 * Draws layer with own mask position (see has_mask_frame()) through its mask: content is drawn on temporary
	 * canvas of visible mask area, in resolution of ctx canvas.
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates, with opacity, composition and filter of layer
	 * @param {object} layer
	 * @param {function} draw function(ctx) draws layer content, without mask
	 */
	render_masked(ctx, layer, draw) {
		var mask = this.get_screen_mask(ctx, layer, this.get_mask_preview(layer));
		if (mask == null) {
			return;
		}
		var canvas = this.get_mask_temp_canvas(3, mask.width, mask.height);
		var temp_ctx = canvas.getContext('2d');
		temp_ctx.save();
		temp_ctx.setTransform(new DOMMatrix().translateSelf(-mask.x, -mask.y).multiplySelf(ctx.getTransform()));
		temp_ctx.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
		temp_ctx.imageSmoothingQuality = ctx.imageSmoothingQuality;
		try {
			draw(temp_ctx);
		}
		finally {
			temp_ctx.restore();
		}
		temp_ctx.globalCompositeOperation = 'destination-in';
		temp_ctx.drawImage(mask.canvas, 0, 0, mask.width, mask.height, 0, 0, mask.width, mask.height);
		temp_ctx.globalCompositeOperation = 'source-over';

		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(canvas, 0, 0, mask.width, mask.height, mask.x, mask.y, mask.width, mask.height);
		ctx.restore();
	}

	/**
	 * Multiplies pixels of canvas by mask of layer, if it has active mask. Canvas must contain only this layer
	 * (e.g. rendered group).
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 */
	apply_screen_mask(ctx, layer) {
		if (!this.has_active_mask(layer)) {
			return;
		}
		var mask = this.get_screen_mask(ctx, layer, this.get_mask_preview(layer));
		var width = ctx.canvas.width;
		var height = ctx.canvas.height;
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.filter = 'none';
		if (mask == null) {
			ctx.clearRect(0, 0, width, height);
		}
		else {
			//outside of mask: hidden
			ctx.clearRect(0, 0, width, mask.y);
			ctx.clearRect(0, mask.y + mask.height, width, height - mask.y - mask.height);
			ctx.clearRect(0, mask.y, mask.x, mask.height);
			ctx.clearRect(mask.x + mask.width, mask.y, width - mask.x - mask.width, mask.height);
			ctx.globalCompositeOperation = 'destination-in';
			ctx.drawImage(mask.canvas, 0, 0, mask.width, mask.height, mask.x, mask.y, mask.width, mask.height);
		}
		ctx.restore();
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
	 * @param {function} [condition] function(name) returns false to skip filter
	 */
	apply_render_filters(ctx, object, method, condition) {
		for (var i in object.filters) {
			var filter = object.filters[i];
			if (filter.id == this.disabled_filter_id) {
				continue;
			}
			filter.name = filter.name.replace("drop-shadow", "shadow");
			if (condition && !condition(filter.name)) {
				continue;
			}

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
	 * Returns selected layers: active layer first, then other layers that are selected in layers panel together with it
	 * (Ctrl or Shift + click). Only some tools use other layers (free transform).
	 *
	 * @returns {object[]}
	 */
	get_selected_layers() {
		if (config.layer == null) {
			return [];
		}
		var result = [config.layer];
		var extra = this.extra_selection;
		if (extra != null && extra.active_id !== config.layer.id) {
			//other layer became active
			this.extra_selection = extra = null;
		}
		if (extra != null) {
			for (var id of extra.ids) {
				var layer = this.get_layer(id);
				if (layer != null && !result.includes(layer)) {
					result.push(layer);
				}
			}
		}
		return result;
	}

	/**
	 * Returns selected layers (see get_selected_layers()) without layers that are inside of other selected groups, in
	 * order they are shown: top first. Use it for actions on all selected layers.
	 *
	 * @returns {object[]}
	 */
	get_selected_top_layers() {
		var selected = this.get_selected_layers();
		return this.get_sorted_layers().filter((layer) => selected.includes(layer)
			&& !get_ancestors(config.layers, layer).some((group) => selected.includes(group)));
	}

	/**
	 * Returns positions for layers that are moved together to one place: between same neighbours as position, same
	 * sequence.
	 *
	 * @param {object[]} layers top first
	 * @param {{parent_id: int, order: number}} position e.g. from get_position_beside()
	 * @returns {{parent_id: int, order: number}[]}
	 */
	get_positions_for(layers, position) {
		var parent_id = position.parent_id || 0;
		var others = config.layers.filter((layer) => (layer.parent_id || 0) == parent_id && !layers.includes(layer));
		var upper = Math.min(...others.filter((layer) => layer.order > position.order).map((layer) => layer.order));
		var lower = Math.max(...others.filter((layer) => layer.order < position.order).map((layer) => layer.order));
		if (!Number.isFinite(upper)) {
			upper = Math.max(position.order, lower) + 1;
		}
		if (!Number.isFinite(lower)) {
			lower = Math.min(position.order, upper) - 1;
		}
		return layers.map((layer, index) => ({
			parent_id: parent_id,
			order: upper - (upper - lower) * (index + 1) / (layers.length + 1),
		}));
	}

	/**
	 * sets other layers that are selected together with active layer. Not part of history; selection of other active
	 * layer clears them.
	 *
	 * @param {int[]} ids
	 */
	set_extra_selection(ids) {
		ids = ids.map((id) => parseInt(id)).filter((id) => config.layer != null && id !== config.layer.id);
		this.extra_selection = ids.length > 0 ? { active_id: config.layer.id, ids: ids } : null;
		this.Base_gui.GUI_layers.render_layers();
		config.need_render = true;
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
			new app.Actions.Bundle_action('change_opacity', 'Change Opacity', [
				new app.Actions.Update_layer_action(id, {
					opacity: value,
				})
			])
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
	 * clone and sort: top layer first, group is directly before its layers
	 */
	get_sorted_layers() {
		return sort_layers(config.layers);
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
			!is_group(link) &&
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
	 * find previous layer, for group it is layer below it, not inside of it
	 *
	 * @param {int} id layer id
	 * @returns {layer|null}
	 */
	find_previous(id) {
		id = parseInt(id);
		var link = this.get_layer(id);
		var layers_sorted = this.get_sorted_layers();

		if (is_group(link)) {
			var inside = this.get_group_layers(link);
			layers_sorted = layers_sorted.filter((layer) => !inside.includes(layer));
		}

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
		let layers_sorted = this.get_sorted_layers();
		let selected = null;
		if (layer_id != null) {
			//one layer, for group with all its layers
			const layer = this.get_layer(layer_id);
			if (layer == null) {
				return;
			}
			selected = [layer, ...this.get_group_layers(layer)];
			const siblings = this.get_siblings(layer);
			layers_sorted = layers_sorted.filter((item) => siblings.includes(item) || selected.includes(item));
		}
		this.render_objects(ctx, newCanvas, layers_sorted, ()=>{
			ctx.save();
		}, (value) => {
			if (value.visible == false || value.type == null) {
				return true;
			}
			if (selected != null && !selected.includes(value)) {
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
