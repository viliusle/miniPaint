/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import * as Mask from './../libs/selection-mask.js';

var instance = null;

const ANTS_INTERVAL = 100; //ms between marching ants steps
const ANTS_PERIOD = 8; //px, length of black + white stripe

/**
 * Pixel selection of document, stored as 8-bit alpha mask (see libs/selection-mask.js).
 * Selection belongs to document, not to layer or tool: it stays when tool or active layer changes.
 *
 * Change it only with actions, so it is undoable: Set_selection_mask_action, or helpers here
 * (select_rect, select_all, deselect, invert) that create them.
 *
 * Outline (marching ants) is drawn on own canvas above main canvas, so animation does not redraw layers.
 *
 * Not to be confused with Base_selection_class (core/base-selection.js): handles of selected object/layer.
 */
class Base_selection_mask_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Mask = Mask; //mask functions, for external code and tests
		this.mask = null;
		this.preview = null; //{path: Path2D, mode: string} shape being drawn by tool, not applied yet
		this.canvas = null;
		this.ctx = null;
		this.overlay = null;
		this.view_matrix = null;
		this.ants_offset = 0;
		this.ants_time = 0;
		this.ants_pattern = null;
		this.drawn_empty = true;
	}

	/**
	 * @returns {object|null} mask object, see libs/selection-mask.js. Do not modify it.
	 */
	get_mask() {
		return this.mask;
	}

	has_selection() {
		return this.mask != null;
	}

	/**
	 * @returns {object|null} {x, y, width, height} in document coordinates
	 */
	get_bounds() {
		if (this.mask == null) {
			return null;
		}
		return { x: this.mask.x, y: this.mask.y, width: this.mask.width, height: this.mask.height };
	}

	/**
	 * returns selection value (0-255) at document pixel
	 */
	get_value(x, y) {
		return Mask.get_value(this.mask, x, y);
	}

	/**
	 * sets mask directly, not undoable. Use Set_selection_mask_action instead.
	 *
	 * @param {object|null} mask
	 */
	set_mask(mask) {
		this.mask = mask;
		config.need_render = true;
	}

	/**
	 * sets shape that tool is drawing now (shown as marching ants, together with current selection)
	 *
	 * @param {Path2D|null} path in document coordinates
	 * @param {string} [mode] replace, add, subtract, intersect
	 */
	set_preview(path, mode) {
		this.preview = path ? { path: path, mode: mode || Mask.MODE_REPLACE } : null;
		config.need_render = true;
	}

	/**
	 * returns action that changes selection to: current selection combined with shape
	 *
	 * @param {object|null} shape mask
	 * @param {string} [mode] replace, add, subtract, intersect
	 * @returns {Set_selection_mask_action|null} null if nothing would change
	 */
	get_action(shape, mode) {
		var mask = Mask.combine(this.mask, shape, mode || Mask.MODE_REPLACE);
		if (mask === this.mask) {
			return null;
		}
		return new app.Actions.Set_selection_mask_action(mask);
	}

	/**
	 * changes selection (undoable)
	 */
	apply(shape, mode) {
		var action = this.get_action(shape, mode);
		if (action) {
			return app.State.do_action(action);
		}
	}

	select_rect(x, y, width, height, mode) {
		return this.apply(Mask.from_rect(x, y, width, height, config.WIDTH, config.HEIGHT), mode);
	}

	select_all() {
		return this.select_rect(0, 0, config.WIDTH, config.HEIGHT);
	}

	deselect() {
		if (this.mask != null) {
			return app.State.do_action(new app.Actions.Set_selection_mask_action(null));
		}
	}

	invert() {
		return app.State.do_action(
			new app.Actions.Set_selection_mask_action(Mask.invert(this.mask, config.WIDTH, config.HEIGHT))
		);
	}

	/**
	 * changes selection to filled path (undoable)
	 *
	 * @param {Path2D} path document coordinates
	 * @param {object} bounds {x, y, width, height} area containing path
	 * @param {string} [mode]
	 * @param {boolean} [anti_aliasing] default true
	 */
	select_path(path, bounds, mode, anti_aliasing) {
		return this.apply(Mask.from_path(path, bounds, config.WIDTH, config.HEIGHT, anti_aliasing), mode);
	}

	/**
	 * returns selection mode for mouse event of selection tool: Shift adds, Alt subtracts, Shift+Alt intersects,
	 * otherwise tool's mode attribute.
	 *
	 * @param {MouseEvent|TouchEvent} event
	 * @param {string} [attribute] mode attribute of tool: Replace, Add, Subtract or Intersect
	 * @returns {string}
	 */
	get_event_mode(event, attribute) {
		if (event && event.shiftKey && event.altKey) return Mask.MODE_INTERSECT;
		if (event && event.shiftKey) return Mask.MODE_ADD;
		if (event && event.altKey) return Mask.MODE_SUBTRACT;
		var mode = String(attribute || Mask.MODE_REPLACE).toLowerCase();
		if ([Mask.MODE_REPLACE, Mask.MODE_ADD, Mask.MODE_SUBTRACT, Mask.MODE_INTERSECT].includes(mode)) {
			return mode;
		}
		return Mask.MODE_REPLACE;
	}

	/**
	 * changes selection with function fn(mask, doc_width, doc_height) -> mask (undoable)
	 */
	modify(fn) {
		if (this.mask == null) {
			return;
		}
		var mask = fn(this.mask, config.WIDTH, config.HEIGHT);
		if (mask === this.mask) {
			return;
		}
		return app.State.do_action(new app.Actions.Set_selection_mask_action(mask));
	}

	feather(radius) {
		return this.modify((mask, w, h) => Mask.feather(mask, radius, w, h));
	}

	expand(radius) {
		return this.modify((mask, w, h) => Mask.expand(mask, radius, w, h));
	}

	contract(radius) {
		return this.modify((mask, w, h) => Mask.contract(mask, radius, w, h));
	}

	/**
	 * returns RGBA pixels of document size: all visible layers, or one layer as it is rendered
	 *
	 * @param {object|null} layer null for all layers
	 * @returns {ImageData}
	 */
	get_document_pixels(layer) {
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (layer == null) {
			app.Layers.convert_layers_to_canvas(ctx, null, false);
		}
		else if (layer.visible !== false && layer.type != null) {
			app.Layers.render_object(ctx, layer);
		}
		return ctx.getImageData(0, 0, canvas.width, canvas.height);
	}

	/**
	 * selects pixels of similar color (undoable)
	 *
	 * @param {object} options
	 * @param {number[]} [options.color] [r, g, b, a], default: color of pixel at options.point
	 * @param {object} [options.point] {x, y} document pixel
	 * @param {boolean} [options.contiguous] only area connected to options.point
	 * @param {int} [options.tolerance] 0-255
	 * @param {boolean} [options.all_layers] sample all visible layers, otherwise active layer
	 * @param {boolean} [options.anti_aliasing]
	 * @param {string} [options.mode]
	 * @returns {object|null} new shape mask (before combining with current selection)
	 */
	select_color(options) {
		var image_data = this.get_document_pixels(options.all_layers ? null : config.layer);
		var pixels = image_data.data;
		var color = options.color;
		var point = options.point;
		if (point) {
			point = { x: Math.floor(point.x), y: Math.floor(point.y) };
			if (point.x < 0 || point.y < 0 || point.x >= config.WIDTH || point.y >= config.HEIGHT) {
				return null;
			}
			if (color == null) {
				var k = (point.y * config.WIDTH + point.x) * 4;
				color = [pixels[k], pixels[k + 1], pixels[k + 2], pixels[k + 3]];
			}
		}
		var shape = Mask.from_color(pixels, config.WIDTH, config.HEIGHT, color, options.tolerance || 0,
			options.contiguous && point ? point : null);
		if (options.anti_aliasing) {
			shape = Mask.soften(shape, config.WIDTH, config.HEIGHT);
		}
		this.apply(shape, options.mode);
		return shape;
	}

	//quick mask: selection edited as image layer

	/**
	 * @returns {object|null} quick mask layer, if quick mask mode is on
	 */
	get_quick_mask_layer() {
		return config.layers.find((layer) => layer.params && layer.params.quick_mask === true) || null;
	}

	/**
	 * enters or leaves quick mask mode (undoable)
	 */
	toggle_quick_mask() {
		if (this.get_quick_mask_layer()) {
			return this.exit_quick_mask();
		}
		return this.enter_quick_mask();
	}

	/**
	 * Adds "Quick Mask" image layer on top: not selected area is red (alpha = 255 - selection), shown with
	 * 50% opacity. Any painting tool or effect can change it: painting masks (deselects), erasing or painting
	 * white selects. Layers added above it while in quick mask (e.g. brush strokes) are part of the mask.
	 */
	enter_quick_mask() {
		var width = config.WIDTH;
		var height = config.HEIGHT;
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d');
		var image_data = ctx.createImageData(width, height);
		var pixels = new Uint32Array(image_data.data.buffer);
		var full = Mask.crop(this.mask, 0, 0, width, height).data;
		//little endian: 0xAABBGGRR, red
		for (var i = 0, n = full.length; i < n; i++) {
			pixels[i] = ((255 - full[i]) << 24 | 0xff) >>> 0;
		}
		ctx.putImageData(image_data, 0, 0);

		return app.State.do_action(
			new app.Actions.Bundle_action('quick_mask', 'Quick Mask', [
				new app.Actions.Set_selection_mask_action(null),
				new app.Actions.Insert_layer_action({
					name: 'Quick Mask',
					type: 'image',
					data: canvas,
					x: 0,
					y: 0,
					opacity: 50,
					params: { quick_mask: true },
				}, false),
			])
		);
	}

	/**
	 * returns selection from quick mask layer and visible layers added above it:
	 * rendered over white, selection = min(R, G, B), so white and transparent are selected, colors are not.
	 *
	 * @returns {{mask: object|null, layers: object[]}} layers: quick mask layers to remove
	 */
	get_quick_mask_result() {
		var quick_mask = this.get_quick_mask_layer();
		if (quick_mask == null) {
			return null;
		}
		var layers = app.Layers.get_sorted_layers().reverse() //bottom to top
			.filter((layer) => layer === quick_mask || (layer.order > quick_mask.order && layer.id > quick_mask.id));

		var width = config.WIDTH;
		var height = config.HEIGHT;
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, width, height);
		for (var layer of layers) {
			if (layer.visible === false || layer.type == null) continue;
			ctx.save();
			ctx.globalAlpha = layer === quick_mask ? 1 : layer.opacity / 100;
			ctx.globalCompositeOperation = layer === quick_mask ? 'source-over' : layer.composition;
			app.Layers.render_object(ctx, layer);
			ctx.restore();
		}
		var pixels = ctx.getImageData(0, 0, width, height).data;
		var mask = Mask.create_mask(0, 0, width, height);
		var data = mask.data;
		for (var i = 0, n = data.length; i < n; i++) {
			var k = i * 4;
			var value = pixels[k];
			if (pixels[k + 1] < value) value = pixels[k + 1];
			if (pixels[k + 2] < value) value = pixels[k + 2];
			data[i] = value;
		}
		return { mask: Mask.trim(mask), layers: layers };
	}

	/**
	 * removes quick mask layers and sets selection from them
	 */
	exit_quick_mask() {
		var result = this.get_quick_mask_result();
		if (result == null) {
			return;
		}
		var actions = result.layers.map((layer) => new app.Actions.Delete_layer_action(layer.id));
		actions.push(new app.Actions.Set_selection_mask_action(result.mask));
		return app.State.do_action(
			new app.Actions.Bundle_action('quick_mask', 'Exit Quick Mask', actions)
		);
	}

	/**
	 * returns transformation from layer pixels (link canvas) to document coordinates
	 *
	 * @param {object} layer
	 * @returns {DOMMatrix}
	 */
	get_layer_matrix(layer) {
		var width_original = layer.width_original || layer.width;
		var height_original = layer.height_original || layer.height;
		var matrix = new DOMMatrix();
		if (layer.rotate) {
			matrix.translateSelf(layer.x + layer.width / 2, layer.y + layer.height / 2);
			matrix.rotateSelf(layer.rotate);
			matrix.translateSelf(-layer.width / 2, -layer.height / 2);
		}
		else {
			matrix.translateSelf(layer.x, layer.y);
		}
		matrix.scaleSelf(layer.width / width_original, layer.height / height_original);
		return matrix;
	}

	/**
	 * returns selection mask in pixel space of image layer: canvas of layer.width_original x layer.height_original,
	 * alpha = selection value. Handles layer position, scale and rotation.
	 *
	 * @param {object} [layer] active layer by default
	 * @returns {HTMLCanvasElement|null} null if nothing is selected
	 */
	get_layer_mask(layer) {
		if (this.mask == null) {
			return null;
		}
		layer = layer || config.layer;
		var canvas = document.createElement('canvas');
		canvas.width = layer.width_original || layer.width;
		canvas.height = layer.height_original || layer.height;
		var ctx = canvas.getContext('2d');
		var matrix = this.get_layer_matrix(layer).invertSelf();
		ctx.imageSmoothingEnabled = !this.is_integer_translation(matrix);
		ctx.setTransform(matrix);
		ctx.drawImage(Mask.to_canvas(this.mask), this.mask.x, this.mask.y);
		return canvas;
	}

	is_integer_translation(matrix) {
		return matrix.a == 1 && matrix.b == 0 && matrix.c == 0 && matrix.d == 1
			&& Number.isInteger(matrix.e) && Number.isInteger(matrix.f);
	}

	//rendering

	/**
	 * creates canvas for marching ants, above main canvas, same size and position as overlay canvas
	 */
	init_canvas() {
		var overlay = document.getElementById('canvas_minipaint_overlay');
		if (overlay == null) {
			return false;
		}
		this.overlay = overlay;
		this.canvas =document.createElement('canvas');
		this.canvas.id = 'canvas_minipaint_selection';
		this.canvas.className = 'canvas_minipaint_overlay';
		overlay.parentNode.insertBefore(this.canvas, overlay);
		this.ctx = this.canvas.getContext('2d');

		//diagonal black and white stripes, moved to animate
		var pattern_canvas = document.createElement('canvas');
		pattern_canvas.width = ANTS_PERIOD;
		pattern_canvas.height = ANTS_PERIOD;
		var pattern_ctx = pattern_canvas.getContext('2d');
		var image_data = pattern_ctx.createImageData(ANTS_PERIOD, ANTS_PERIOD);
		for (var y = 0; y < ANTS_PERIOD; y++) {
			for (var x = 0; x < ANTS_PERIOD; x++) {
				var value = (x + y) % ANTS_PERIOD < ANTS_PERIOD / 2 ? 0 : 255;
				var i = (y * ANTS_PERIOD + x) * 4;
				image_data.data[i] = image_data.data[i + 1] = image_data.data[i + 2] = value;
				image_data.data[i + 3] = 255;
			}
		}
		pattern_ctx.putImageData(image_data, 0, 0);
		this.ants_pattern = this.ctx.createPattern(pattern_canvas, 'repeat');
		return true;
	}

	/**
	 * draws selection outline, called by main render
	 *
	 * @param {DOMMatrix|null} view_matrix document to overlay canvas transformation, null to hide
	 */
	render(view_matrix) {
		this.view_matrix = view_matrix;
		this.draw();
	}

	/**
	 * moves marching ants, called every frame by main render loop
	 */
	animate() {
		if ((this.mask == null && this.preview == null) || this.view_matrix == null) {
			return;
		}
		var now = performance.now();
		if (now - this.ants_time < ANTS_INTERVAL) {
			return;
		}
		this.draw();
	}

	draw() {
		var now = performance.now();
		if (now - this.ants_time >= ANTS_INTERVAL) {
			this.ants_time = now;
			this.ants_offset = (this.ants_offset + 1) % ANTS_PERIOD;
		}

		var visible = this.view_matrix != null && (this.mask != null || this.preview != null);
		if (!visible && this.drawn_empty) {
			return;
		}
		if (this.canvas == null && !this.init_canvas()) {
			return;
		}

		var overlay = this.overlay;
		if ((this.canvas.width != overlay.width || this.canvas.height != overlay.height)) {
			this.canvas.width = overlay.width;
			this.canvas.height = overlay.height;
		}
		var ctx = this.ctx;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		this.drawn_empty = !visible;
		if (!visible) {
			return;
		}

		var matrix = this.view_matrix;
		var scale = Math.hypot(matrix.a, matrix.b) || 1;
		ctx.setTransform(matrix);
		ctx.lineWidth = 1 / scale;
		//pattern in screen pixels
		this.ants_pattern.setTransform(matrix.inverse().translateSelf(this.ants_offset, 0));
		ctx.strokeStyle = this.ants_pattern;

		if (this.mask != null && (this.preview == null || this.preview.mode != Mask.MODE_REPLACE)) {
			ctx.stroke(Mask.get_outline(this.mask).path);
		}
		if (this.preview != null) {
			ctx.stroke(this.preview.path);
		}
	}
}

export default Base_selection_mask_class;
