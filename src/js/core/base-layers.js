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
import Layer_masks_class from "./layers/layer-masks.js";
import Layers_renderer_class from "./layers/layer-renderer.js";
import Layer_filter_renderer_class from "./layers/layer-filter-renderer.js";
import Layer_style_renderer_class from "./layers/layer-style-renderer.js";
import { PASS_THROUGH, is_group, get_parent, get_ancestors, get_descendants, sort_layers, get_children, get_siblings,
	is_layer_visible, is_locked, get_insert_parent_id, get_position_beside, get_position_above, get_position_inside,
	get_layers_below } from "./../libs/layer-groups.js";
import { render_compare_preview } from "./../libs/compare-preview.js";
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
 * - composition (string) - blend mode or other way to combine layer with layers below, see modules/layer/composition.js
 * - clipped (bool) - layer is visible only inside of pixels of the nearest layer below that is not clipped (same group),
 *   and is blended only with it and other layers clipped to it. Then composition can be only blend mode.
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

		this.masks = new Layer_masks_class(this);
		this.renderer = new Layers_renderer_class(this);
		this.filter_renderer = new Layer_filter_renderer_class(this);
		this.style_renderer = new Layer_style_renderer_class(this);
		//other selected layers, see get_selected_layers()
		this.extra_selection = null;
		//draft layer of painting tool rendered into layer mask, see Layer_masks_class.get_screen_mask()
		this.rendering_mask_draft = null;

		//preview canvas is updated less often while dragging, see render_preview()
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

		if (this.filter_renderer.filter_cache_moved && !this.renderer.is_dragging()) {
			//dragging ended: render layers with filters at exact position
			this.filter_renderer.filter_cache_moved = false;
			this.renderer.render_cache = null;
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
			}
			if (this.Base_gui.GUI_preview.zoom_data.move_pos != null) {
				//move visible window
				var pos = this.Base_gui.GUI_preview.zoom_data.move_pos;
				var pos_global = zoomView.toScreen(pos);
				zoomView.move(-pos_global.x, -pos_global.y);
				this.Base_gui.GUI_preview.zoom_data.move_pos = null;
			}

			//prepare
			this.pre_render();

			//take data
			var layers_sorted = this.renderer.get_screen_layers();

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
				render_compare_preview(this.ctx, this.compare_preview);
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
			if (this.renderer.is_dragging() && performance.now() - this.last_preview_time < this.PREVIEW_DRAG_INTERVAL) {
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
		else if (this.preview_pending && !this.renderer.is_dragging()) {
			this.render_preview(this.renderer.get_screen_layers());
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

	//layer groups

	is_group(layer) {
		return is_group(layer);
	}

	/**
	 * true if layer is group whose layers are blended with everything below it, not only with each other
	 */
	is_pass_through(layer) {
		//layer filters and styles need result of whole group, clipped group is drawn inside of layer below
		return is_group(layer) && !layer.clipped && (layer.composition == null || layer.composition === PASS_THROUGH)
			&& layer.filters.length == 0 && !this.has_styles(layer);
	}

	/**
	 * returns composition of layer that is drawn as one object: value for globalCompositeOperation, or one of
	 * CUSTOM_BLEND_MODES. To draw with it use render_composed().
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
		return is_locked(config.layers, layer);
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

	//see libs/layer-groups.js

	get_siblings(layer) {
		return get_siblings(config.layers, layer);
	}

	/**
	 * @param {object|null} group null for layers that are not in group
	 */
	get_children(group) {
		return get_children(config.layers, group);
	}

	is_layer_visible(layer) {
		return is_layer_visible(config.layers, layer);
	}

	/**
	 * Returns id of group for new layer: active group (if it is not collapsed), or group of active layer.
	 *
	 * @returns {int} 0 if not in group
	 */
	get_insert_parent_id() {
		return get_insert_parent_id(config.layers, config.layer);
	}

	/**
	 * @returns {{parent_id: int, order: number}}
	 */
	get_position_beside(layer, above, siblings) {
		return get_position_beside(config.layers, layer, above, siblings);
	}

	/**
	 * @returns {{parent_id: int, order: number}}
	 */
	get_position_above(layer) {
		return get_position_above(config.layers, layer);
	}

	/**
	 * @returns {{parent_id: int, order: number}}
	 */
	get_position_inside(group, top) {
		return get_position_inside(config.layers, group, top);
	}

	/**
	 * returns layers that adjustment layer at this place changes: in pass through group also layers below the group
	 *
	 * @returns {object[]} top first, groups with their layers
	 */
	get_layers_below(layer) {
		return get_layers_below(config.layers, layer, (group) => this.is_pass_through(group));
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

		//small images are enlarged, show their real pixels
		this.ctx_preview.imageSmoothingEnabled = w < config.WIDTH;
		this.ctx_preview.imageSmoothingQuality = "medium";
		this.renderer.is_screen_render = true;
		this.filter_renderer.filter_cache_view = "preview";
		try {
			this.render_objects(this.ctx_preview, null, layers, () => {
				this.ctx_preview.save();
				//prepare scale
				this.ctx_preview.scale(w / config.WIDTH, h / config.HEIGHT);
			});
		}
		finally {
			this.renderer.is_screen_render = false;
			this.filter_renderer.filter_cache_view = "main";
		}

		this.ctx_preview.restore();
	}

	/**
	 * @param {int} max_size
	 * @returns {HTMLCanvasElement} small image of whole document
	 */
	create_thumbnail(max_size) {
		var scale = Math.min(1, max_size / Math.max(config.WIDTH, config.HEIGHT));
		var canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(config.WIDTH * scale));
		canvas.height = Math.max(1, Math.round(config.HEIGHT * scale));
		var ctx = canvas.getContext("2d");
		ctx.imageSmoothingQuality = "medium";
		this.filter_renderer.filter_cache_view = "thumbnail";
		try {
			this.render_objects(ctx, null, this.get_sorted_layers(), () => {
				ctx.save();
				ctx.scale(canvas.width / config.WIDTH, canvas.height / config.HEIGHT);
			}, (layer) => layer.visible == false || layer.type == null);
		}
		finally {
			this.filter_renderer.filter_cache_view = "main";
		}
		return canvas;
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

	//drawing of layers, see core/layers/layer-renderer.js, layer-filter-renderer.js, layer-style-renderer.js

	render_objects(ctx, tempCanvas, layers, prepare, shouldSkip) {
		return this.renderer.render_objects(ctx, tempCanvas, layers, prepare, shouldSkip);
	}

	render_main(ctx, layers_sorted) {
		return this.renderer.render_main(ctx, layers_sorted);
	}

	render_object(ctx, object, is_preview) {
		return this.renderer.render_object(ctx, object, is_preview);
	}

	/**
	 * Draws layer and layers clipped to it, with opacity and composition of layer
	 *
	 * @param {CanvasRenderingContext2D} ctx document coordinates
	 * @param {object} layer
	 * @param {object[]} clipped top first
	 */
	render_clip_group(ctx, layer, clipped) {
		if (layer.visible == false || layer.type == null) {
			//nothing to clip to
			return;
		}
		this.renderer.render_clip_group(ctx, layer, clipped);
	}

	/**
	 * render_object() with opacity and composition of layer
	 */
	render_composed(ctx, layer) {
		this.renderer.draw_composed(ctx, layer, (target_ctx) => this.renderer.render_object(target_ctx, layer));
	}

	invalidate_render_cache() {
		this.renderer.invalidate_render_cache();
	}

	draw_object_content(ctx, object, is_preview) {
		return this.renderer.draw_object_content(ctx, object, is_preview);
	}

	can_have_styles(layer) {
		return this.style_renderer.can_have_styles(layer);
	}

	has_styles(layer) {
		return this.style_renderer.has_styles(layer);
	}

	without_styles(callback) {
		return this.style_renderer.without_styles(callback);
	}

	get_styles_bounds(layer) {
		return this.style_renderer.get_styles_bounds(layer);
	}

	//layer masks, see core/layers/layer-masks.js

	can_have_mask(layer) {
		return this.masks.can_have_mask(layer);
	}

	has_mask_frame(layer) {
		return this.masks.has_mask_frame(layer);
	}

	get_mask_frame(layer, mask) {
		return this.masks.get_mask_frame(layer, mask);
	}

	get_mask_frame_origin(layer) {
		return this.masks.get_mask_frame_origin(layer);
	}

	get_mask_frame_to_pixels_settings(layer, rect) {
		return this.masks.get_mask_frame_to_pixels_settings(layer, rect);
	}

	get_mask_frame_transform_action(layer, matrix, changes) {
		return this.masks.get_mask_frame_transform_action(layer, matrix, changes);
	}

	get_group_mask_move_action(layer, dx, dy) {
		return this.masks.get_group_mask_move_action(layer, dx, dy);
	}

	/**
	 * Returns layer as tools and effects see its pixels. Layer with own mask position (text, vector, group) whose
	 * pixels are only its mask: x, y, width, height... describe mask pixels.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {object}
	 */
	get_pixel_layer(layer) {
		return this.masks.get_pixel_layer(layer);
	}

	/**
	 * true if tools and effects can edit pixels of layer: image layer, or mask of adjustment layer
	 *
	 * @param {object} [layer] active layer by default
	 */
	has_pixels(layer) {
		return this.masks.has_pixels(layer);
	}

	draw_layer_source(ctx, layer, source) {
		this.masks.draw_layer_source(ctx, layer, source);
	}

	has_active_mask(layer) {
		return this.masks.has_active_mask(layer);
	}

	/**
	 * true if layer mask is edited instead of layer pixels
	 *
	 * @param {object} [layer] active layer by default
	 */
	is_mask_edit(layer) {
		return this.masks.is_mask_edit(layer);
	}

	set_mask_edit(layer_id, enabled) {
		this.masks.set_mask_edit(layer_id, enabled);
	}

	/**
	 * returns image that tools and effects edit: layer pixels, or gray view of mask. Read only.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {CanvasImageSource}
	 */
	get_pixel_source(layer) {
		return this.masks.get_pixel_source(layer);
	}

	get_mask_transform_action(layer, width, height, draw) {
		return this.masks.get_mask_transform_action(layer, width, height, draw);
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
		app.Recorder.on_extra_selection();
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
		let layers_sorted = this.get_sorted_layers();
		if (layer_id != null) {
			//one layer, for group with all its layers
			const layer = this.get_layer(layer_id);
			if (layer == null) {
				return;
			}
			layers_sorted = this.renderer.get_frame_layers(layer);
		}
		this.render_objects(ctx, null, layers_sorted, ()=>{
			ctx.save();
		}, (value) => {
			return value.visible == false || value.type == null;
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
