import config from './../config.js';
import app from './../app.js';
import Remove_class from './remove.js';
import { heal_canvas } from './../libs/inpaint/inpaint.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Healing brush: painted spots get texture from other place, but keep colors of surroundings. Texture is found
 * automatically, or copied from position chosen with Alt + click or right click. Painting works like in Remove tool.
 */
class Heal_class extends Remove_class {

	constructor(ctx) {
		super(ctx);
		this.name = 'heal';
		this.title = 'Healing Brush Tool';
		this.progress_message = 'Healing...';
		this.source = null; //{layer_id, x, y} in layer pixels
		this.offset = null; //from painted to source position, layer pixels, null if texture is found automatically
		this.bounds = null; //painted area, layer pixels
	}

	load() {
		super.load();

		document.addEventListener('contextmenu', (event) => {
			if (config.TOOL.name != this.name || !this.is_sampled() || config.mouse.valid !== true
				|| !event.target.closest('#main_wrapper')) {
				return;
			}
			event.preventDefault();
			this.set_source();
		});
	}

	is_sampled() {
		return this.getParams().source.value == 'Sampled';
	}

	/**
	 * saves mouse position as source of texture
	 */
	set_source() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		var layer = config.layer;
		var position = app.Selection.get_layer_matrix(layer).invertSelf()
			.transformPoint(new DOMPoint(config.mouse.x, config.mouse.y));
		this.source = { layer_id: layer.id, x: position.x, y: position.y };
		config.need_render = true;
		alertify.success('Source coordinates saved.');
	}

	mousedown(e) {
		this.started = false;
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		this.offset = null;
		this.bounds = null;
		if (this.is_sampled()) {
			if (e.altKey) {
				this.set_source();
				return;
			}
			if (this.source == null || this.source.layer_id != config.layer.id) {
				alertify.error('Source is empty, use Alt + click or right click on image to save source position.');
				return;
			}
			if (!this.busy) {
				//each stroke starts from source position
				var position = app.Selection.get_layer_matrix(config.layer).invertSelf()
					.transformPoint(new DOMPoint(mouse.x, mouse.y));
				this.offset = {
					x: Math.round(this.source.x - position.x),
					y: Math.round(this.source.y - position.y),
				};
			}
		}
		super.mousedown(e);
	}

	draw_mask(mouse, type) {
		super.draw_mask(mouse, type);

		//painted area, with previous position
		var radius = this.getParams().size / 2 + 2;
		var inverse = this.mask_matrix.inverse();
		var points = [[mouse.x, mouse.y]];
		if (type == 'move' && mouse.last_x !== false && mouse.last_y !== false) {
			points.push([mouse.last_x, mouse.last_y]);
		}
		for (var [x, y] of points) {
			for (var [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
				var point = inverse.transformPoint(new DOMPoint(x + dx * radius, y + dy * radius));
				var b = this.bounds = this.bounds || { left: point.x, top: point.y, right: point.x, bottom: point.y };
				b.left = Math.min(b.left, point.x);
				b.top = Math.min(b.top, point.y);
				b.right = Math.max(b.right, point.x);
				b.bottom = Math.max(b.bottom, point.y);
			}
		}
	}

	/**
	 * returns painted area as integer rectangle inside of layer, or null
	 */
	get_painted_rect() {
		if (this.bounds == null || this.mask_canvas == null) {
			return null;
		}
		var x = Math.max(0, Math.floor(this.bounds.left));
		var y = Math.max(0, Math.floor(this.bounds.top));
		var right = Math.min(this.mask_canvas.width, Math.ceil(this.bounds.right));
		var bottom = Math.min(this.mask_canvas.height, Math.ceil(this.bounds.bottom));
		if (right <= x || bottom <= y) {
			return null;
		}
		return { x: x, y: y, width: right - x, height: bottom - y };
	}

	process(source_link, mask_canvas, on_progress) {
		var rect = this.get_painted_rect();
		if (rect == null) {
			return Promise.resolve(null);
		}
		return heal_canvas(source_link, mask_canvas, rect, this.offset, on_progress);
	}

	render_overlay(ctx) {
		var rect = this.offset != null ? this.get_painted_rect() : null;
		if (rect == null) {
			super.render_overlay(ctx);
		}
		else {
			//copied texture, its colors are changed after mouse up
			var canvas = document.createElement('canvas');
			canvas.width = rect.width;
			canvas.height = rect.height;
			var canvas_ctx = canvas.getContext('2d');
			canvas_ctx.drawImage(this.mask_canvas, -rect.x, -rect.y);
			canvas_ctx.globalCompositeOperation = 'source-in';
			canvas_ctx.drawImage(app.Layers.get_pixel_source(this.mask_layer),
				-rect.x - this.offset.x, -rect.y - this.offset.y);
			ctx.save();
			ctx.transform(...this.get_matrix_values());
			ctx.drawImage(canvas, rect.x, rect.y);
			ctx.restore();
		}
		this.render_source(ctx);
	}

	/**
	 * draws cross at source position, it moves together with mouse while painting
	 */
	render_source(ctx) {
		if (this.source == null || this.source.layer_id != config.layer.id || config.layer.width_original == null
			|| !this.is_sampled()) {
			return;
		}
		var matrix = app.Selection.get_layer_matrix(config.layer);
		var position = matrix.transformPoint(new DOMPoint(this.source.x, this.source.y));
		if (this.started) {
			position.x += config.mouse.x - config.mouse.click_x;
			position.y += config.mouse.y - config.mouse.click_y;
		}
		var size = 8 / config.ZOOM;
		ctx.save();
		for (var [color, width] of [['#ffffff', 3], ['#000000', 1]]) {
			ctx.strokeStyle = color;
			ctx.lineWidth = width / config.ZOOM;
			ctx.beginPath();
			ctx.moveTo(position.x - size, position.y);
			ctx.lineTo(position.x + size, position.y);
			ctx.moveTo(position.x, position.y - size);
			ctx.lineTo(position.x, position.y + size);
			ctx.stroke();
		}
		ctx.restore();
	}

}

export default Heal_class;
