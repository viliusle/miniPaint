import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_class, { OBJECT_COLOR } from './../core/base-selection.js';
import Base_shape_class from './../core/base-shape.js';
import Base_point_shape_class from './../core/base-point-shape.js';
import GUI_tools_class from './../core/gui/gui-tools.js';
import Line_class from './shapes/line.js';
import { metaDefaults } from './text.js';
import Helper_class from './../libs/helpers.js';
import Dialog_class from './../libs/popup.js';
import { apply_mask } from './../libs/layer-mask.js';
import { is_group } from './../libs/layer-groups.js';
import * as Mask from './../libs/selection-mask.js';
import { transform_image, release_transform } from './../libs/transform-gl.js';
import { get_vector_changes } from './../libs/transform-layers.js';
import { is_path } from './../libs/path.js';
import {
	get_default_warp,
	get_quad_matrix,
	invert_matrix,
	apply_matrix,
	get_warped_point,
	drag_warp_surface,
	get_layer_geometry,
	create_mesh,
	get_bounds,
	find_image_point,
	get_item_shape,
	get_document_matrix,
	get_quad_frame,
	set_quad_frame,
} from './../libs/transform-mesh.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

//screen pixels
const HANDLE_SIZE = 9;
const HANDLE_DISTANCE = 12;
const HANDLE_DISTANCE_TOUCH = 20;
//limits of result
const MAX_SIDE = 16384;
const MAX_PIXELS = 120 * 1000 * 1000;
const MAX_PREVIEW_PIXELS = 8 * 1000 * 1000;

//unit space positions of handles: corners (same order as quad), then middles of top, right, bottom, left side
const HANDLES = [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];

//number fields of tool: position, size and rotation of box, see get_quad_frame()
const FRAME_KEYS = ['x', 'y', 'width', 'height', 'angle'];

/**
 * Free transform: handles on canvas (or number fields) change position, size, rotation, skew, perspective and warp of
 * box with transformed content. Result is only shown (layer._transform_preview) until it is applied: Enter, "Apply"
 * button, or other tool, layer or menu item selected. Escape cancels.
 *
 * What is transformed:
 * - selected pixels of image layer, if something is selected (and layer mask is not edited): they are cut out of layer
 *   and put on new place, selection follows them, layer mask stays.
 * - otherwise all selected layers (Ctrl or Shift + click in layers panel), with all layers of selected groups. Image
 *   layers with their masks, masks of adjustment layers, and vector layers (text, shapes, brush...).
 *
 * Simple move, resize and rotation change only layer properties. Otherwise layer gets new pixels, in document resolution.
 * Vector layers stay editable if their kind allows the change (see libs/transform-layers.js), otherwise user is asked to
 * convert them to pixels.
 */
class Transform_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.GUI_tools = new GUI_tools_class();
		this.Helper = new Helper_class();
		this.POP = new Dialog_class();
		this.ctx = ctx;
		this.name = 'transform';
		this.session = null;
		this.drag = null;
		this.busy = false;
		this.input_key = null; //number field that is being changed, see set_frame()
		this.preview_pending = false;
		this.failed_key = null; //layers that could not be transformed, see update_session()
		this.snap_line_info = { x: null, y: null };
		this.return_tool = null; //tool that started transformation, see start_drag()
		this.box_cache = null; //see get_layers_box()

		//own handles are used
		this.Base_selection = new Base_selection_class(ctx, {
			enable_background: false,
			enable_borders: false,
			enable_controls: false,
			enable_rotation: false,
			enable_move: false,
			data_function: () => null,
		}, this.name);
	}

	load() {
		this.default_events();

		//capture: these keys have other meaning while there are changes
		document.addEventListener('keydown', (event) => {
			if (config.TOOL.name == this.name && this.session != null && !this.Helper.is_input(event.target)
				&& document.querySelectorAll('#popups .popup').length == 0 && this.on_key(event)) {
				event.preventDefault();
				event.stopPropagation();
			}
		}, true);
	}

	//tool events

	on_activate() {
		this.session = null;
		this.failed_key = null;
		this.return_tool = null;
		config.need_render = true;
	}

	on_leave() {
		this.return_tool = null;
		var session = this.close_session();
		if (session != null) {
			//separate history step, after tool is changed
			this.busy = true;
			setTimeout(() => this.apply(session), 0);
		}
	}

	on_params_update(data) {
		if (data.key == 'apply' || data.key == 'reset') {
			//buttons
			this.get_attributes()[data.key] = true;
			this.GUI_tools.show_action_attributes();
			this.update_inputs();
			if (this.busy) {
				return;
			}
			this.failed_key = null;
			if (this.update_session() == null) {
				this.show_layer_error();
			}
			else if (data.key == 'apply') {
				this.finish_and_return();
			}
			else {
				this.cancel();
				this.return_to_tool();
			}
		}
		else if (FRAME_KEYS.includes(data.key)) {
			this.set_frame(data.key, data.value);
		}
		else if (data.key == 'mode') {
			this.update_inputs();
		}
		config.need_render = true;
	}

	get_attributes() {
		return config.TOOLS.find((tool) => tool.name == this.name).attributes;
	}

	get_mode() {
		return this.get_attributes().mode.value;
	}

	show_layer_error() {
		if (this.Base_layers.warn_if_locked(this.get_target_layers())) {
			return;
		}
		alertify.error('Nothing to transform. Select a layer with content.');
	}

	/**
	 * Applies changes that are not applied yet. Also called before menu item is used.
	 *
	 * @returns {Promise|null} null if there is nothing to apply
	 */
	finish_changes() {
		var session = this.close_session();
		return session != null ? this.apply(session) : null;
	}

	/**
	 * applies changes, then activates tool that started transformation (if any)
	 */
	finish_and_return() {
		return Promise.resolve(this.finish_changes()).then(() => this.return_to_tool());
	}

	/**
	 * activates tool that started transformation with handle of its box, like move tool in Photoshop
	 */
	return_to_tool() {
		var key = this.return_tool;
		this.return_tool = null;
		if (key != null && config.TOOL.name == this.name) {
			return app.GUI.GUI_tools.activate_tool(key);
		}
	}

	//session: transformation of selected layers or pixels

	/**
	 * starts session for selected layers, or ends it if they were changed
	 *
	 * @returns {object|null} null if nothing can be transformed
	 */
	update_session() {
		var session = this.session;
		if (session != null) {
			if (!this.is_unchanged(session)) {
				//e.g. undo, or layer was deleted
				var had_changes = session.shape !== session.original;
				this.session = null;
				this.drag = null;
				this.clear_preview(session);
				if (had_changes) {
					alertify.error('Layer was changed, transformation was canceled.');
				}
			}
			else if (session.selection_key != this.get_selection_key() || session.selection_mask !== app.Selection.mask) {
				//other layer or pixels selected
				this.finish_changes();
			}
		}
		if (this.session == null && !this.busy) {
			//not again every frame, if nothing can be transformed
			var key = this.get_selection_key() + '|' + this.get_target_layers()
				.map((layer) => this.get_layer_key(layer) + (this.Base_layers.is_locked(layer) ? 'L' : '')).join('|');
			if (key !== this.failed_key) {
				this.session = this.create_session();
				this.failed_key = this.session == null ? key : null;
				if (this.session != null) {
					this.update_inputs();
				}
			}
		}
		return this.session;
	}

	get_selection_key() {
		return this.Base_layers.get_selected_layers().map((layer) => layer.id).join(',');
	}

	/**
	 * returns layers to transform: selected layers, layers of selected groups
	 */
	get_target_layers() {
		var result = [];
		for (var layer of this.Base_layers.get_selected_layers()) {
			var list = is_group(layer) ? this.Base_layers.get_group_layers(layer) : [layer];
			for (var item of list) {
				if (!is_group(item) && item.type != null && !result.includes(item)) {
					result.push(item);
				}
			}
		}
		return result;
	}

	create_session() {
		var layers = this.get_target_layers();
		if (layers.length == 0 || layers.some((layer) => this.Base_layers.is_locked(layer))) {
			return null;
		}
		var float = layers.length == 1 ? this.create_float(layers[0]) : null;
		var items = float != null ? [float.item] : layers.map((layer) => this.create_item(layer)).filter((item) => item != null);
		if (items.length == 0) {
			return null;
		}

		//box with handles: own box of one layer, or rectangle around all
		var quad;
		if (items.length == 1 && items[0].box != null) {
			quad = items[0].box;
		}
		else {
			var rects = items.map((item) => this.get_item_rect(item));
			var left = Math.min(...rects.map((rect) => rect.x));
			var top = Math.min(...rects.map((rect) => rect.y));
			var right = Math.max(...rects.map((rect) => rect.x + rect.width));
			var bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
			quad = [[left, top], [right, top], [right, bottom], [left, bottom]];
		}
		var box_matrix = new DOMMatrix([quad[1][0] - quad[0][0], quad[1][1] - quad[0][1],
			quad[3][0] - quad[0][0], quad[3][1] - quad[0][1], quad[0][0], quad[0][1]]);
		if (Math.abs(box_matrix.a * box_matrix.d - box_matrix.b * box_matrix.c) < 1e-9) {
			return null;
		}
		var inverse = box_matrix.inverse();
		for (var item of items) {
			var source = inverse.multiply(item.matrix).scaleSelf(item.width, item.height);
			item.source = [source.a, source.b, source.c, source.d, source.e, source.f];
		}
		var shape = { quad: quad, warp: null };
		return {
			selection_key: this.get_selection_key(),
			selection_mask: app.Selection.mask,
			items: items,
			float: float,
			original: shape,
			shape: shape,
			steps: [], //previous shapes, for undo
		};
	}

	/**
	 * @returns {object|null} what is transformed in layer: image (pixels), position in document, and things to check if
	 *     layer is changed by something else
	 */
	create_item(layer) {
		var item = {
			layer: layer,
			kind: null, //image, adjustment (only mask), vector
			key: this.get_layer_key(layer),
			link: layer.link,
			mask: layer.mask,
			data: layer.data,
			params: layer.params,
			image: null, //source pixels
			matrix: null, //image pixels -> document
			width: 0,
			height: 0,
			box: null, //own box: quad in document
		};
		var box_of_pixels = () => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
			var point = item.matrix.transformPoint(new DOMPoint(x * item.width, y * item.height));
			return [point.x, point.y];
		});

		if (layer.type == 'image') {
			if (layer.link == null || layer.link.complete === false || !(layer.width > 0 && layer.height > 0)) {
				return null;
			}
			item.kind = 'image';
			item.image = layer.link;
			item.width = layer.width_original || layer.width;
			item.height = layer.height_original || layer.height;
			item.matrix = app.Selection.get_layer_matrix(layer);
			item.box = box_of_pixels();
			return item;
		}
		if (this.Base_layers.is_adjustment(layer)) {
			if (layer.mask == null || layer.x == null || !(layer.width > 0 && layer.height > 0)) {
				return null;
			}
			item.kind = 'adjustment';
			item.image = layer.mask;
			item.width = layer.width_original || layer.width;
			item.height = layer.height_original || layer.height;
			item.matrix = app.Selection.get_layer_matrix(layer);
			item.box = box_of_pixels();
			return item;
		}

		//vector layer: its pixels are used only if it can not stay vector
		var raster = this.rasterize(layer);
		if (raster == null) {
			return null;
		}
		item.kind = 'vector';
		item.vector_kind = this.get_vector_kind(layer);
		item.image = raster.canvas;
		item.width = raster.canvas.width;
		item.height = raster.canvas.height;
		item.matrix = new DOMMatrix().translateSelf(raster.x, raster.y);
		if ((item.vector_kind == 'rect' || item.vector_kind == 'text') && layer.width > 0 && layer.height > 0) {
			var matrix = app.Selection.get_box_matrix(layer);
			item.box = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
				var point = matrix.transformPoint(new DOMPoint(x, y));
				return [point.x, point.y];
			});
		}
		return item;
	}

	/**
	 * returns rectangle around item in document
	 */
	get_item_rect(item) {
		var points = item.box || [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
			var point = item.matrix.transformPoint(new DOMPoint(x * item.width, y * item.height));
			return [point.x, point.y];
		});
		var xs = points.map((point) => point[0]);
		var ys = points.map((point) => point[1]);
		var left = Math.min(...xs);
		var top = Math.min(...ys);
		return { x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
	}

	/**
	 * returns box that new transformation of selected layers would have (see create_session()), e.g. for move tool.
	 * Layer is rasterized only when it changes.
	 *
	 * @returns {{x: number, y: number, width: number, height: number, rotate: number}|null} rotation around center
	 */
	get_layers_box() {
		var layers = this.get_target_layers();
		var refs = layers.flatMap((layer) => [layer, layer.link, layer.mask, layer.data, layer.params,
			this.get_layer_key(layer)]);
		var cache = this.box_cache;
		if (cache != null && cache.refs.length == refs.length && cache.refs.every((value, i) => value === refs[i])) {
			return cache.box;
		}
		var items = layers.map((layer) => this.create_item(layer)).filter((item) => item != null);
		var box = null;
		if (items.length == 1 && items[0].box != null) {
			//own box of one layer, can be rotated
			var [p0, p1, , p3] = items[0].box;
			var [center_x, center_y] = this.get_center(items[0].box);
			var width = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
			var height = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
			box = {
				x: center_x - width / 2,
				y: center_y - height / 2,
				width: width,
				height: height,
				rotate: Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI,
			};
		}
		else if (items.length > 0) {
			var rects = items.map((item) => this.get_item_rect(item));
			var left = Math.min(...rects.map((rect) => rect.x));
			var top = Math.min(...rects.map((rect) => rect.y));
			box = {
				x: left,
				y: top,
				width: Math.max(...rects.map((rect) => rect.x + rect.width)) - left,
				height: Math.max(...rects.map((rect) => rect.y + rect.height)) - top,
				rotate: 0,
			};
		}
		this.box_cache = { refs: refs, box: box };
		return box;
	}

	/**
	 * returns kind of vector layer for libs/transform-layers.js
	 */
	get_vector_kind(layer) {
		var name = layer.render_function != null ? layer.render_function[0] : layer.type;
		var module = this.GUI_tools.tools_modules[name];
		var tool = module != null ? module.object : null;
		if (tool instanceof Line_class) {
			return 'line';
		}
		if (tool instanceof Base_point_shape_class) {
			return Array.isArray(layer.data) ? 'points' : is_path(layer.data) ? 'path' : 'curve';
		}
		if (tool instanceof Base_shape_class) {
			return layer.rotate === null ? null : 'rect';
		}
		if (layer.type == 'text') {
			return 'text';
		}
		if (layer.type == 'brush') {
			return 'strokes';
		}
		return null;
	}

	/**
	 * draws vector layer (without styles and filters) into pixels
	 *
	 * @returns {{canvas: HTMLCanvasElement, x: int, y: int}|null} null if layer is empty
	 */
	rasterize(layer) {
		if (layer.x == null || layer.y == null) {
			return null;
		}
		//area where layer can be: whole document, and place of layer with margin
		var size = Math.max(Math.abs(layer.width || 0), Math.abs(layer.height || 0));
		var margin = size + 100 + 4 * Math.max(0, ...['size', 'border_size', 'stroke_size']
			.map((key) => parseFloat(layer.params && layer.params[key]) || 0));
		var left = Math.max(-config.WIDTH, Math.floor(Math.min(0, layer.x - margin)));
		var top = Math.max(-config.HEIGHT, Math.floor(Math.min(0, layer.y - margin)));
		var right = Math.min(config.WIDTH * 2, Math.ceil(Math.max(config.WIDTH, layer.x + margin)));
		var bottom = Math.min(config.HEIGHT * 2, Math.ceil(Math.max(config.HEIGHT, layer.y + margin)));
		if ((right - left) * (bottom - top) > MAX_PIXELS) {
			return null;
		}
		var canvas = document.createElement('canvas');
		canvas.width = right - left;
		canvas.height = bottom - top;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.translate(-left, -top);
		//without mask: it stays at its place
		this.Base_layers.without_styles(() => this.Base_layers.draw_object_content(ctx, layer, false));
		ctx.setTransform(1, 0, 0, 1, 0, 0);

		//trim
		var data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		var min_x = canvas.width, min_y = canvas.height, max_x = -1, max_y = -1;
		for (var y = 0; y < canvas.height; y++) {
			var row = y * canvas.width * 4;
			for (var x = 0; x < canvas.width; x++) {
				if (data[row + x * 4 + 3] > 0) {
					if (x < min_x) min_x = x;
					if (x > max_x) max_x = x;
					if (y < min_y) min_y = y;
					max_y = y;
				}
			}
		}
		if (max_x < 0) {
			return null;
		}
		var result = document.createElement('canvas');
		result.width = max_x - min_x + 1;
		result.height = max_y - min_y + 1;
		result.getContext('2d').drawImage(canvas, -min_x, -min_y);
		return { canvas: result, x: left + min_x, y: top + min_y };
	}

	/**
	 * Selected pixels of image layer: they are transformed, rest of layer stays.
	 *
	 * @returns {object|null} null if nothing is selected on this layer
	 */
	create_float(layer) {
		var selection = app.Selection.mask;
		if (selection == null || layer.type != 'image' || this.Base_layers.is_mask_edit(layer) || layer.link == null
			|| layer.link.complete === false || !(layer.width > 0 && layer.height > 0)) {
			return null;
		}
		var item = this.create_item(layer);
		var layer_rect = this.get_item_rect(item);
		var left = Math.max(selection.x, Math.floor(layer_rect.x));
		var top = Math.max(selection.y, Math.floor(layer_rect.y));
		var right = Math.min(selection.x + selection.width, Math.ceil(layer_rect.x + layer_rect.width));
		var bottom = Math.min(selection.y + selection.height, Math.ceil(layer_rect.y + layer_rect.height));
		if (right <= left || bottom <= top) {
			return null;
		}
		var rect = { x: left, y: top, width: right - left, height: bottom - top };
		var selection_canvas = document.createElement('canvas');
		selection_canvas.width = rect.width;
		selection_canvas.height = rect.height;
		selection_canvas.getContext('2d').drawImage(Mask.to_canvas(selection), selection.x - rect.x, selection.y - rect.y);

		//selected pixels, in document
		var canvas = document.createElement('canvas');
		canvas.width = rect.width;
		canvas.height = rect.height;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.setTransform(new DOMMatrix().translateSelf(-rect.x, -rect.y).multiplySelf(item.matrix));
		ctx.imageSmoothingEnabled = !app.Selection.is_integer_translation(ctx.getTransform());
		ctx.drawImage(layer.link, 0, 0);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalCompositeOperation = 'destination-in';
		ctx.drawImage(selection_canvas, 0, 0);
		var data = ctx.getImageData(0, 0, rect.width, rect.height).data;
		var is_empty = true;
		for (var i = 3; i < data.length; i += 4) {
			if (data[i] > 0) {
				is_empty = false;
				break;
			}
		}
		if (is_empty) {
			return null;
		}

		//rest of layer
		var rest = document.createElement('canvas');
		rest.width = item.width;
		rest.height = item.height;
		var rest_ctx = rest.getContext('2d');
		rest_ctx.drawImage(layer.link, 0, 0);
		rest_ctx.globalCompositeOperation = 'destination-out';
		rest_ctx.drawImage(app.Selection.get_layer_mask(layer), 0, 0);

		return {
			layer: layer,
			layer_matrix: item.matrix,
			layer_rect: layer_rect,
			selection: selection,
			selection_canvas: selection_canvas,
			rest: rest,
			item: Object.assign(item, {
				kind: 'float',
				image: canvas,
				width: rect.width,
				height: rect.height,
				matrix: new DOMMatrix().translateSelf(rect.x, rect.y),
				box: [[rect.x, rect.y], [right, rect.y], [right, bottom], [rect.x, bottom]],
			}),
		};
	}

	get_layer_key(layer) {
		return [layer.x, layer.y, layer.width, layer.height, layer.rotate, layer.type].join(',');
	}

	is_unchanged(session) {
		if (session.float != null && app.Selection.mask !== session.float.selection) {
			return false;
		}
		return session.items.every((item) => {
			var layer = item.layer;
			return config.layers.includes(layer) && layer.link === item.link && layer.mask === item.mask
				&& layer.data === item.data && layer.params === item.params && this.get_layer_key(layer) == item.key;
		});
	}

	/**
	 * ends session
	 *
	 * @returns {object|null} session, if it has changes that can be applied
	 */
	close_session() {
		var session = this.session;
		this.session = null;
		this.drag = null;
		this.input_key = null;
		this.snap_line_info = { x: null, y: null };
		if (session == null) {
			return null;
		}
		this.clear_preview(session);
		return session.shape !== session.original && this.is_unchanged(session) ? session : null;
	}

	clear_preview(session) {
		for (var item of session.items) {
			delete item.layer._transform_preview;
		}
		if (session.float != null) {
			app.Selection.set_hidden(false);
		}
		release_transform();
		config.need_render = true;
	}

	cancel() {
		if (this.session != null) {
			this.clear_preview(this.session);
		}
		this.session = null;
		this.drag = null;
		this.input_key = null;
		this.snap_line_info = { x: null, y: null };
		config.need_render = true;
	}

	/**
	 * changes shape, if it is possible
	 *
	 * @param {object} shape {quad, warp}
	 * @returns {boolean}
	 */
	set_shape(shape) {
		var values = [...shape.quad, ...(shape.warp || [])].flat();
		var bounds = values.every((value) => isFinite(value)) ? get_bounds(shape) : null;
		if (bounds == null || bounds.width > MAX_SIDE || bounds.height > MAX_SIDE
			|| bounds.width * bounds.height > MAX_PIXELS) {
			return false;
		}
		this.session.shape = shape;
		this.session.bounds = bounds;
		this.update_inputs();
		this.schedule_preview();
		return true;
	}

	/**
	 * preview is drawn once per frame, mouse events can be more often
	 */
	schedule_preview() {
		if (this.preview_pending) {
			return;
		}
		this.preview_pending = true;
		requestAnimationFrame(() => {
			this.preview_pending = false;
			if (this.session != null) {
				this.render_preview();
			}
		});
	}

	/**
	 * draws result in resolution of screen
	 */
	render_preview() {
		var session = this.session;
		var { shape, original, bounds } = session;
		if (shape === original) {
			this.clear_preview(session);
			return;
		}
		var scale = Math.min(1, config.ZOOM, Math.sqrt(MAX_PREVIEW_PIXELS / (bounds.width * bounds.height)));
		session.preview_scale = scale;
		if (session.float != null) {
			this.render_float_preview(session, scale);
			config.need_render = true;
			return;
		}
		for (var item of session.items) {
			var item_shape = get_item_shape(shape, item.source);
			var rect = get_bounds(item_shape);
			if (rect == null) {
				delete item.layer._transform_preview;
				continue;
			}
			if (item.preview_source == null) {
				item.preview_source = item.kind == 'image' && this.Base_layers.has_active_mask(item.layer)
					? apply_mask(item.image, item.layer.mask) : item.image;
			}
			var canvas = transform_image(item.preview_source, item_shape, rect, scale, item.kind != 'adjustment');
			item.layer._transform_preview = {
				canvas: canvas,
				x: rect.x,
				y: rect.y,
				//canvas size is rounded
				width: canvas.width / scale,
				height: canvas.height / scale,
			};
		}
		config.need_render = true;
	}

	render_float_preview(session, scale) {
		var { canvas, rect } = this.draw_float(session, scale, true);
		session.float.layer._transform_preview = {
			canvas: canvas,
			x: rect.x,
			y: rect.y,
			width: canvas.width / scale,
			height: canvas.height / scale,
		};
		app.Selection.set_hidden(true);
	}

	/**
	 * draws layer with transformed selected pixels
	 *
	 * @param {object} session
	 * @param {number} scale
	 * @param {boolean} [is_preview] layer mask is applied
	 * @returns {{canvas: HTMLCanvasElement, rect: object, float_rect: object, float_shape: object}} rect: position in
	 *     document
	 */
	draw_float(session, scale, is_preview) {
		var float = session.float;
		var layer = float.layer;
		var float_shape = get_item_shape(session.shape, float.item.source);
		var float_rect = get_bounds(float_shape);
		var layer_rect = float.layer_rect;
		var left = Math.min(float_rect.x, Math.floor(layer_rect.x + 0.01));
		var top = Math.min(float_rect.y, Math.floor(layer_rect.y + 0.01));
		var right = Math.max(float_rect.x + float_rect.width, Math.ceil(layer_rect.x + layer_rect.width - 0.01));
		var bottom = Math.max(float_rect.y + float_rect.height, Math.ceil(layer_rect.y + layer_rect.height - 0.01));
		var rect = { x: left, y: top, width: right - left, height: bottom - top };

		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.ceil(rect.width * scale));
		canvas.height = Math.max(1, Math.ceil(rect.height * scale));
		var ctx = canvas.getContext('2d');
		var view = new DOMMatrix().scaleSelf(scale, scale).translateSelf(-rect.x, -rect.y);
		ctx.setTransform(view.multiply(float.layer_matrix));
		ctx.imageSmoothingEnabled = !app.Selection.is_integer_translation(ctx.getTransform());
		ctx.drawImage(float.rest, 0, 0);
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.drawImage(transform_image(float.item.image, float_shape, float_rect, scale),
			Math.round((float_rect.x - rect.x) * scale), Math.round((float_rect.y - rect.y) * scale));
		if (is_preview && this.Base_layers.has_active_mask(layer)) {
			//layer mask stays at its place
			var mask = document.createElement('canvas');
			mask.width = canvas.width;
			mask.height = canvas.height;
			this.draw_extended_mask(mask.getContext('2d'), float, rect, scale);
			ctx.globalCompositeOperation = 'destination-in';
			ctx.drawImage(mask, 0, 0);
		}
		return { canvas: canvas, rect: rect, float_rect: float_rect, float_shape: float_shape };
	}

	/**
	 * draws layer mask on bigger area: same place in document, visible outside of old layer
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {object} float
	 * @param {object} rect area of document
	 * @param {number} scale
	 */
	draw_extended_mask(ctx, float, rect, scale) {
		ctx.save();
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
		ctx.setTransform(new DOMMatrix().scaleSelf(scale, scale).translateSelf(-rect.x, -rect.y).multiplySelf(float.layer_matrix));
		ctx.imageSmoothingEnabled = !app.Selection.is_integer_translation(ctx.getTransform());
		ctx.clearRect(0, 0, float.layer.width_original || float.layer.width, float.layer.height_original || float.layer.height);
		ctx.drawImage(float.layer.mask, 0, 0);
		ctx.restore();
	}

	/**
	 * saves result into layers, one history step
	 */
	async apply(session) {
		this.busy = true;
		try {
			if (!this.is_unchanged(session)) {
				return;
			}
			var actions = session.float != null ? this.get_float_actions(session) : await this.get_actions(session);
			if (actions == null || !this.is_unchanged(session)) {
				return;
			}
			await app.State.do_action(
				new app.Actions.Bundle_action('transform_layer', 'Free Transform', actions)
			);
		}
		finally {
			release_transform();
			this.busy = false;
			config.need_render = true;
		}
	}

	/**
	 * @returns {Promise<Array|null>} null if canceled
	 */
	async get_actions(session) {
		var shape = session.shape;
		var actions = [];
		var to_raster = [];
		var matrix = shape.warp == null ? get_document_matrix(session.original.quad, shape.quad) : null;
		for (var item of session.items) {
			var layer = item.layer;
			var item_shape = get_item_shape(shape, item.source);
			if (item.kind == 'vector') {
				var changes = matrix != null ? this.get_vector_changes(item, matrix) : null;
				if (changes != null) {
					actions.push(new app.Actions.Update_layer_action(layer.id, changes));
				}
				else {
					to_raster.push(item);
				}
				continue;
			}

			var geometry = get_layer_geometry(item_shape);
			if (geometry != null) {
				//layer keeps its pixels
				actions.push(new app.Actions.Update_layer_action(layer.id, {
					x: Math.round(geometry.x),
					y: Math.round(geometry.y),
					width: Math.max(1, Math.round(geometry.width)),
					height: Math.max(1, Math.round(geometry.height)),
					rotate: Math.round(geometry.rotate * 100) / 100 % 360,
				}));
				continue;
			}
			var rect = get_bounds(item_shape);
			if (rect == null) {
				continue;
			}
			if (item.kind == 'image') {
				actions.push(new app.Actions.Update_layer_image_action(transform_image(item.image, item_shape, rect),
					layer.id, null, { selection: false, target: 'link' }));
			}
			var mask_action = this.Base_layers.get_mask_transform_action(layer, rect.width, rect.height, (ctx, mask) => {
				ctx.drawImage(transform_image(mask, item_shape, rect, 1, false), 0, 0);
			});
			if (mask_action != null) {
				actions.push(mask_action);
			}
			actions.push(new app.Actions.Update_layer_action(layer.id, {
				x: rect.x,
				y: rect.y,
				width: rect.width,
				height: rect.height,
				width_original: rect.width,
				height_original: rect.height,
				rotate: 0,
			}));
		}

		if (to_raster.length > 0) {
			if (!await this.confirm_raster(to_raster.map((item) => item.layer))) {
				return null;
			}
			for (var item of to_raster) {
				var item_shape = get_item_shape(shape, item.source);
				var rect = get_bounds(item_shape);
				if (rect == null) {
					continue;
				}
				actions.push(new app.Actions.Update_layer_action(item.layer.id, {
					//mask of vector layer has own position, image layer has mask of its pixels
					...this.Base_layers.get_mask_frame_to_pixels_settings(item.layer, rect),
					type: 'image',
					link: transform_image(item.image, item_shape, rect),
					data: null,
					params: {},
					is_vector: false,
					render_function: null,
					hide_selection_if_active: false,
					status: null,
					x: rect.x,
					y: rect.y,
					width: rect.width,
					height: rect.height,
					width_original: rect.width,
					height_original: rect.height,
					rotate: 0,
				}));
			}
		}
		return actions;
	}

	get_vector_changes(item, matrix) {
		var layer = item.layer;
		if (item.vector_kind == 'strokes') {
			var brush = this.GUI_tools.tools_modules.brush;
			if (brush == null) {
				return null;
			}
			layer = Object.assign({}, layer, { data: brush.object.check_legacy_format(layer.data) });
		}
		return get_vector_changes(layer, item.vector_kind, matrix, { text_size: metaDefaults.size });
	}

	/**
	 * asks if vector layers can be converted to pixels
	 *
	 * @returns {Promise<boolean>}
	 */
	confirm_raster(layers) {
		var names = layers.map((layer) => this.Helper.escapeHtml(layer.name)).join(', ');
		return new Promise((resolve) => {
			this.POP.show({
				title: 'Free Transform',
				params: [
					{ title: '', html: '<span class="trn">This change can not keep layers editable, they will be converted to pixels:</span>' },
					{ title: 'Layers:', html: names },
				],
				on_finish: () => resolve(true),
				on_close: () => resolve(false),
			});
		});
	}

	get_float_actions(session) {
		var float = session.float;
		var layer = float.layer;
		var { canvas, rect, float_rect, float_shape } = this.draw_float(session, 1);
		var actions = [
			new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
		];
		var mask_action = this.Base_layers.get_mask_transform_action(layer, rect.width, rect.height, (ctx) => {
			this.draw_extended_mask(ctx, float, rect, 1);
		});
		if (mask_action != null) {
			actions.push(mask_action);
		}
		actions.push(new app.Actions.Update_layer_action(layer.id, {
			x: rect.x,
			y: rect.y,
			width: rect.width,
			height: rect.height,
			width_original: rect.width,
			height_original: rect.height,
			rotate: 0,
		}));

		//selection follows pixels
		var selection = transform_image(float.selection_canvas, float_shape, float_rect);
		actions.push(new app.Actions.Set_selection_mask_action(
			Mask.from_canvas(selection, float_rect.x, float_rect.y, config.WIDTH, config.HEIGHT)));
		return actions;
	}

	//number fields

	/**
	 * shows position, size and rotation of box in number fields
	 */
	update_inputs() {
		var session = this.session;
		if (session == null) {
			return;
		}
		var frame = get_quad_frame(session.shape.quad);
		var attributes = this.get_attributes();
		for (var key of FRAME_KEYS) {
			var value = key == 'angle' ? Math.round(frame.angle * 10) / 10 : Math.round(frame[key]);
			attributes[key].value = value;
			if (config.TOOL.name != this.name) {
				continue;
			}
			var element = document.querySelector('#action_attributes #' + key);
			if (element != null && !element.contains(document.activeElement)) {
				$(element).uiNumberInput('set_value', value);
			}
		}
	}

	/**
	 * number field changed
	 */
	set_frame(key, value) {
		var session = this.update_session();
		if (session == null) {
			this.show_layer_error();
			return;
		}
		if (!isFinite(value)) {
			return;
		}
		if (this.input_key != key) {
			//one step for typing in the same field
			this.add_step();
			this.input_key = key;
		}
		var frame = get_quad_frame(session.shape.quad);
		var values = {};
		values[key] = value;
		if (key == 'x' || key == 'y') {
			//fields show rounded values
			values[key] = frame[key] + value - Math.round(frame[key]);
		}
		var quad = set_quad_frame(session.shape.quad, values);
		if (quad === session.shape.quad || !this.set_shape({ quad: quad, warp: session.shape.warp })) {
			session.steps.pop();
			this.input_key = null;
		}
	}

	//keyboard

	/**
	 * @returns {boolean} true if key was used
	 */
	on_key(event) {
		var session = this.session;
		var has_changes = session.shape !== session.original;
		var ctrl = event.ctrlKey || event.metaKey;
		var key = event.key;
		var arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

		if (arrows[key] != undefined && !ctrl && !event.altKey) {
			var distance = event.shiftKey ? 10 : 1;
			this.add_step();
			this.move(session.shape, arrows[key][0] * distance, arrows[key][1] * distance);
			return true;
		}
		if (!has_changes) {
			return false;
		}
		if (key == 'Enter') {
			this.finish_and_return();
			return true;
		}
		if (key == 'Escape') {
			this.cancel();
			this.return_to_tool();
			return true;
		}
		if (app.Shortcuts.get_event_command(event) == 'edit/undo.undo') {
			//undo of last drag
			this.drag = null;
			this.set_shape(session.steps.pop() || session.original);
			return true;
		}
		//other shortcuts are same as menu items or tools, changes are applied before them
		return false;
	}

	add_step() {
		this.session.steps.push(this.session.shape);
		this.input_key = null;
	}

	//mouse

	default_dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);
		if (this.drag == null && this.session != null) {
			document.getElementById('main_wrapper').style.cursor = this.get_cursor(this.get_hit(config.mouse.x, config.mouse.y));
		}
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		if (this.busy) {
			return;
		}
		this.failed_key = null;
		if (this.update_session() == null) {
			this.show_layer_error();
			return;
		}
		if (e.cancelable && e.type == 'mousedown') {
			//no native drag and drop
			e.preventDefault();
		}
		if (document.activeElement != null && document.activeElement.closest('#action_attributes')) {
			//number field shows changes again
			document.activeElement.blur();
		}
		var hit = this.get_hit(mouse.x, mouse.y);
		this.drag = {
			hit: hit,
			shape: this.session.shape, //at start
			x: mouse.x,
			y: mouse.y,
			moved: false,
			snap: config.SNAP !== false ? this.get_snap_targets() : null,
		};
		if (hit.type == 'surface') {
			//grabbed point of image
			this.drag.image_point = find_image_point(create_mesh(this.session.shape), mouse.x, mouse.y);
		}
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag == null || this.session == null || mouse.is_drag == false) {
			return;
		}
		var drag = this.drag;
		var dx = mouse.x - drag.x;
		var dy = mouse.y - drag.y;
		if (!drag.moved) {
			if (dx == 0 && dy == 0) {
				return;
			}
			drag.moved = true;
			this.add_step();
		}
		this.snap_line_info = { x: null, y: null };

		if (drag.hit.type == 'move') {
			if (e.shiftKey) {
				//one direction
				if (Math.abs(dx) > Math.abs(dy)) {
					dy = 0;
				}
				else {
					dx = 0;
				}
			}
			[dx, dy] = this.snap_move(drag, Math.round(dx), Math.round(dy), e.shiftKey);
			this.move(drag.shape, dx, dy);
		}
		else if (drag.hit.type == 'rotate') {
			this.rotate(drag.shape, mouse, e.shiftKey);
		}
		else if (drag.hit.type == 'handle') {
			var mode = this.get_mode();
			[dx, dy] = this.snap_handle(drag, dx, dy);
			if (mode == 'Perspective' && drag.hit.index < 4) {
				this.change_perspective(drag.shape, drag.hit.index, dx, dy);
			}
			else if (mode != 'Free' || e.ctrlKey || e.metaKey) {
				this.distort(drag.shape, drag.hit.index, dx, dy);
			}
			else {
				this.scale(drag.shape, drag.hit.index, dx, dy, !e.shiftKey, e.altKey);
			}
		}
		else {
			this.warp(drag, dx, dy);
		}
	}

	mouseup(e) {
		var drag = this.drag;
		this.drag = null;
		if (this.snap_line_info.x != null || this.snap_line_info.y != null) {
			this.snap_line_info = { x: null, y: null };
			config.need_render = true;
		}
		if (drag != null && this.return_tool != null && this.session != null
			&& this.session.shape === this.session.original) {
			//handle of other tool was only clicked
			this.return_to_tool();
		}
	}

	/**
	 * Starts drag of handle that was grabbed in box of other tool (move tool shows box of several layers). That tool is
	 * activated again when changes are applied or canceled. This tool must be active.
	 *
	 * @param {{type: string, index: int}} hit handle or rotate, see get_hit()
	 * @param {string} return_tool
	 */
	start_drag(hit, return_tool) {
		var mouse = config.mouse;
		this.return_tool = return_tool;
		this.failed_key = null;
		if (this.update_session() == null) {
			this.show_layer_error();
			this.return_to_tool();
			return;
		}
		if (!mouse.is_drag) {
			//mouse button was released already
			this.return_to_tool();
			return;
		}
		var attributes = this.get_attributes();
		if (attributes.mode.value != 'Free') {
			attributes.mode.value = 'Free';
			this.GUI_tools.show_action_attributes();
			this.update_inputs();
		}
		this.drag = {
			hit: hit,
			shape: this.session.shape,
			//drag started on other tool
			x: mouse.click_x,
			y: mouse.click_y,
			moved: false,
			snap: config.SNAP !== false ? this.get_snap_targets() : null,
		};
	}

	/**
	 * returns what is at mouse position
	 *
	 * @returns {{type: string, index: int}} type: handle, point (of warp), surface (of warp), move, rotate
	 */
	get_hit(x, y) {
		var is_warp = this.get_mode() == 'Warp';
		var points = is_warp ? this.get_warp_points() : this.get_handles();
		var distance = HANDLE_DISTANCE / config.ZOOM;
		if (config.mouse.is_touch) {
			//small object still must have place for moving
			var side = Math.min(...[0, 1].map((axis) => {
				var values = points.map((point) => point[axis]);
				return Math.max(...values) - Math.min(...values);
			}));
			distance = Math.max(distance, Math.min(HANDLE_DISTANCE_TOUCH / config.ZOOM, side / 4));
		}
		var nearest = -1;
		points.forEach((point, index) => {
			var value = Math.hypot(point[0] - x, point[1] - y);
			if (value < distance) {
				distance = value;
				nearest = index;
			}
		});
		if (nearest != -1) {
			return { type: is_warp ? 'point' : 'handle', index: nearest };
		}
		var mesh = create_mesh(this.session.shape);
		var is_inside = mesh != null && find_image_point(mesh, x, y) != null;
		if (is_warp) {
			return { type: is_inside ? 'surface' : 'none', index: -1 };
		}
		return { type: is_inside ? 'move' : 'rotate', index: -1 };
	}

	get_cursor(hit) {
		return { handle: 'pointer', point: 'pointer', surface: 'move', move: 'move', rotate: 'grab' }[hit.type] || 'default';
	}

	/**
	 * document positions of 8 handles
	 */
	get_handles(shape) {
		var { quad, warp } = shape || this.session.shape;
		var matrix = get_quad_matrix(quad);
		return HANDLES.map(([u, v]) => apply_matrix(matrix, get_warped_point(warp, u, v)));
	}

	/**
	 * document positions of 16 control points
	 */
	get_warp_points() {
		var { quad, warp } = this.session.shape;
		var matrix = get_quad_matrix(quad);
		return (warp || get_default_warp()).map((point) => apply_matrix(matrix, point));
	}

	//snapping to document edges and center, guides, grid and other layers

	get_snap_targets() {
		var targets = { x: [0, config.WIDTH / 2, config.WIDTH], y: [0, config.HEIGHT / 2, config.HEIGHT] };
		if (config.guides_enabled == true) {
			for (var guide of config.guides || []) {
				if (guide.y === null) {
					targets.x.push(guide.x);
				}
				else {
					targets.y.push(guide.y);
				}
			}
		}
		var transformed = this.session.items.map((item) => item.layer);
		for (var layer of config.layers) {
			if (transformed.includes(layer) || is_group(layer) || !this.Base_layers.is_layer_visible(layer)
				|| layer.x == null || layer.y == null || !(layer.width > 0) || !(layer.height > 0)) {
				continue;
			}
			targets.x.push(layer.x, layer.x + layer.width / 2, layer.x + layer.width);
			targets.y.push(layer.y, layer.y + layer.height / 2, layer.y + layer.height);
		}
		return targets;
	}

	/**
	 * finds nearest target for one of values, or nearest grid line for one of grid_values (grid has own snap distance)
	 *
	 * @param {number[]} values
	 * @param {number[]} targets
	 * @param {number[]} grid_values values that snap to grid
	 * @param {boolean} vertical true - x axis
	 * @returns {{offset: number, position: number}|null}
	 */
	find_snap(values, targets, grid_values, vertical) {
		var max_distance = (config.WIDTH + config.HEIGHT) / 2 * 0.01 / config.ZOOM;
		var best = null;
		for (var value of values) {
			for (var target of targets) {
				var distance = Math.abs(target - value);
				if (distance < max_distance && (best == null || distance < Math.abs(best.offset))) {
					best = { offset: target - value, position: target };
				}
			}
		}
		for (var value of grid_values) {
			var grid = this.Base_gui.get_grid_snap(value, vertical);
			if (grid != null && (best == null || grid.distance < Math.abs(best.offset))) {
				best = { offset: grid.position - value, position: grid.position };
			}
		}
		return best;
	}

	set_snap_lines(snap_x, snap_y) {
		this.snap_line_info = {
			x: snap_x ? { start_x: snap_x.position, start_y: 0, end_x: snap_x.position, end_y: config.HEIGHT } : null,
			y: snap_y ? { start_x: 0, start_y: snap_y.position, end_x: config.WIDTH, end_y: snap_y.position } : null,
		};
	}

	/**
	 * moved box: its edges or center go to nearest targets
	 */
	snap_move(drag, dx, dy, one_direction) {
		if (drag.snap == null) {
			return [dx, dy];
		}
		var points = this.get_handles(drag.shape);
		var xs = points.map((point) => point[0] + dx);
		var ys = points.map((point) => point[1] + dy);
		var center = (list) => (Math.min(...list) + Math.max(...list)) / 2;
		var snap_x = one_direction && dx == 0 ? null
			: this.find_snap([Math.min(...xs), center(xs), Math.max(...xs)], drag.snap.x, [Math.min(...xs), Math.max(...xs)], true);
		var snap_y = one_direction && dy == 0 ? null
			: this.find_snap([Math.min(...ys), center(ys), Math.max(...ys)], drag.snap.y, [Math.min(...ys), Math.max(...ys)], false);
		this.set_snap_lines(snap_x, snap_y);
		return [dx + (snap_x ? snap_x.offset : 0), dy + (snap_y ? snap_y.offset : 0)];
	}

	/**
	 * dragged handle goes to nearest targets
	 */
	snap_handle(drag, dx, dy) {
		if (drag.snap == null) {
			return [dx, dy];
		}
		var handle = this.get_handles(drag.shape)[drag.hit.index];
		var snap_x = this.find_snap([handle[0] + dx], drag.snap.x, [handle[0] + dx], true);
		var snap_y = this.find_snap([handle[1] + dy], drag.snap.y, [handle[1] + dy], false);
		this.set_snap_lines(snap_x, snap_y);
		return [dx + (snap_x ? snap_x.offset : 0), dy + (snap_y ? snap_y.offset : 0)];
	}

	//changes of shape

	map_quad(shape, callback) {
		return this.set_shape({ quad: shape.quad.map(callback), warp: shape.warp });
	}

	move(shape, dx, dy) {
		this.map_quad(shape, ([x, y]) => [x + dx, y + dy]);
	}

	get_center(quad) {
		return [0, 1].map((i) => (quad[0][i] + quad[1][i] + quad[2][i] + quad[3][i]) / 4);
	}

	rotate(shape, mouse, snap) {
		var [center_x, center_y] = this.get_center(shape.quad);
		var angle = Math.atan2(mouse.y - center_y, mouse.x - center_x) - Math.atan2(this.drag.y - center_y, this.drag.x - center_x);
		if (snap) {
			var step = Math.PI / 12;
			angle = Math.round(angle / step) * step;
		}
		var cos = Math.cos(angle);
		var sin = Math.sin(angle);
		this.map_quad(shape, ([x, y]) => [
			center_x + (x - center_x) * cos - (y - center_y) * sin,
			center_y + (x - center_x) * sin + (y - center_y) * cos,
		]);
	}

	/**
	 * @param {object} shape at start of drag
	 * @param {int} index handle
	 * @param {number} dx distance from start
	 * @param {number} dy
	 * @param {boolean} keep_ratio
	 * @param {boolean} from_center opposite side also moves
	 */
	scale(shape, index, dx, dy, keep_ratio, from_center) {
		var [p0, p1, p2, p3] = shape.quad;
		var matrix = get_quad_matrix(shape.quad);
		var handle = apply_matrix(matrix, HANDLES[index]);
		var [u, v] = HANDLES[index];
		//this point stays
		var anchor = from_center ? this.get_center(shape.quad) : apply_matrix(matrix, [1 - u, 1 - v]);
		//directions of image sides
		var a = [(p1[0] - p0[0] + p2[0] - p3[0]) / 2, (p1[1] - p0[1] + p2[1] - p3[1]) / 2];
		var b = [(p3[0] - p0[0] + p2[0] - p1[0]) / 2, (p3[1] - p0[1] + p2[1] - p1[1]) / 2];
		var determinant = a[0] * b[1] - a[1] * b[0];
		//vector as parts of a and b
		var split = (x, y) => [(x * b[1] - y * b[0]) / determinant, (y * a[0] - x * a[1]) / determinant];

		var start = [handle[0] - anchor[0], handle[1] - anchor[1]];
		var scale_a = 1;
		var scale_b = 1;
		if (index < 4 && keep_ratio) {
			scale_a = scale_b = 1 + (dx * start[0] + dy * start[1]) / (start[0] * start[0] + start[1] * start[1]);
		}
		else {
			var old_parts = split(start[0], start[1]);
			var parts = split(start[0] + dx, start[1] + dy);
			if (u != 0.5) {
				scale_a = parts[0] / old_parts[0];
			}
			if (v != 0.5) {
				scale_b = parts[1] / old_parts[1];
			}
		}
		this.map_quad(shape, ([x, y]) => {
			var parts = split(x - anchor[0], y - anchor[1]);
			return [
				anchor[0] + parts[0] * scale_a * a[0] + parts[1] * scale_b * b[0],
				anchor[1] + parts[0] * scale_a * a[1] + parts[1] * scale_b * b[1],
			];
		});
	}

	/**
	 * moves one corner, or both corners of side
	 */
	distort(shape, index, dx, dy) {
		var corners = index < 4 ? [index] : [index - 4, (index - 3) % 4];
		this.map_quad(shape, ([x, y], i) => corners.includes(i) ? [x + dx, y + dy] : [x, y]);
	}

	/**
	 * corner moves along one of its sides, and other corner of that side moves the same distance to opposite direction
	 */
	change_perspective(shape, index, dx, dy) {
		var quad = shape.quad;
		var best = null;
		for (var other of [(index + 1) % 4, (index + 3) % 4]) {
			var side = [quad[other][0] - quad[index][0], quad[other][1] - quad[index][1]];
			var length = Math.hypot(side[0], side[1]);
			var distance = (dx * side[0] + dy * side[1]) / length;
			if (best == null || Math.abs(distance) > Math.abs(best.distance)) {
				best = { other: other, distance: distance, x: side[0] / length * distance, y: side[1] / length * distance };
			}
		}
		this.map_quad(shape, ([x, y], i) => {
			if (i == index) {
				return [x + best.x, y + best.y];
			}
			return i == best.other ? [x - best.x, y - best.y] : [x, y];
		});
	}

	/**
	 * moves control point, or point of image
	 */
	warp(drag, dx, dy) {
		var shape = drag.shape;
		var warp = shape.warp || get_default_warp();
		var inverse = invert_matrix(get_quad_matrix(shape.quad));
		var start = apply_matrix(inverse, [drag.x, drag.y]);
		var end = apply_matrix(inverse, [drag.x + dx, drag.y + dy]);
		var x = end[0] - start[0];
		var y = end[1] - start[1];

		if (drag.hit.type == 'point') {
			var index = drag.hit.index;
			var moved = [index];
			var column = index % 4;
			var row = (index - column) / 4;
			if (column % 3 == 0 && row % 3 == 0) {
				//corner: points near it move together
				var next_column = column == 0 ? 1 : 2;
				var next_row = row == 0 ? 1 : 2;
				moved.push(row * 4 + next_column, next_row * 4 + column, next_row * 4 + next_column);
			}
			warp = warp.map((point, i) => moved.includes(i) ? [point[0] + x, point[1] + y] : point);
		}
		else if (drag.image_point != null) {
			warp = drag_warp_surface(warp, drag.image_point[0], drag.image_point[1], x, y);
		}
		else {
			return;
		}
		this.set_shape({ quad: shape.quad, warp: warp });
	}

	//drawing

	render_overlay() {
		var session = this.update_session();
		if (session == null) {
			return;
		}
		if (session.shape !== session.original && session.preview_scale < Math.min(1, config.ZOOM)
			&& this.drag == null && session.preview_zoom != config.ZOOM) {
			//zoomed in: more details are needed
			session.preview_zoom = config.ZOOM;
			this.render_preview();
		}

		//this canvas is not limited to document area
		var ctx = this.Base_layers.ctx_overlay;
		var { quad, warp } = session.shape;
		var matrix = get_quad_matrix(quad);
		var is_warp = this.get_mode() == 'Warp';
		var pixel = 1 / config.ZOOM;

		//lines of image
		var lines = new Path2D();
		var positions = is_warp ? [0, 1 / 3, 2 / 3, 1] : [0, 1];
		var steps = warp != null ? 24 : 1;
		for (var position of positions) {
			for (var direction = 0; direction < 2; direction++) {
				for (var i = 0; i <= steps; i++) {
					var [u, v] = direction == 0 ? [i / steps, position] : [position, i / steps];
					var point = apply_matrix(matrix, get_warped_point(warp, u, v));
					if (i == 0) {
						lines.moveTo(point[0], point[1]);
					}
					else {
						lines.lineTo(point[0], point[1]);
					}
				}
			}
		}
		ctx.save();
		//same as box of selected layer, see Base_selection_class.draw_selection()
		for (var [color, width] of [['rgba(255, 255, 255, 0.8)', 3], [OBJECT_COLOR, 1]]) {
			ctx.strokeStyle = color;
			ctx.lineWidth = width * pixel;
			ctx.stroke(lines);
		}

		//handles
		ctx.strokeStyle = '#000000';
		var size = HANDLE_SIZE * pixel;
		ctx.lineWidth = pixel;
		ctx.fillStyle = '#ffffff';
		for (var [x, y] of is_warp ? this.get_warp_points() : this.get_handles()) {
			ctx.beginPath();
			if (is_warp) {
				ctx.arc(x, y, size / 2, 0, Math.PI * 2);
			}
			else {
				ctx.rect(x - size / 2, y - size / 2, size, size);
			}
			ctx.fill();
			ctx.stroke();
		}
		ctx.restore();

		if (this.drag != null) {
			this.render_overlay_parent(ctx);
		}
	}

}

export default Transform_class;
