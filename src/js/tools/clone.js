import app from './../app.js';
import config from './../config.js';
import Base_stamp_brush_class from './../core/base-stamp-brush.js';
import Layer_raster_class from './../modules/layer/raster.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Clone: copies pixels from position chosen with right click, Alt + click or long press. Each stroke starts from that
 * position.
 */
class Clone_class extends Base_stamp_brush_class {

	constructor(ctx) {
		super(ctx, 'clone', 'Clone Tool');
		this.Layer_raster = new Layer_raster_class();
		this.clone_coords = null; //position in document
		this.press_timer = null;
		this.expand_layer = true; //layer grows when cloned over its edge
	}

	load() {
		super.load();

		document.addEventListener('contextmenu', (event) => {
			if (config.TOOL.name != this.name || config.mouse.valid !== true || !event.target.closest('#main_wrapper')) {
				return;
			}
			event.preventDefault();
			this.set_source();
		});
	}

	pointerdown(e) {
		super.pointerdown(e);
		clearTimeout(this.press_timer);
		if (this.inputs.size > 0 || (config.TOOL.name == this.name && e.pointerType == 'touch' && config.mouse.click_valid)) {
			this.press_timer = setTimeout(() => this.set_source(), 2000);
		}
	}

	pointermove(e) {
		super.pointermove(e);
		var mouse = config.mouse;
		//finger is never completely still
		if (Math.hypot(mouse.x - mouse.click_x, mouse.y - mouse.click_y) * config.ZOOM > 5) {
			clearTimeout(this.press_timer);
		}
	}

	pointerup(e) {
		clearTimeout(this.press_timer);
		super.pointerup(e);
	}

	/**
	 * saves mouse position as source
	 */
	set_source() {
		if (!this.prepare_layer()) {
			return;
		}
		this.clone_coords = { x: config.mouse.x, y: config.mouse.y };
		alertify.success('Source coordinates saved.');
	}

	/**
	 * returns false if active layer can not be painted
	 */
	prepare_layer() {
		if (this.getParams().source_layer.value == 'Previous' && config.layer.type === null) {
			this.Layer_raster.raster();
		}
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return false;
		}
		return true;
	}

	stroke_start(e, point, input) {
		if (e.altKey) {
			this.set_source();
			return false;
		}
		if (!this.prepare_layer()) {
			return false;
		}
		if (this.clone_coords === null) {
			alertify.error('Source is empty, right click on image or use long press to save source position.');
			return false;
		}

		var layer = app.Layers.get_pixel_layer();
		var source_layer = layer;
		var image = app.Layers.get_pixel_source(layer);
		if (input.params.source_layer.value == 'Previous') {
			source_layer = app.Layers.find_previous(layer.id);
			if (source_layer == null) {
				alertify.error('Can not find previous layer.');
				return false;
			}
			if (source_layer.type != 'image') {
				alertify.error('Previous layer must be image, convert it to raster to apply this tool.');
				return false;
			}
			image = source_layer.link;
		}

		//both positions are from config.mouse, so they are rounded the same way
		//pixels of source layer -> document -> moved to painted position -> pixels of active layer
		var matrix = app.Selection.get_layer_matrix(layer).invertSelf()
			.translateSelf(config.mouse.x - this.clone_coords.x, config.mouse.y - this.clone_coords.y)
			.multiplySelf(app.Selection.get_layer_matrix(source_layer));
		if (Math.abs(matrix.a - 1) < 1e-6 && Math.abs(matrix.d - 1) < 1e-6 && Math.abs(matrix.b) < 1e-6
			&& Math.abs(matrix.c) < 1e-6) {
			//same size: copied pixels stay sharp
			matrix = new DOMMatrix([1, 0, 0, 1, Math.round(matrix.e), Math.round(matrix.f)]);
		}
		this.clone = { image: image, matrix: matrix };
		return super.stroke_start(e, point, input);
	}

	on_expand(dx, dy, stroke) {
		this.clone.matrix = new DOMMatrix().translateSelf(dx, dy).multiplySelf(this.clone.matrix);
	}

	compose(ctx, rect, stroke) {
		var canvas = this.create_canvas(rect.width, rect.height);
		var canvas_ctx = canvas.getContext('2d');
		canvas_ctx.drawImage(stroke.shape, -rect.x, -rect.y);
		canvas_ctx.globalCompositeOperation = 'source-in';
		canvas_ctx.translate(-rect.x, -rect.y);
		canvas_ctx.transform(...['a', 'b', 'c', 'd', 'e', 'f'].map((key) => this.clone.matrix[key]));
		canvas_ctx.drawImage(this.clone.image, 0, 0);
		ctx.drawImage(canvas, rect.x, rect.y);
	}

}

export default Clone_class;
