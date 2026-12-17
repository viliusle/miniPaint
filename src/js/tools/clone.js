import app from './../app.js';
import config from './../config.js';
import Base_stamp_brush_class from './../core/base-stamp-brush.js';
import Layer_raster_class from './../modules/layer/raster.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Clone: copies pixels from position chosen with right click, Alt + click or long press. Each stroke starts from that
 * position, or keeps distance of the first stroke if attribute "aligned" is on. Shift + click continues previous stroke.
 */
class Clone_class extends Base_stamp_brush_class {

	constructor(ctx) {
		super(ctx, 'clone', 'Clone Tool');
		this.Layer_raster = new Layer_raster_class();
		this.clone_coords = null; //position in document
		this.offset = null; //from source to painted position in last stroke, null if source is new
		this.copy = null; //{image, matrix, alpha} pixels that are copied by current stroke
		this.press_timer = null;
		this.is_press = false; //pointer is down and not moved yet
		this.expand_layer = true; //layer grows when cloned over its edge
	}

	load() {
		super.load();

		document.addEventListener('contextmenu', (event) => {
			if (config.TOOL.name != this.name || config.mouse.valid !== true || !event.target.closest('#main_wrapper')) {
				return;
			}
			event.preventDefault();
			if (this.is_press) {
				//long press of touch or pen, Ctrl + click on Mac
				this.end_press();
			}
			else if (this.inputs.size == 0) {
				this.set_source();
			}
		});
	}

	pointerdown(e) {
		super.pointerdown(e);
		this.clear_press();
		if (config.TOOL.name != this.name || !e.isPrimary || !config.mouse.click_valid || e.altKey) {
			return;
		}
		this.is_press = true;
		if (e.pointerType != 'mouse') {
			this.press_timer = setTimeout(() => this.end_press(), 2000);
		}
	}

	pointermove(e) {
		super.pointermove(e);
		var mouse = config.mouse;
		//finger is never completely still
		if (this.is_press && Math.hypot(mouse.x - mouse.click_x, mouse.y - mouse.click_y) * config.ZOOM > 5) {
			this.clear_press();
		}
		if (config.TOOL.name == this.name && this.offset != null && this.getParams().aligned) {
			//source mark follows mouse
			config.need_render = true;
		}
	}

	pointerup(e) {
		this.clear_press();
		super.pointerup(e);
	}

	clear_press() {
		clearTimeout(this.press_timer);
		this.is_press = false;
	}

	/**
	 * long press: it chooses source, so mark that was painted when it started is removed
	 */
	end_press() {
		this.clear_press();
		if (config.TOOL.name != this.name) {
			return;
		}
		if (this.stroke != null) {
			this.inputs.clear();
			this.stroke.changed = null; //nothing is saved
			this.stroke_end();
		}
		this.set_source();
	}

	/**
	 * saves mouse position as source
	 */
	set_source() {
		if (this.getParams().source_layer.value != 'Previous' && !this.check_pixels()) {
			return;
		}
		this.clone_coords = { x: config.mouse.x, y: config.mouse.y };
		this.offset = null;
		config.need_render = true;
		alertify.success('Source coordinates saved.');
	}

	/**
	 * returns false if active layer can not be painted
	 */
	check_pixels() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return false;
		}
		return true;
	}

	/**
	 * returns closest visible layer below active layer, or null
	 */
	get_previous_layer() {
		var layer = config.layer;
		do {
			layer = app.Layers.find_previous(layer.id);
		} while (layer != null && (layer.type === null || !app.Layers.is_layer_visible(layer)));
		return layer;
	}

	/**
	 * returns pixels of other layer as it looks in document: {image, matrix (image -> document), alpha}
	 */
	get_layer_copy(layer) {
		var alpha = layer.opacity / 100;
		if (layer.type == 'image' && !app.Layers.has_active_mask(layer) && layer.filters.length == 0
			&& !app.Layers.has_styles(layer)) {
			//original pixels, sharp also if layer is resized
			return { image: layer.link, matrix: app.Selection.get_layer_matrix(layer), alpha: alpha };
		}
		return {
			image: app.Layers.convert_layer_to_canvas(layer.id, false, false),
			matrix: new DOMMatrix(),
			alpha: alpha,
		};
	}

	stroke_start(e, point, input) {
		if (e.altKey) {
			this.set_source();
			return false;
		}
		if (app.Layers.warn_if_locked()) {
			return false;
		}
		if (this.clone_coords === null) {
			alertify.error('Source is empty, right click on image or use long press to save source position.');
			return false;
		}

		var copy = null;
		if (input.params.source_layer.value == 'Previous') {
			var source_layer = this.get_previous_layer();
			if (source_layer == null) {
				alertify.error('Can not find previous layer.');
				return false;
			}
			if (app.Layers.is_adjustment(source_layer)) {
				alertify.error('Previous layer must be image, convert it to raster to apply this tool.');
				return false;
			}
			if (config.layer.type === null) {
				this.Layer_raster.raster();
			}
			copy = this.get_layer_copy(source_layer);
		}
		if (!this.check_pixels()) {
			return false;
		}
		var layer = app.Layers.get_pixel_layer();
		var layer_matrix = app.Selection.get_layer_matrix(layer);
		if (copy == null) {
			copy = { image: app.Layers.get_pixel_source(layer), matrix: layer_matrix, alpha: 1 };
		}

		//line with Shift + click starts at the end of previous stroke, not at mouse position
		var is_line = point !== input.last;
		if (this.offset == null || (!is_line && !input.params.aligned)) {
			//both positions are from config.mouse, so they are rounded the same way
			var start = is_line ? point : config.mouse;
			this.offset = { x: start.x - this.clone_coords.x, y: start.y - this.clone_coords.y };
		}

		//pixels of source layer -> document -> moved to painted position -> pixels of active layer
		var matrix = layer_matrix.inverse().translateSelf(this.offset.x, this.offset.y).multiplySelf(copy.matrix);
		if (Math.abs(matrix.a - 1) < 1e-6 && Math.abs(matrix.d - 1) < 1e-6 && Math.abs(matrix.b) < 1e-6
			&& Math.abs(matrix.c) < 1e-6) {
			//same size: copied pixels stay sharp
			matrix = new DOMMatrix([1, 0, 0, 1, Math.round(matrix.e), Math.round(matrix.f)]);
		}
		this.copy = { image: copy.image, matrix: matrix, alpha: copy.alpha };
		return super.stroke_start(e, point, input);
	}

	stroke_end() {
		super.stroke_end();
		this.copy = null;
	}

	on_expand(dx, dy, stroke) {
		this.copy.matrix = new DOMMatrix().translateSelf(dx, dy).multiplySelf(this.copy.matrix);
	}

	compose(ctx, rect, stroke) {
		var canvas = this.create_canvas(rect.width, rect.height);
		var canvas_ctx = canvas.getContext('2d');
		canvas_ctx.drawImage(stroke.shape, -rect.x, -rect.y);
		canvas_ctx.globalCompositeOperation = 'source-in';
		canvas_ctx.globalAlpha = this.copy.alpha;
		canvas_ctx.translate(-rect.x, -rect.y);
		canvas_ctx.transform(...['a', 'b', 'c', 'd', 'e', 'f'].map((key) => this.copy.matrix[key]));
		canvas_ctx.drawImage(this.copy.image, 0, 0);
		ctx.drawImage(canvas, rect.x, rect.y);
	}

	/**
	 * returns position that is copied now, or where next stroke starts to copy. Null if source is not chosen.
	 */
	get_source_position() {
		if (this.clone_coords == null) {
			return null;
		}
		if (this.stroke != null || (this.offset != null && this.getParams().aligned)) {
			return { x: config.mouse.x - this.offset.x, y: config.mouse.y - this.offset.y };
		}
		return this.clone_coords;
	}

	render_overlay(ctx) {
		var position = this.get_source_position();
		if (position != null) {
			this.draw_source_mark(ctx, position.x, position.y);
		}
	}

}

export default Clone_class;
