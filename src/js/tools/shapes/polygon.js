import config from './../../config.js';
import Base_point_shape_class from './../../core/base-point-shape.js';
import { fit_corners } from './../../libs/line-style.js';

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
			if (config.TOOL.name == this.name && event.code == 'Escape' && this.is_adding()) {
				this.finish_point_layer();
			}
		});
	}

	add_point(e, mouse) {
		var point = this.get_snapped_position(e, mouse.x, mouse.y);

		if (!this.is_adding() || this.get_params_hash() != this.params_hash) {
			//current layer is not ours, is finished, or params changed
			this.insert_point_layer([point]);
		}
		else {
			config.layer.data.push(point);
		}
		this.Base_layers.render();
	}

	move_added_point(e, mouse) {
		var data = config.layer.data;
		data[data.length - 1] = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), config.layer.id);
		this.Base_layers.render();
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
		fit_corners(ctx, data);
		ctx.fill();
		ctx.stroke();
	}

}

export default Polygon_class;
