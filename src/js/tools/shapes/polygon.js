import config from './../../config.js';
import Base_point_shape_class from './../../core/base-point-shape.js';

/**
 * Each click adds a corner, Escape finishes polygon.
 */
class Polygon_class extends Base_point_shape_class {

	constructor(ctx) {
		super(ctx, 'polygon');
		this.demo_fit = true;
	}

	load() {
		super.load();
		document.addEventListener('keydown', (event) => {
			if (config.TOOL.name == this.name && event.code == 'Escape') {
				config.layer.status = null;
			}
		});
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		var point = this.get_snapped_position(e, mouse.x, mouse.y);

		if (config.layer.type != this.name || this.get_params_hash() != this.params_hash
			|| (config.layer.data != null && config.layer.status != 'draft')) {
			//current layer is not ours, is finished, or params changed
			this.insert_point_layer([point]);
		}
		else {
			config.layer.data.push(point);
		}
		this.Base_layers.render();
	}

	mousemove(e) {
		if (this.get_mouse_info(e).is_drag) {
			this.move_last_point(e);
		}
	}

	mouseup(e) {
		this.move_last_point(e);
		this.snap_line_info = {x: null, y: null};
	}

	move_last_point(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		var data = config.layer.data;
		data[data.length - 1] = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), config.layer.id);
		this.Base_layers.render();
	}

	render_overlay() {
		super.render_overlay();

		if (config.TOOL.name == 'select' && config.layer.type == this.name) {
			this.control_points = {};
			for (var i in config.layer.data) {
				this.draw_control_point(i);
			}
		}
	}

	draw(ctx, x, y, width, height, params, layer) {
		var data = layer ? layer.data : [
			{x: 0, y: 0},
			{x: width, y: 0},
			{x: width * 1.1, y: height * 2 / 3},
			{x: width / 2, y: height / 3},
			{x: -width * 0.2, y: height},
		];
		if (data.length == 0) {
			return;
		}
		ctx.beginPath();
		for (var point of data) {
			ctx.lineTo(x + point.x, y + point.y);
		}
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}

}

export default Polygon_class;
