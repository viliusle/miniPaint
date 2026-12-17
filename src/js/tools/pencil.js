import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './../core/base-brush.js';

/**
 * Pencil: square brush without anti-aliasing. Strokes stay editable: layer data is list of [x, y, size], null separates
 * strokes.
 */
class Pencil_class extends Base_brush_class {

	constructor(ctx) {
		super();
		this.name = 'pencil';
		this.layer = {};
		this.params_hash = false;
	}

	show_brush_cursor(mouse) {}

	stroke_start(e, point, input) {
		if (app.Layers.is_mask_edit(config.layer) && app.Layers.warn_if_locked()) {
			//draft is painted on mask of locked layer
			return false;
		}
		var params_hash = this.get_params_hash();
		var opacity = Math.round(config.ALPHA / 255 * 100);
		var params = this.get_layer_params(input.params);

		var in_selection = this.needs_new_draft();
		app.GUI.GUI_colors.add_recent();
		if (!this.can_continue_layer(params, params_hash) || in_selection) {
			//register new object - current layer is not ours or params changed, or painting in selection
			var previous_layer = config.layer;
			app.State.do_action(
				new app.Actions.Bundle_action('new_pencil_layer', 'New Pencil Layer', [
					new app.Actions.Insert_layer_action({
						type: this.name,
						data: [],
						opacity: opacity,
						params: params,
						status: 'draft',
						render_function: [this.name, 'render'],
						x: 0,
						y: 0,
						width: config.WIDTH,
						height: config.HEIGHT,
						hide_selection_if_active: true,
						rotate: null,
						is_vector: true,
						color: config.COLOR
					})
				])
			);
			this.params_hash = params_hash;
			if (in_selection) {
				this.start_draft(config.layer, previous_layer);
			}
		}
		else {
			//continue adding layer data, just register break
			const new_data = [...config.layer.data];
			if (new_data.length > 0) {
				new_data.push(null);
			}
			app.State.do_action(
				new app.Actions.Bundle_action('update_pencil_layer', 'Update Pencil Layer', [
					new app.Actions.Update_layer_action(config.layer.id, {
						data: new_data
					})
				])
			);
		}
		this.layer = config.layer;
		this.add_points([point]);
	}

	stroke_move(e, points) {
		this.add_points(points);
	}

	async stroke_end() {
		var layer = this.layer;
		layer.status = null;
		if (app.Layers.get_layer(layer.id) !== layer) {
			return;
		}
		await this.check_dimensions(layer);
		await this.apply_draft(layer, ['new_pencil_layer', 'update_pencil_layer']);
		this.Base_layers.render();
	}

	add_points(points) {
		var layer = this.layer;
		var data = layer.data;
		for (var point of points) {
			var x = Math.ceil(point.x - layer.x);
			var y = Math.ceil(point.y - layer.y);
			var size = Math.max(1, Math.round(point.size));
			var last = data[data.length - 1];
			if (last != null && last[0] == x && last[1] == y && last[2] >= size) {
				continue;
			}
			data.push([x, y, size]);
		}
		this.Base_layers.render();
	}

	render(ctx, layer) {
		this.render_aliased(ctx, layer);
	}

	/**
	 * draw without antialiasing, sharp, ugly mode.
	 *
	 * @param {object} ctx
	 * @param {object} layer
	 */
	render_aliased(ctx, layer) {
		if (layer.data.length == 0)
			return;
	
		var params = layer.params;
		var data = layer.data;
		var n = data.length;
		var size = params.size;

		//set styles
		ctx.fillStyle = layer.color;
		ctx.strokeStyle = layer.color;
		ctx.translate(layer.x, layer.y);

		//draw
		ctx.beginPath();
		ctx.moveTo(data[0][0], data[0][1]);
		for (var i = 1; i < n; i++) {
			if (data[i] === null) {
				//break
				ctx.beginPath();
			}
			else {
				//line
				size = data[i][2];
				if(size == undefined){
					size = 1;
				}

				if (data[i - 1] == null) {
					//exception - point
					ctx.fillRect(
						data[i][0] - Math.floor(size / 2) - 1,
						data[i][1] - Math.floor(size / 2) - 1,
						size,
						size
					);
				}
				else {
					//lines
					ctx.beginPath();
					if (data[i - 2] == null) {
						//start of stroke, line does not include its first point
						let start_size = data[i - 1][2] || 1;
						ctx.fillRect(
							data[i - 1][0] - Math.floor(start_size / 2) - 1,
							data[i - 1][1] - Math.floor(start_size / 2) - 1,
							start_size,
							start_size
						);
					}
					this.draw_simple_line(
						ctx,
						data[i - 1][0],
						data[i - 1][1],
						data[i][0],
						data[i][1],
						size
					);
				}
			}
		}
		if (n == 1 || data[1] == null) {
			//point
			ctx.beginPath();
			ctx.fillRect(
				data[0][0] - Math.floor(size / 2) - 1,
				data[0][1] - Math.floor(size / 2) - 1,
				size,
				size
			);
		}

		ctx.translate(-layer.x, -layer.y);
	}

	/**
	 * draws line without aliasing
	 *
	 * @param {object} ctx
	 * @param {int} from_x
	 * @param {int} from_y
	 * @param {int} to_x
	 * @param {int} to_y
	 * @param {int} size
	 */
	draw_simple_line(ctx, from_x, from_y, to_x, to_y, size) {
		var dist_x = from_x - to_x;
		var dist_y = from_y - to_y;
		var distance = Math.sqrt((dist_x * dist_x) + (dist_y * dist_y));
		var radiance = Math.atan2(dist_y, dist_x);

		for (var j = 0; j < distance; j++) {
			var x_tmp = Math.round(to_x + Math.cos(radiance) * j) - Math.floor(size / 2) - 1;
			var y_tmp = Math.round(to_y + Math.sin(radiance) * j) - Math.floor(size / 2) - 1;

			ctx.fillRect(x_tmp, y_tmp, size, size);
		}
	}

	/**
	 * recalculate layer x, y, width and height values.
	 */
	check_dimensions(layer) {
		var points = layer.data.filter((point) => point !== null);
		if (points.length == 0)
			return;

		//find bounds
		var min_x = Infinity, min_y = Infinity, max_x = -Infinity, max_y = -Infinity;
		for (var [x, y] of points) {
			min_x = Math.min(min_x, x);
			min_y = Math.min(min_y, y);
			max_x = Math.max(max_x, x);
			max_y = Math.max(max_y, y);
		}

		//change layers bounds
		return app.State.do_action(
			new app.Actions.Update_layer_action(layer.id, {
				x: layer.x + min_x,
				y: layer.y + min_y,
				width: max_x - min_x,
				height: max_y - min_y,
				data: layer.data.map((point) => point === null ? null : [point[0] - min_x, point[1] - min_y, point[2]]),
			}),
			{
				merge_with_history: ['new_pencil_layer', 'update_pencil_layer']
			}
		);
	}

}

export default Pencil_class;
