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
