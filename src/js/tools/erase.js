import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';
import { segment_intersects_circle, segment_intersects_rectangle, point_distance, point_in_bounds } from '../libs/intersection.js';

class Erase_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.ctx = ctx;
		this.name = 'erase';
		this.tmpCanvas = null;
		this.tmpCanvasCtx = null;
		this.started = false;
		this.layer_undo_data = null;
	}

	load() {
		this.default_events();
	}

	default_dragMove(event, is_touch) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event, is_touch);

		//mouse cursor
		var mouse = this.get_mouse_info(event);
		var params = this.getParams();
		if (params.circle == true)
			this.show_mouse_cursor(mouse.x, mouse.y, params.size, 'circle');
		else
			this.show_mouse_cursor(mouse.x, mouse.y, params.size, 'rect');
	}

	on_params_update() {
		var params = this.getParams();
		var strict_element = document.querySelector('.attributes #strict');

		if (params.circle == false) {
			//hide strict controls
			strict_element.style.display = 'none';
		}
		else {
			//show strict controls
			strict_element.style.display = 'block';
		}
	}

	mousedown(e) {
		this.started = false;
		var mouse = this.get_mouse_info(e);
		var params = this.getParams();
		if (mouse.click_valid == false) {
			return;
		}
		if (!['image', 'brush', 'pencil'].includes(config.layer.type)) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (config.layer.is_vector == true && !['brush', 'pencil'].includes(config.layer.type)) {
			alertify.error('Layer is vector, convert it to raster to apply this tool.');
			return;
		}
		if (config.layer.type !== 'image' && app.Selection.has_selection()) {
			alertify.error('Layer is vector, convert it to raster to erase inside selection.');
			return;
		}
		if (config.layer.rotate || 0 > 0) {
			alertify.error('Erase on rotate object is disabled. Please rasterize first.');
			return;
		}
		this.started = true;

		//get canvas from layer
		if (config.layer.type === 'image') {
			this.tmpCanvas = document.createElement('canvas');
			this.tmpCanvasCtx = this.tmpCanvas.getContext("2d");
			this.tmpCanvas.width = config.layer.width_original;
			this.tmpCanvas.height = config.layer.height_original;
			this.tmpCanvasCtx.drawImage(app.Layers.get_pixel_source(config.layer), 0, 0);

			this.tmpCanvasCtx.scale(
				config.layer.width_original / config.layer.width,
				config.layer.height_original / config.layer.height
			);
		} else if (['brush', 'pencil'].includes(config.layer.type)) {
			this.layer_undo_data = JSON.parse(JSON.stringify(config.layer.data));
		}

		//do erase
		this.erase_general(this.tmpCanvasCtx, 'click', mouse, params.size, params.strict, params.circle);

		//register tmp canvas for faster redraw
		if (config.layer.type === 'image') {
			config.layer.link_canvas = this.tmpCanvas;
		}

		config.need_render = true;
	}

	mousemove(e, is_touch) {
		var mouse = this.get_mouse_info(e);
		var params = this.getParams();
		if (mouse.is_drag == false)
			return;
		if (mouse.click_valid == false) {
			return;
		}
		if (this.started == false) {
			return;
		}
		if (mouse.click_x == mouse.x && mouse.click_y == mouse.y) {
			//same coordinates
			return;
		}

		//do erase
		this.erase_general(this.tmpCanvasCtx, 'move', mouse, params.size, params.strict, params.circle, is_touch);

		//draw draft preview
		config.need_render = true;
	}

	mouseup(e) {
		if (this.started == false) {
			return;
		}
		delete config.layer.link_canvas;

		if (config.layer.type === 'image') {
			app.State.do_action(
				new app.Actions.Bundle_action('erase_tool', 'Erase Tool', [
					new app.Actions.Update_layer_image_action(this.tmpCanvas)
				])
			);
		} else if (['brush', 'pencil'].includes(config.layer.type)) {
			const new_data = config.layer.data;
			config.layer.data = this.layer_undo_data;
			app.State.do_action(
				new app.Actions.Bundle_action('erase_tool', 'Erase Tool', [
					new app.Actions.Update_layer_action(config.layer.id, { data: new_data })
				])
			)
		}

		//decrease memory
		if (this.tmpCanvas) {
			this.tmpCanvas.width = 1;
			this.tmpCanvas.height = 1;
			this.tmpCanvas = null;
			this.tmpCanvasCtx = null;
		}
	}

	erase_general(ctx, type, mouse, size, strict, is_circle, is_touch) {
		var mouse_x = Math.round(mouse.x) - config.layer.x;
		var mouse_y = Math.round(mouse.y) - config.layer.y;
		var alpha = config.ALPHA;
		var mouse_last_x = parseInt(mouse.last_x) - config.layer.x;
		var mouse_last_y = parseInt(mouse.last_y) - config.layer.y;

		if (config.layer.type === 'image') {

			ctx.beginPath();
			ctx.lineWidth = size;
			ctx.lineCap = 'round';
			ctx.lineJoin = 'round';
			if (alpha < 255)
				ctx.strokeStyle = "rgba(255, 255, 255, " + alpha / 255 / 10 + ")";
			else
				ctx.strokeStyle = "rgba(255, 255, 255, 1)";

			if (is_circle == false) {
				//rectangle
				var size_half = Math.ceil(size / 2);
				if (size == 1) {
					//single cell mode
					mouse_x = Math.floor(mouse.x) - config.layer.x;
					mouse_y = Math.floor(mouse.y) - config.layer.y;
					size_half = 0;
				}
				ctx.save();
				ctx.globalCompositeOperation = 'destination-out';
				ctx.fillStyle = "rgba(255, 255, 255, " + alpha / 255 + ")";
				ctx.fillRect(mouse_x - size_half, mouse_y - size_half, size, size);
				ctx.restore();
			}
			else {
				//circle
				ctx.save();

				if (strict == false) {
					var radgrad = ctx.createRadialGradient(
						mouse_x, mouse_y, size / 8,
						mouse_x, mouse_y, size / 2);
					if (type == 'click')
						radgrad.addColorStop(0, "rgba(255, 255, 255, " + alpha / 255 + ")");
					else if (type == 'move')
						radgrad.addColorStop(0, "rgba(255, 255, 255, " + alpha / 255 / 2 + ")");
					radgrad.addColorStop(1, "rgba(255, 255, 255, 0)");
				}

				//set Composite
				ctx.globalCompositeOperation = 'destination-out';
				if (strict == true)
					ctx.fillStyle = "rgba(255, 255, 255, " + alpha / 255 + ")";
				else
					ctx.fillStyle = radgrad;
				ctx.beginPath();
				ctx.arc(mouse_x, mouse_y, size / 2, 0, Math.PI * 2, true);
				ctx.fill();
				ctx.restore();
			}

			//extra work if mouse moving fast - fill gaps
			if (type == 'move' && is_circle == true && mouse_last_x != false && mouse_last_y != false && is_touch !== true) {
				ctx.save();
				ctx.globalCompositeOperation = 'destination-out';

				ctx.beginPath();
				ctx.moveTo(mouse_last_x, mouse_last_y);
				ctx.lineTo(mouse_x, mouse_y);
				ctx.stroke();

				ctx.restore();
			}

		} else if (config.layer.type === 'brush' || config.layer.type === 'pencil') {

			var size_half = Math.ceil(size / 2);
			const old_lines = (config.layer.type === 'pencil')
				? config.layer.data.reduce((groups, value) => {
						if (value === null) {
							if (groups.at(-1)?.length) groups.push([]);
						} else {
							groups.at(-1).push(value);
						}
						return groups;
					}, [[]]).filter(group => group.length)
				: config.layer.data;
			const new_lines = [];
			let current_line = [];

			for (const old_line of old_lines) {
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

			if (config.layer.type === 'pencil') {
				config.layer.data = new_lines.flatMap((group, i) =>
					i === 0 ? group : [null, ...group]
				);
			} else {
				config.layer.data = new_lines;
			}

		}
	}

}
export default Erase_class;
