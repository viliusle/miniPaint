/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import * as Mask from './../libs/selection-mask.js';
import { get_source_size, create_layer_canvas } from './../libs/layer-image.js';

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
		this.last_mask = null; //last removed selection, for reselect()
		this.preview = null; //{path: Path2D, mode: string} shape being drawn by tool, not applied yet
		this.canvas = null;
		this.ctx = null;
		this.overlay = null;
		this.view_matrix = null;
		this.ants_offset = 0;
		this.ants_time = 0;
		this.ants_pattern = null;
		this.drawn_empty = true;
		this.move = null; //{x, y, dx, dy, started}: outline being dragged, not applied yet
		this.hidden = false; //see set_hidden()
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
	 * hides outline (marching ants), e.g. while selected pixels are transformed and outline is not at their place
	 *
	 * @param {boolean} hidden
	 */
	set_hidden(hidden) {
		if (this.hidden != hidden) {
			this.hidden = hidden;
			this.draw(true);
		}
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

	/**
	 * restores last removed selection (undoable)
	 *
	 * @returns {Promise|null} null if there is nothing to restore
	 */
	reselect() {
		if (this.mask != null || this.last_mask == null) {
			return null;
		}
		//document could become smaller
		var area = Mask.from_rect(0, 0, config.WIDTH, config.HEIGHT, config.WIDTH, config.HEIGHT);
		var mask = Mask.combine(this.last_mask, area, Mask.MODE_INTERSECT);
		if (mask == null) {
			return null;
		}
		return app.State.do_action(new app.Actions.Set_selection_mask_action(mask));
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
	 *
	 * @param {function} fn
	 * @param {string} [description] name in history
	 */
	modify(fn, description) {
		if (this.mask == null) {
			return;
		}
		var mask = fn(this.mask, config.WIDTH, config.HEIGHT);
		if (mask === this.mask) {
			return;
		}
		return app.State.do_action(new app.Actions.Set_selection_mask_action(mask, description));
	}

	feather(radius) {
		return this.modify((mask, w, h) => Mask.feather(mask, radius, w, h), 'Feather Selection');
	}

	expand(radius) {
		return this.modify((mask, w, h) => Mask.expand(mask, radius, w, h), 'Expand Selection');
	}

	contract(radius) {
		return this.modify((mask, w, h) => Mask.contract(mask, radius, w, h), 'Contract Selection');
	}

	border(width) {
		return this.modify((mask, w, h) => Mask.border(mask, width, w, h), 'Border Selection');
	}

	smooth(radius) {
		return this.modify((mask, w, h) => Mask.smooth(mask, radius, w, h), 'Smooth Selection');
	}

	//selection follows changes of document and layers

	/**
	 * returns action that transforms selection, e.g. together with content that is moved, scaled, rotated or
	 * cropped. Add it to the bundle of actions that change the content.
	 *
	 * @param {DOMMatrix} matrix document -> new document coordinates
	 * @param {int} [doc_width] size of document after change, default current
	 * @param {int} [doc_height]
	 * @returns {Set_selection_mask_action|null} null if nothing is selected or nothing changes
	 */
	get_transform_action(matrix, doc_width, doc_height) {
		if (this.mask == null) {
			return null;
		}
		var mask = Mask.transform(this.mask, matrix, doc_width || config.WIDTH, doc_height || config.HEIGHT);
		if (mask === this.mask) {
			return null;
		}
		return new app.Actions.Set_selection_mask_action(mask);
	}

	/**
	 * returns action for selection to follow layer whose geometry changes, e.g. rotate, flip or resize of layer
	 *
	 * @param {object} layer
	 * @param {object} changes new values of x, y, width, height, rotate
	 * @param {object} [options]
	 * @param {DOMMatrix} [options.content] transformation of layer content inside its box, in box units (0-1),
	 *     e.g. flip: new DOMMatrix([-1, 0, 0, 1, 1, 0])
	 * @param {int} [options.doc_width] size of document after change, default current
	 * @param {int} [options.doc_height]
	 * @returns {Set_selection_mask_action|null}
	 */
	get_layer_transform_action(layer, changes, options) {
		options = options || {};
		var changed = Object.assign({}, layer, changes);
		if (!(layer.width && layer.height && changed.width && changed.height) || layer.x == null || layer.y == null) {
			//line or group: content can not be followed
			return null;
		}
		var matrix = this.get_box_matrix(changed);
		if (options.content) {
			matrix.multiplySelf(options.content);
		}
		matrix.multiplySelf(this.get_box_matrix(layer).invertSelf());
		return this.get_transform_action(matrix, options.doc_width, options.doc_height);
	}

	/**
	 * returns transformation from layer box in units (0-1) to document coordinates
	 */
	get_box_matrix(layer) {
		var matrix = new DOMMatrix();
		if (layer.rotate) {
			matrix.translateSelf(layer.x + layer.width / 2, layer.y + layer.height / 2);
			matrix.rotateSelf(layer.rotate);
			matrix.translateSelf(-layer.width / 2, -layer.height / 2);
		}
		else {
			matrix.translateSelf(layer.x, layer.y);
		}
		return matrix.scaleSelf(layer.width, layer.height);
	}

	//moving outline with selection tools

	/**
	 * true if document point is inside of selection outline
	 */
	is_inside(point) {
		return Mask.get_value(this.mask, point.x, point.y) >= Mask.OUTLINE_THRESHOLD;
	}

	/**
	 * starts dragging outline, if point is inside of selection
	 *
	 * @param {object} point {x, y} document coordinates
	 * @returns {boolean} true if started
	 */
	begin_move(point) {
		this.move = null;
		if (!this.is_inside(point)) {
			return false;
		}
		this.move = { x: point.x, y: point.y, dx: 0, dy: 0, started: false };
		return true;
	}

	/**
	 * @param {object} point {x, y} document coordinates
	 * @param {boolean} [constrain] only horizontal, vertical or 45 degrees
	 */
	update_move(point, constrain) {
		var move = this.move;
		if (move == null) {
			return;
		}
		var dx = point.x - move.x;
		var dy = point.y - move.y;
		if (!move.started && Math.hypot(dx, dy) * config.ZOOM < 3) {
			//not a click
			return;
		}
		move.started = true;
		if (constrain) {
			if (Math.abs(dx) > Math.abs(dy) * 2) {
				dy = 0;
			}
			else if (Math.abs(dy) > Math.abs(dx) * 2) {
				dx = 0;
			}
			else {
				var size = (Math.abs(dx) + Math.abs(dy)) / 2;
				dx = Math.sign(dx) * size;
				dy = Math.sign(dy) * size;
			}
		}
		move.dx = Math.round(dx);
		move.dy = Math.round(dy);
		this.draw(true);
	}

	/**
	 * applies dragged outline (undoable)
	 *
	 * @returns {boolean} false if it was a click (outline was not dragged)
	 */
	end_move() {
		var move = this.move;
		this.move = null;
		if (move == null || !move.started) {
			return false;
		}
		this.draw(true);
		if (move.dx != 0 || move.dy != 0) {
			var mask = Mask.transform(this.mask, new DOMMatrix().translateSelf(move.dx, move.dy),
				config.WIDTH, config.HEIGHT);
			app.State.do_action(new app.Actions.Set_selection_mask_action(mask, 'Move Selection'));
		}
		return true;
	}

	cancel_move() {
		if (this.move != null) {
			this.move = null;
			this.draw(true);
		}
	}

	/**
	 * shows move cursor when point is inside of selection
	 *
	 * @param {object|null} point {x, y} document coordinates, null: default cursor
	 */
	update_cursor(point) {
		var wrapper = document.getElementById('main_wrapper');
		var cursor = point != null && this.is_inside(point) ? 'move' : 'default';
		if (wrapper && wrapper.style.cursor != cursor) {
			wrapper.style.cursor = cursor;
		}
	}

	/**
	 * returns canvas of document size: all visible layers, or one layer as it is rendered
	 *
	 * @param {object|null} layer null for all layers
	 * @returns {HTMLCanvasElement}
	 */
	get_document_canvas(layer) {
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (layer == null || app.Layers.is_adjustment(layer)) {
			//adjustment layer has no own pixels
			app.Layers.convert_layers_to_canvas(ctx, null, false);
		}
		else if (layer.visible !== false && layer.type != null) {
			app.Layers.render_object(ctx, layer);
		}
		return canvas;
	}

	/**
	 * returns RGBA pixels of get_document_canvas()
	 *
	 * @param {object|null} layer null for all layers
	 * @returns {ImageData}
	 */
	get_document_pixels(layer) {
		var canvas = this.get_document_canvas(layer);
		return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
	}

	/**
	 * finds pixels of similar color, does not change the selection
	 *
	 * @param {object} options
	 * @param {number[]} [options.color] [r, g, b, a], default: color of pixel at options.point
	 * @param {object} [options.point] {x, y} document pixel
	 * @param {boolean} [options.contiguous] only area connected to options.point
	 * @param {int} [options.tolerance] 0-255
	 * @param {int} [options.fuzziness] 0-255, soft falloff above tolerance, not for contiguous
	 * @param {boolean} [options.all_layers] sample all visible layers, otherwise active layer
	 * @param {boolean} [options.anti_aliasing]
	 * @returns {object|null|undefined} mask, null if there are no such pixels, undefined if point is outside of document
	 */
	get_color_shape(options) {
		var image_data = this.get_document_pixels(options.all_layers ? null : config.layer);
		var pixels = image_data.data;
		var color = options.color;
		var point = options.point;
		if (point) {
			point = { x: Math.floor(point.x), y: Math.floor(point.y) };
			if (point.x < 0 || point.y < 0 || point.x >= config.WIDTH || point.y >= config.HEIGHT) {
				return undefined;
			}
			if (color == null) {
				var k = (point.y * config.WIDTH + point.x) * 4;
				color = [pixels[k], pixels[k + 1], pixels[k + 2], pixels[k + 3]];
			}
		}
		var shape = Mask.from_color(pixels, config.WIDTH, config.HEIGHT, color, options.tolerance || 0,
			options.contiguous && point ? point : null, options.fuzziness || 0);
		if (options.anti_aliasing) {
			shape = Mask.soften(shape, config.WIDTH, config.HEIGHT);
		}
		return shape;
	}

	/**
	 * selects pixels of similar color (undoable)
	 *
	 * @param {object} options see get_color_shape(), and
	 * @param {string} [options.mode]
	 * @returns {object|null} new shape mask (before combining with current selection)
	 */
	select_color(options) {
		var shape = this.get_color_shape(options);
		if (shape === undefined) {
			return null;
		}
		this.apply(shape, options.mode);
		return shape;
	}

	/**
	 * finds pixels of layer with color similar to pixel at document point. Works in layer pixel space, so also on
	 * moved, scaled and rotated layers and outside of document. Does not use or change the selection.
	 *
	 * @param {object} layer image layer, or layer whose mask is edited
	 * @param {object} point {x, y} document coordinates
	 * @param {object} options
	 * @param {int} options.tolerance 0-255
	 * @param {boolean} options.contiguous only area connected to the point
	 * @param {boolean} options.anti_aliasing
	 * @returns {{canvas: HTMLCanvasElement, shape: object}|null} canvas is copy of layer pixels (can be changed),
	 *     shape is mask in layer pixels. null if point is outside of layer.
	 */
	get_similar_layer_pixels(layer, point, options) {
		layer = get_pixel_layer(layer);
		var width = layer.width_original;
		var height = layer.height_original;
		var pixel = this.get_layer_matrix(layer).invertSelf().transformPoint(new DOMPoint(point.x, point.y));
		var x = Math.floor(pixel.x);
		var y = Math.floor(pixel.y);
		if (!(x >= 0 && y >= 0 && x < width && y < height)) {
			return null;
		}

		//read from CPU backed copy
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(app.Layers.get_pixel_source(layer), 0, 0);
		var pixels = ctx.getImageData(0, 0, width, height).data;
		var k = (y * width + x) * 4;
		var color = [pixels[k], pixels[k + 1], pixels[k + 2], pixels[k + 3]];

		var shape = Mask.from_color(pixels, width, height, color, options.tolerance,
			options.contiguous ? { x: x, y: y } : null);
		if (options.anti_aliasing) {
			shape = Mask.soften(shape, width, height);
		}
		return { canvas: canvas, shape: shape };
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
					parent_id: 0,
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
		var layers = app.Layers.get_siblings(quick_mask).reverse() //bottom to top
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
			if (layer === quick_mask) {
				app.Layers.render_object(ctx, layer);
			}
			else {
				app.Layers.render_composed(ctx, layer);
			}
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
		layer = get_pixel_layer(layer);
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
		layer = get_pixel_layer(layer || config.layer);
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

	/**
	 * returns action that clears selected pixels of layer. Something must be selected.
	 *
	 * @param {object} layer
	 * @param {string} [target] 'link' to change pixels also when user edits layer mask
	 * @returns {Update_layer_image_action}
	 */
	get_clear_action(layer, target) {
		layer = get_pixel_layer(layer);
		var canvas = document.createElement('canvas');
		canvas.width = layer.width_original;
		canvas.height = layer.height_original;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(target == 'link' ? layer.link : app.Layers.get_pixel_source(layer), 0, 0);
		ctx.globalCompositeOperation = 'destination-out';
		ctx.drawImage(this.get_layer_mask(layer), 0, 0);
		return new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: target });
	}

	is_integer_translation(matrix) {
		return matrix.a == 1 && matrix.b == 0 && matrix.c == 0 && matrix.d == 1
			&& Number.isInteger(matrix.e) && Number.isInteger(matrix.f);
	}

	//applying changes through selection

	/**
	 * returns selected part of image layer in its pixel space: rectangle that contains selection, and mask canvas
	 * of rectangle size (alpha = selection value). Last result is cached (per mask and layer geometry).
	 *
	 * @param {object} layer
	 * @param {int} [width] layer pixels width, default layer.width_original
	 * @param {int} [height]
	 * @returns {{rect: object|null, canvas: HTMLCanvasElement|null}|null} null if nothing is selected,
	 *     rect null if selection does not cover layer
	 */
	get_layer_selection(layer, width, height) {
		var mask = this.mask;
		if (mask == null) {
			return null;
		}
		layer = get_pixel_layer(layer);
		width = width || layer.width_original || layer.width;
		height = height || layer.height_original || layer.height;
		var matrix = this.get_layer_matrix(layer);
		var key = [width, height, matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].join(',');
		var cache = this.layer_selection_cache;
		if (cache && cache.mask === mask && cache.key === key) {
			return cache.result;
		}

		var inverse = matrix.inverse();
		var smoothing = !this.is_integer_translation(inverse);
		//bounds of selection in layer pixels
		var corners = [[mask.x, mask.y], [mask.x + mask.width, mask.y],
			[mask.x, mask.y + mask.height], [mask.x + mask.width, mask.y + mask.height]]
			.map(([x, y]) => inverse.transformPoint(new DOMPoint(x, y)));
		var margin = smoothing ? 1 : 0;
		var left = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x))) - margin);
		var top = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y))) - margin);
		var right = Math.min(width, Math.ceil(Math.max(...corners.map((p) => p.x))) + margin);
		var bottom = Math.min(height, Math.ceil(Math.max(...corners.map((p) => p.y))) + margin);

		var result = { rect: null, canvas: null };
		if (right > left && bottom > top) {
			result.rect = { x: left, y: top, width: right - left, height: bottom - top };
			var canvas = document.createElement('canvas');
			canvas.width = result.rect.width;
			canvas.height = result.rect.height;
			var ctx = canvas.getContext('2d');
			ctx.imageSmoothingEnabled = smoothing;
			ctx.setTransform(new DOMMatrix().translateSelf(-left, -top).multiplySelf(inverse));
			ctx.drawImage(Mask.to_canvas(mask), mask.x, mask.y);
			result.canvas = canvas;
		}
		this.layer_selection_cache = { mask: mask, key: key, result: result };
		return result;
	}

	/**
	 * Draws rect area of old_source and new_source mixed by mask: new where selected, old where not, linear
	 * between (premultiplied). Area of target is replaced. Same pixel coordinates in all sources.
	 *
	 * @param {CanvasRenderingContext2D} ctx target, identity transform
	 * @param {CanvasImageSource|null} old_source null = transparent
	 * @param {CanvasImageSource} new_source
	 * @param {HTMLCanvasElement} mask_canvas alpha = selection, rect size, placed at rect.x, rect.y
	 * @param {object} rect {x, y, width, height}
	 */
	blend_through_mask(ctx, old_source, new_source, mask_canvas, rect) {
		var a = this.get_temp_canvas(0, rect.width, rect.height);
		var a_ctx = a.getContext('2d');
		a_ctx.globalCompositeOperation = 'copy';
		a_ctx.drawImage(new_source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
		a_ctx.globalCompositeOperation = 'destination-in';
		a_ctx.drawImage(mask_canvas, 0, 0);
		if (old_source != null) {
			var b = this.get_temp_canvas(1, rect.width, rect.height);
			var b_ctx = b.getContext('2d');
			b_ctx.globalCompositeOperation = 'copy';
			b_ctx.drawImage(old_source, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
			b_ctx.globalCompositeOperation = 'destination-out';
			b_ctx.drawImage(mask_canvas, 0, 0);
			a_ctx.globalCompositeOperation = 'lighter';
			a_ctx.drawImage(b, 0, 0);
		}
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.globalAlpha = 1;
		ctx.filter = 'none';
		ctx.globalCompositeOperation = 'source-over';
		ctx.clearRect(rect.x, rect.y, rect.width, rect.height);
		ctx.drawImage(a, 0, 0, rect.width, rect.height, rect.x, rect.y, rect.width, rect.height);
		ctx.restore();
	}

	/**
	 * returns reused temporary canvas, at least of given size, transparent
	 */
	get_temp_canvas(index, width, height) {
		this.temp_canvases = this.temp_canvases || [];
		var canvas = this.temp_canvases[index];
		if (canvas == null) {
			canvas = document.createElement('canvas');
			canvas.width = 0;
			this.temp_canvases[index] = canvas;
		}
		if (canvas.width < width || canvas.height < height) {
			canvas.width = Math.max(canvas.width, width);
			canvas.height = Math.max(canvas.height, height);
		}
		else {
			var ctx = canvas.getContext('2d');
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.globalCompositeOperation = 'source-over';
			ctx.clearRect(0, 0, width, height);
		}
		return canvas;
	}

	/**
	 * Applies new pixels of image layer through selection: result is old pixels, with selected part replaced by
	 * new pixels. This is how tools and effects respect selection (Update_layer_image_action does it).
	 *
	 * @param {object} layer image layer
	 * @param {CanvasImageSource} old_source current layer pixels
	 * @param {CanvasImageSource} new_source new layer pixels, same size
	 * @param {int} width pixels size
	 * @param {int} height
	 * @returns {{canvas: HTMLCanvasElement, rect: object|null}|null} null if nothing is selected (use new pixels),
	 *     canvas: new layer canvas (see create_layer_canvas), or old_source if nothing changes,
	 *     rect: area that can differ from old pixels (null: nothing, then canvas is old_source)
	 */
	apply_to_layer_image(layer, old_source, new_source, width, height) {
		var selection = this.get_layer_selection(layer, width, height);
		if (selection == null) {
			return null;
		}
		if (selection.rect == null) {
			return { canvas: old_source, rect: null };
		}
		var canvas = create_layer_canvas(width, height);
		var ctx = canvas.getContext('2d');
		ctx.drawImage(old_source, 0, 0);
		this.blend_through_mask(ctx, old_source, new_source, selection.canvas, selection.rect);
		return { canvas: canvas, rect: selection.rect };
	}

	/**
	 * Returns image to render for image layer that has live tool preview (layer.link_canvas, e.g. during brush
	 * stroke of blur tool): preview applied through selection, so user sees same result as after mouse up.
	 *
	 * @param {object} layer
	 * @returns {CanvasImageSource} layer.link_canvas if nothing is selected
	 */
	get_render_source(layer) {
		var preview = layer.link_canvas;
		//pixels, or gray view of layer mask if mask is edited
		var link = app.Layers && app.Layers.get_pixel_source ? app.Layers.get_pixel_source(layer) : layer.link;
		if (this.mask == null || preview == null || layer.link_canvas_selection === false) {
			return preview;
		}
		var size = get_source_size(link);
		if (size == null || size.width != preview.width || size.height != preview.height) {
			return preview;
		}
		var selection = this.get_layer_selection(layer, size.width, size.height);
		if (selection.rect == null) {
			return link;
		}
		var cache = this.render_source_cache;
		if (cache == null || cache.link !== link || cache.canvas.width != size.width
			|| cache.canvas.height != size.height) {
			var canvas = document.createElement('canvas');
			canvas.width = size.width;
			canvas.height = size.height;
			canvas.getContext('2d').drawImage(link, 0, 0);
			cache = this.render_source_cache = { link: link, canvas: canvas, rect: null };
		}
		var ctx = cache.canvas.getContext('2d');
		if (cache.rect != null && cache.rect !== selection.rect) {
			//selection changed: restore previous area
			ctx.clearRect(cache.rect.x, cache.rect.y, cache.rect.width, cache.rect.height);
			ctx.drawImage(link, cache.rect.x, cache.rect.y, cache.rect.width, cache.rect.height,
				cache.rect.x, cache.rect.y, cache.rect.width, cache.rect.height);
		}
		this.blend_through_mask(ctx, link, preview, selection.canvas, selection.rect);
		cache.rect = selection.rect;
		return cache.canvas;
	}

	/**
	 * releases memory of render preview, called when tool preview ends
	 */
	clear_render_cache() {
		this.render_source_cache = null;
	}

	/**
	 * removes not selected part of context's canvas, using context's current transform (document -> canvas)
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 */
	clip_context(ctx) {
		if (this.mask == null) {
			return;
		}
		ctx.save();
		ctx.imageSmoothingEnabled = !this.is_integer_translation(ctx.getTransform());
		ctx.globalAlpha = 1;
		ctx.filter = 'none';
		ctx.globalCompositeOperation = 'destination-in';
		ctx.drawImage(Mask.to_canvas(this.mask), this.mask.x, this.mask.y);
		ctx.restore();
	}

	/**
	 * removes not selected part of canvas (alpha multiplied by selection), e.g. new layer created by tool
	 *
	 * @param {HTMLCanvasElement} canvas changed in place
	 * @param {DOMMatrix|object} [placement] canvas pixels -> document: DOMMatrix, or {x, y} offset. Default 0, 0.
	 * @returns {boolean} false if nothing is selected (canvas not changed)
	 */
	clip_canvas(canvas, placement) {
		if (this.mask == null) {
			return false;
		}
		var matrix = placement instanceof DOMMatrix ? placement
			: new DOMMatrix().translateSelf(placement ? placement.x || 0 : 0, placement ? placement.y || 0 : 0);
		var ctx = canvas.getContext('2d');
		ctx.save();
		ctx.setTransform(matrix.inverse());
		ctx.imageSmoothingEnabled = !this.is_integer_translation(matrix);
		ctx.globalCompositeOperation = 'destination-in';
		ctx.drawImage(Mask.to_canvas(this.mask), this.mask.x, this.mask.y);
		ctx.restore();
		return true;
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

	/**
	 * @param {boolean} [now_only] redraw without moving ants, e.g. when outline is dragged
	 */
	draw(now_only) {
		var now = performance.now();
		if (!now_only && now - this.ants_time >= ANTS_INTERVAL) {
			this.ants_time = now;
			this.ants_offset = (this.ants_offset + 1) % ANTS_PERIOD;
		}

		var visible = this.view_matrix != null && (this.mask != null || this.preview != null) && !this.hidden;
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
			if (this.move != null) {
				ctx.setTransform(DOMMatrix.fromMatrix(matrix).translateSelf(this.move.dx, this.move.dy));
			}
			ctx.stroke(Mask.get_outline(this.mask).path);
			ctx.setTransform(matrix);
		}
		if (this.preview != null) {
			ctx.stroke(this.preview.path);
		}
	}
}

export default Base_selection_mask_class;

/**
 * layer with geometry of its pixels: mask of text, vector or group layer has own position, see
 * Base_layers_class.get_pixel_layer()
 */
function get_pixel_layer(layer) {
	return app.Layers && app.Layers.get_pixel_layer ? app.Layers.get_pixel_layer(layer) : layer;
}
