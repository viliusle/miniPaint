import config from './../../config.js';
import Base_shape_class from './../../core/base-shape.js';

/**
 * Line from start point: x, y of layer is start, width and height can be negative.
 */
class Line_class extends Base_shape_class {

	constructor(ctx, name = 'line') {
		super(ctx, name);
	}

	get_layer_settings() {
		return { rotate: null, color: config.COLOR };
	}

	get_shape_box(e, mouse) {
		var position = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), config.layer.id);
		var width = position.x - this.layer.x;
		var height = position.y - this.layer.y;

		if (e.ctrlKey == true || e.metaKey) {
			//one direction only
			if (Math.abs(width) < Math.abs(height)) {
				width = 0;
			}
			else {
				height = 0;
			}
		}
		return { width, height };
	}

	demo(ctx, x, y, width, height) {
		this.set_demo_styles(ctx);
		this.draw_line(ctx, x, y, x + width, y + height, 2);
	}

	render(ctx, layer) {
		if (layer.width == 0 && layer.height == 0) {
			return;
		}
		ctx.fillStyle = layer.color;
		ctx.strokeStyle = layer.color;
		ctx.lineWidth = layer.params.size;
		ctx.lineCap = 'round';
		this.draw_line(ctx, layer.x, layer.y, layer.x + layer.width, layer.y + layer.height, layer.params.size);
	}

	draw_line(ctx, from_x, from_y, to_x, to_y, size) {
		ctx.beginPath();
		ctx.moveTo(from_x, from_y);
		ctx.lineTo(to_x, to_y);
		ctx.stroke();
	}

}

export default Line_class;
