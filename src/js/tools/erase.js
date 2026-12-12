import app from './../app.js';
import config from './../config.js';
import Base_stamp_brush_class from './../core/base-stamp-brush.js';
import { Dab_walker } from './../libs/brush-engine.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';
import { segment_intersects_circle, segment_intersects_rectangle, point_distance, point_in_bounds } from '../libs/intersection.js';

/**
 * Eraser. Image layers (or layer mask) lose pixels, brush and pencil layers are cut: their lines stay editable.
 */
class Erase_class extends Base_stamp_brush_class {

	constructor(ctx) {
		super(ctx, 'erase', 'Erase Tool');
		this.vector = null; //erased brush or pencil layer
	}

	show_brush_cursor(mouse) {
		var params = this.getParams();
		this.show_mouse_cursor(mouse.x, mouse.y, params.size, params.circle == true ? 'circle' : 'rect');
	}

	stroke_start(e, point, input) {
		var layer = config.layer;
		if (!app.Layers.has_pixels() && ['brush', 'pencil'].includes(layer.type)) {
			if (app.Selection.has_selection()) {
				alertify.error('Layer is vector, convert it to raster to erase inside selection.');
				return false;
			}
			if (layer.rotate) {
				alertify.error('Erase on rotate object is disabled. Please rasterize first.');
				return false;
			}
			this.vector = {
				layer: layer,
				params: input.params,
				old_data: layer.data,
				walker: new Dab_walker(0.2, 1),
			};
			this.erase_vector([point]);
			return;
		}
		if (layer.is_vector == true && !app.Layers.has_pixels()) {
			alertify.error('Layer is vector, convert it to raster to apply this tool.');
			return false;
		}
		input.params.alpha = config.ALPHA / 255;
		return super.stroke_start(e, point, input);
	}

	stroke_move(e, points, input) {
		if (this.vector != null) {
			this.erase_vector(points);
			return;
		}
		super.stroke_move(e, points, input);
	}

	stroke_end(e, input) {
		if (this.vector == null) {
			super.stroke_end(e, input);
			return;
		}
		var { layer, old_data } = this.vector;
		this.vector = null;
		var new_data = layer.data;
		layer.data = old_data;
		config.need_render = true;
		if (app.Layers.get_layer(layer.id) == null) {
			return;
		}
		app.State.do_action(
			new app.Actions.Bundle_action('erase_tool', 'Erase Tool', [
				new app.Actions.Update_layer_action(layer.id, { data: new_data })
			])
		);
	}

	draw_mark(ctx, dab, stroke) {
		if (stroke.params.circle == true) {
			super.draw_mark(ctx, dab, stroke);
			return;
		}
		//square, in whole pixels
		var size = Math.max(1, Math.round(dab.size));
		var x = size == 1 ? Math.floor(dab.x) : Math.round(dab.x) - Math.ceil(size / 2);
		var y = size == 1 ? Math.floor(dab.y) : Math.round(dab.y) - Math.ceil(size / 2);
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(x, y, size, size);
	}

	compose(ctx, rect, stroke) {
		ctx.globalCompositeOperation = 'destination-out';
		ctx.globalAlpha = stroke.params.alpha;
		ctx.drawImage(stroke.shape, rect.x, rect.y, rect.width, rect.height, rect.x, rect.y, rect.width, rect.height);
	}

	erase_vector(points) {
		var { layer, params, walker } = this.vector;
		for (var point of points) {
			for (var dab of walker.add(point)) {
				this.cut_lines(layer, dab.x - layer.x, dab.y - layer.y, dab.size, params.circle);
			}
		}
		config.need_render = true;
	}

	/**
	 * removes parts of lines inside of circle or square
	 */
	cut_lines(layer, mouse_x, mouse_y, size, is_circle) {
		var size_half = Math.ceil(size / 2);
		const old_lines = (layer.type === 'pencil')
			? layer.data.reduce((groups, value) => {
					if (value === null) {
						if (groups.at(-1)?.length) groups.push([]);
					} else {
						groups.at(-1).push(value);
					}
					return groups;
				}, [[]]).filter(group => group.length)
			: layer.data;
		const new_lines = [];
		let current_line = [];

		for (const old_line of old_lines) {
			if (old_line.length === 1) {
				//point
				const [x, y] = old_line[0];
				const is_inside = is_circle ? point_distance(x, y, mouse_x, mouse_y) < size_half
					: point_in_bounds(x, y, mouse_x - size_half, mouse_x + size_half, mouse_y - size_half, mouse_y + size_half);
				if (!is_inside) {
					new_lines.push(old_line);
				}
				continue;
			}
			for (let i = 1; i < old_line.length; i++) {
				const [a_x, a_y, a_width] = old_line[i - 1];
				const [b_x, b_y, b_width] = old_line[i];

				let a_inside;
				let b_inside;
				if (is_circle) {
					a_inside = point_distance(a_x, a_y, mouse_x, mouse_y) < size_half;
					b_inside = point_distance(b_x, b_y, mouse_x, mouse_y) < size_half;
				} else {
					a_inside = point_in_bounds(a_x, a_y, mouse_x - size_half, mouse_x + size_half, mouse_y - size_half, mouse_y + size_half);
					b_inside = point_in_bounds(b_x, b_y, mouse_x - size_half, mouse_x + size_half, mouse_y - size_half, mouse_y + size_half);
				}

				if (i === 1 && !a_inside) {
					current_line.push([a_x, a_y, a_width]);
				}

				let intersections;
				if (is_circle) {
					intersections = segment_intersects_circle(
						a_x, a_y, b_x, b_y, mouse_x, mouse_y, size_half
					).sort((ia, ib) => ia.t1 - ib.t1);
				} else {
					intersections = segment_intersects_rectangle(
						a_x, a_y, b_x, b_y, mouse_x - size_half, mouse_x + size_half, mouse_y - size_half, mouse_y + size_half
					);
				}
				if (a_inside != b_inside) {
					if (intersections.length > 0) {
						if (b_inside) {
							current_line.push(
								[
									intersections[0].x,
									intersections[0].y,
									a_width * (1 - intersections[0].t1) + b_width * (intersections[0].t1)
								],
								// Repeating due to the curve estimation formula in the brush tool
								[
									intersections[0].x,
									intersections[0].y,
									a_width * (1 - intersections[0].t1) + b_width * (intersections[0].t1)
								]
							);
							new_lines.push(current_line);
							current_line = [];
						} else {
							if (current_line.length > 0) {
								new_lines.push(current_line);
								current_line = [];
							}
							current_line.push(
								[
									intersections[0].x,
									intersections[0].y,
									a_width * (1 - intersections[0].t1) + b_width * (intersections[0].t1)
								],
								[b_x, b_y, b_width]
							);
						}
					}
				} else if (!b_inside) {
					if (!a_inside && intersections.length > 1) {
						current_line.push(
							[
								intersections[0].x,
								intersections[0].y,
								a_width * (1 - intersections[0].t1) + b_width * (intersections[0].t1)
							],
							// Repeating due to the curve estimation formula in the brush tool
							[
								intersections[0].x,
								intersections[0].y,
								a_width * (1 - intersections[0].t1) + b_width * (intersections[0].t1)
							]
						);
						new_lines.push(current_line);
						current_line = [
							[
								intersections[1].x,
								intersections[1].y,
								a_width * (1 - intersections[1].t1) + b_width * (intersections[1].t1)
							],
							[b_x, b_y, b_width]
						];
					} else {
						current_line.push([b_x, b_y, b_width]);
					}
				}
			}
			if (current_line.length > 0) {
				new_lines.push(current_line);
				current_line = [];
			}
		}

		if (layer.type === 'pencil') {
			layer.data = new_lines.flatMap((group, i) =>
				i === 0 ? group : [null, ...group]
			);
		} else {
			layer.data = new_lines;
		}
	}

}

export default Erase_class;
