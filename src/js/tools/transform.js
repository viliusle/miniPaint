import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_class from './../core/base-selection.js';
import GUI_tools_class from './../core/gui/gui-tools.js';
import Helper_class from './../libs/helpers.js';
import { apply_mask } from './../libs/layer-mask.js';
import { transform_image, release_transform } from './../libs/transform-gl.js';
import {
	get_default_warp,
	get_quad_matrix,
	invert_matrix,
	apply_matrix,
	get_warped_point,
	drag_warp_surface,
	get_layer_geometry,
	create_mesh,
	get_bounds,
	find_image_point,
} from './../libs/transform-mesh.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

//screen pixels
const HANDLE_SIZE = 9;
const HANDLE_DISTANCE = 12;
//limits of result
const MAX_SIDE = 16384;
const MAX_PIXELS = 120 * 1000 * 1000;
const MAX_PREVIEW_PIXELS = 8 * 1000 * 1000;

//unit space positions of handles: corners (same order as quad), then middles of top, right, bottom, left side
const HANDLES = [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];

/**
 * Free transform of image layer: handles on canvas change position, size, rotation, skew, perspective and warp. Result is
 * only shown (layer._transform_preview) until it is applied: Enter, "Apply" button, or other tool, layer or menu item
 * selected. Escape cancels.
 *
 * Simple move, resize and rotation change only layer properties. Otherwise layer gets new pixels, in document resolution.
 * Like other geometry changes, it ignores pixel selection, and layer mask is changed together with pixels.
 */
class Transform_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.GUI_tools = new GUI_tools_class();
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'transform';
		this.session = null;
		this.drag = null;
		this.busy = false;

		//own handles are used
		this.Base_selection = new Base_selection_class(ctx, {
			enable_background: false,
			enable_borders: false,
			enable_controls: false,
			enable_rotation: false,
			enable_move: false,
			data_function: () => null,
		}, this.name);
	}

	load() {
		this.default_events();

		//capture: these keys have other meaning while there are changes
		document.addEventListener('keydown', (event) => {
			if (config.TOOL.name == this.name && this.session != null && !this.Helper.is_input(event.target)
				&& document.querySelectorAll('#popups .popup').length == 0 && this.on_key(event)) {
				event.preventDefault();
				event.stopPropagation();
			}
		}, true);
	}

	//tool events

	on_activate() {
		this.session = null;
		config.need_render = true;
	}

	on_leave() {
		var session = this.close_session();
		if (session != null) {
			//separate history step, after tool is changed
			this.busy = true;
			setTimeout(() => this.apply(session), 0);
		}
	}

	on_params_update(data) {
		if (data.key == 'apply' || data.key == 'reset') {
			//buttons
			this.get_attributes()[data.key] = true;
			this.GUI_tools.show_action_attributes();
			if (this.update_session() == null) {
				this.show_layer_error();
			}
			else if (data.key == 'apply') {
				this.finish_changes();
			}
			else {
				this.cancel();
			}
		}
		config.need_render = true;
	}

	get_attributes() {
		return config.TOOLS.find((tool) => tool.name == this.name).attributes;
	}

	get_mode() {
		return this.get_attributes().mode.value;
	}

	show_layer_error() {
		alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
	}

	/**
	 * Applies changes that are not applied yet. Also called before menu item is used.
	 *
	 * @returns {Promise|null} null if there is nothing to apply
	 */
	finish_changes() {
		var session = this.close_session();
		return session != null ? this.apply(session) : null;
	}

	//session: transformation of one layer

	/**
	 * starts session for active layer, or ends it if layer was changed
	 *
	 * @returns {object|null} null if active layer can not be transformed
	 */
	update_session() {
		var session = this.session;
		var layer = config.layer;
		if (session != null) {
			if (!this.is_unchanged(session)) {
				//e.g. undo, or layer was deleted
				var had_changes = session.shape !== session.original;
				this.session = null;
				this.drag = null;
				this.clear_preview(session.layer);
				if (had_changes) {
					alertify.error('Layer was changed, transformation was canceled.');
				}
			}
			else if (session.layer !== layer) {
				//other layer selected
				this.finish_changes();
			}
		}
		if (this.session == null && this.can_transform(layer)) {
			var matrix = app.Selection.get_layer_matrix(layer);
			var quad = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => {
				var point = matrix.transformPoint(new DOMPoint(x * layer.width_original, y * layer.height_original));
				return [point.x, point.y];
			});
			var shape = { quad: quad, warp: null };
			this.session = {
				layer: layer,
				key: this.get_layer_key(layer),
				link: layer.link,
				mask: layer.mask,
				original: shape,
				shape: shape,
				steps: [], //previous shapes, for undo
				preview_source: null,
			};
		}
		return this.session;
	}

	can_transform(layer) {
		return layer != null && layer.type == 'image' && layer.link != null && layer.link.complete !== false
			&& layer.width > 0 && layer.height > 0;
	}

	get_layer_key(layer) {
		return [layer.x, layer.y, layer.width, layer.height, layer.rotate].join(',');
	}

	is_unchanged(session) {
		var layer = session.layer;
		return config.layers.includes(layer) && layer.link === session.link && layer.mask === session.mask
			&& this.get_layer_key(layer) == session.key;
	}

	/**
	 * ends session
	 *
	 * @returns {object|null} session, if it has changes that can be applied
	 */
	close_session() {
		var session = this.session;
		this.session = null;
		this.drag = null;
		if (session == null) {
			return null;
		}
		this.clear_preview(session.layer);
		return session.shape !== session.original && this.is_unchanged(session) ? session : null;
	}

	clear_preview(layer) {
		delete layer._transform_preview;
		release_transform();
		config.need_render = true;
	}

	cancel() {
		if (this.session != null) {
			this.clear_preview(this.session.layer);
		}
		this.session = null;
		this.drag = null;
	}

	/**
	 * changes shape, if it is possible
	 *
	 * @param {object} shape {quad, warp}
	 * @returns {boolean}
	 */
	set_shape(shape) {
		var values = [...shape.quad, ...(shape.warp || [])].flat();
		var bounds = values.every((value) => isFinite(value)) ? get_bounds(shape) : null;
		if (bounds == null || bounds.width > MAX_SIDE || bounds.height > MAX_SIDE
			|| bounds.width * bounds.height > MAX_PIXELS) {
			return false;
		}
		this.session.shape = shape;
		this.session.bounds = bounds;
		this.render_preview();
		return true;
	}

	/**
	 * draws result in resolution of screen
	 */
	render_preview() {
		var { layer, shape, original, bounds } = this.session;
		if (shape === original) {
			this.clear_preview(layer);
			return;
		}
		if (this.session.preview_source == null) {
			this.session.preview_source = this.Base_layers.has_active_mask(layer) ? apply_mask(layer.link, layer.mask) : layer.link;
		}
		var scale = Math.min(1, config.ZOOM, Math.sqrt(MAX_PREVIEW_PIXELS / (bounds.width * bounds.height)));
		var canvas = transform_image(this.session.preview_source, shape, bounds, scale);
		layer._transform_preview = {
			canvas: canvas,
			x: bounds.x,
			y: bounds.y,
			//canvas size is rounded
			width: canvas.width / scale,
			height: canvas.height / scale,
		};
		this.session.preview_scale = scale;
		config.need_render = true;
	}

	/**
	 * saves result into layer, one history step
	 */
	async apply(session) {
		this.busy = true;
		try {
			if (!this.is_unchanged(session)) {
				return;
			}
			await app.State.do_action(
				new app.Actions.Bundle_action('transform_layer', 'Free Transform', this.get_actions(session))
			);
		}
		finally {
			release_transform();
			this.busy = false;
			config.need_render = true;
		}
	}

	get_actions(session) {
		var { layer, shape } = session;
		var geometry = get_layer_geometry(shape);
		if (geometry != null) {
			//layer keeps its pixels
			return [
				new app.Actions.Update_layer_action(layer.id, {
					x: Math.round(geometry.x),
					y: Math.round(geometry.y),
					width: Math.max(1, Math.round(geometry.width)),
					height: Math.max(1, Math.round(geometry.height)),
					rotate: Math.round(geometry.rotate * 100) / 100 % 360,
				}),
			];
		}

		var rect = get_bounds(shape);
		var canvas = transform_image(layer.link, shape, rect);
		var actions = [
			new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
		];
		var mask_action = this.Base_layers.get_mask_transform_action(layer, rect.width, rect.height, (ctx, mask) => {
			ctx.drawImage(transform_image(mask, shape, rect, 1, false), 0, 0);
		});
		if (mask_action != null) {
			actions.push(mask_action);
		}
		actions.push(
			new app.Actions.Update_layer_action(layer.id, {
				x: rect.x,
				y: rect.y,
				width: rect.width,
				height: rect.height,
				width_original: rect.width,
				height_original: rect.height,
				rotate: 0,
			})
		);
		return actions;
	}

	//keyboard

	/**
	 * @returns {boolean} true if key was used
	 */
	on_key(event) {
		var session = this.session;
		var has_changes = session.shape !== session.original;
		var ctrl = event.ctrlKey || event.metaKey;
		var key = event.key;
		var arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

		if (arrows[key] != undefined && !ctrl && !event.altKey) {
			var distance = event.shiftKey ? 10 : 1;
			this.add_step();
			this.move(session.shape, arrows[key][0] * distance, arrows[key][1] * distance);
			return true;
		}
		if (!has_changes) {
			return false;
		}
		if (key == 'Enter') {
			this.finish_changes();
			return true;
		}
		if (key == 'Escape') {
			this.cancel();
			return true;
		}
		if ((key || '').toLowerCase() == 'z' && ctrl && !event.shiftKey) {
			//undo of last drag
			this.drag = null;
			this.set_shape(session.steps.pop() || session.original);
			return true;
		}
		if (!event.altKey && (ctrl ? /^[scglm]$/i : /^[a-z]$/i).test(key)) {
			//shortcut of other command (save, copy, rotate...), it must get the transformed layer, same as menu items
			var target = event.target;
			var { code, keyCode, shiftKey, ctrlKey, metaKey } = event;
			this.finish_changes().then(() => {
				target.dispatchEvent(new KeyboardEvent('keydown', {
					key, code, keyCode, shiftKey, ctrlKey, metaKey, bubbles: true, cancelable: true,
				}));
			});
			return true;
		}
		return false;
	}

	add_step() {
		this.session.steps.push(this.session.shape);
	}

	//mouse

	default_dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);
		if (this.drag == null && this.session != null) {
			document.getElementById('main_wrapper').style.cursor = this.get_cursor(this.get_hit(config.mouse.x, config.mouse.y));
		}
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		if (this.busy) {
			return;
		}
		if (this.update_session() == null) {
			this.show_layer_error();
			return;
		}
		if (e.cancelable && e.type == 'mousedown') {
			//no native drag and drop
			e.preventDefault();
		}
		var hit = this.get_hit(mouse.x, mouse.y);
		this.drag = {
			hit: hit,
			shape: this.session.shape, //at start
			x: mouse.x,
			y: mouse.y,
			moved: false,
		};
		if (hit.type == 'surface') {
			//grabbed point of image
			this.drag.image_point = find_image_point(create_mesh(this.session.shape), mouse.x, mouse.y);
		}
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag == null || this.session == null || mouse.is_drag == false) {
			return;
		}
		var drag = this.drag;
		var dx = mouse.x - drag.x;
		var dy = mouse.y - drag.y;
		if (!drag.moved) {
			if (dx == 0 && dy == 0) {
				return;
			}
			drag.moved = true;
			this.add_step();
		}

		if (drag.hit.type == 'move') {
			if (e.shiftKey) {
				//one direction
				if (Math.abs(dx) > Math.abs(dy)) {
					dy = 0;
				}
				else {
					dx = 0;
				}
			}
			this.move(drag.shape, Math.round(dx), Math.round(dy));
		}
		else if (drag.hit.type == 'rotate') {
			this.rotate(drag.shape, mouse, e.shiftKey);
		}
		else if (drag.hit.type == 'handle') {
			var mode = this.get_mode();
			if (mode == 'Perspective' && drag.hit.index < 4) {
				this.change_perspective(drag.shape, drag.hit.index, dx, dy);
			}
			else if (mode != 'Free' || e.ctrlKey || e.metaKey) {
				this.distort(drag.shape, drag.hit.index, dx, dy);
			}
			else {
				this.scale(drag.shape, drag.hit.index, dx, dy, !e.shiftKey, e.altKey);
			}
		}
		else {
			this.warp(drag, dx, dy);
		}
	}

	mouseup(e) {
		this.drag = null;
	}

	/**
	 * returns what is at mouse position
	 *
	 * @returns {{type: string, index: int}} type: handle, point (of warp), surface (of warp), move, rotate
	 */
	get_hit(x, y) {
		var distance = HANDLE_DISTANCE / config.ZOOM;
		var is_warp = this.get_mode() == 'Warp';
		var nearest = -1;
		(is_warp ? this.get_warp_points() : this.get_handles()).forEach((point, index) => {
			var value = Math.hypot(point[0] - x, point[1] - y);
			if (value < distance) {
				distance = value;
				nearest = index;
			}
		});
		if (nearest != -1) {
			return { type: is_warp ? 'point' : 'handle', index: nearest };
		}
		var mesh = create_mesh(this.session.shape);
		var is_inside = mesh != null && find_image_point(mesh, x, y) != null;
		if (is_warp) {
			return { type: is_inside ? 'surface' : 'none', index: -1 };
		}
		return { type: is_inside ? 'move' : 'rotate', index: -1 };
	}

	get_cursor(hit) {
		return { handle: 'pointer', point: 'pointer', surface: 'move', move: 'move', rotate: 'grab' }[hit.type] || 'default';
	}

	/**
	 * document positions of 8 handles
	 */
	get_handles() {
		var { quad, warp } = this.session.shape;
		var matrix = get_quad_matrix(quad);
		return HANDLES.map(([u, v]) => apply_matrix(matrix, get_warped_point(warp, u, v)));
	}

	/**
	 * document positions of 16 control points
	 */
	get_warp_points() {
		var { quad, warp } = this.session.shape;
		var matrix = get_quad_matrix(quad);
		return (warp || get_default_warp()).map((point) => apply_matrix(matrix, point));
	}

	//changes of shape

	map_quad(shape, callback) {
		return this.set_shape({ quad: shape.quad.map(callback), warp: shape.warp });
	}

	move(shape, dx, dy) {
		this.map_quad(shape, ([x, y]) => [x + dx, y + dy]);
	}

	get_center(quad) {
		return [0, 1].map((i) => (quad[0][i] + quad[1][i] + quad[2][i] + quad[3][i]) / 4);
	}

	rotate(shape, mouse, snap) {
		var [center_x, center_y] = this.get_center(shape.quad);
		var angle = Math.atan2(mouse.y - center_y, mouse.x - center_x) - Math.atan2(this.drag.y - center_y, this.drag.x - center_x);
		if (snap) {
			var step = Math.PI / 12;
			angle = Math.round(angle / step) * step;
		}
		var cos = Math.cos(angle);
		var sin = Math.sin(angle);
		this.map_quad(shape, ([x, y]) => [
			center_x + (x - center_x) * cos - (y - center_y) * sin,
			center_y + (x - center_x) * sin + (y - center_y) * cos,
		]);
	}

	/**
	 * @param {object} shape at start of drag
	 * @param {int} index handle
	 * @param {number} dx distance from start
	 * @param {number} dy
	 * @param {boolean} keep_ratio
	 * @param {boolean} from_center opposite side also moves
	 */
	scale(shape, index, dx, dy, keep_ratio, from_center) {
		var [p0, p1, p2, p3] = shape.quad;
		var matrix = get_quad_matrix(shape.quad);
		var handle = apply_matrix(matrix, HANDLES[index]);
		var [u, v] = HANDLES[index];
		//this point stays
		var anchor = from_center ? this.get_center(shape.quad) : apply_matrix(matrix, [1 - u, 1 - v]);
		//directions of image sides
		var a = [(p1[0] - p0[0] + p2[0] - p3[0]) / 2, (p1[1] - p0[1] + p2[1] - p3[1]) / 2];
		var b = [(p3[0] - p0[0] + p2[0] - p1[0]) / 2, (p3[1] - p0[1] + p2[1] - p1[1]) / 2];
		var determinant = a[0] * b[1] - a[1] * b[0];
		//vector as parts of a and b
		var split = (x, y) => [(x * b[1] - y * b[0]) / determinant, (y * a[0] - x * a[1]) / determinant];

		var start = [handle[0] - anchor[0], handle[1] - anchor[1]];
		var scale_a = 1;
		var scale_b = 1;
		if (index < 4 && keep_ratio) {
			scale_a = scale_b = 1 + (dx * start[0] + dy * start[1]) / (start[0] * start[0] + start[1] * start[1]);
		}
		else {
			var old_parts = split(start[0], start[1]);
			var parts = split(start[0] + dx, start[1] + dy);
			if (u != 0.5) {
				scale_a = parts[0] / old_parts[0];
			}
			if (v != 0.5) {
				scale_b = parts[1] / old_parts[1];
			}
		}
		this.map_quad(shape, ([x, y]) => {
			var parts = split(x - anchor[0], y - anchor[1]);
			return [
				anchor[0] + parts[0] * scale_a * a[0] + parts[1] * scale_b * b[0],
				anchor[1] + parts[0] * scale_a * a[1] + parts[1] * scale_b * b[1],
			];
		});
	}

	/**
	 * moves one corner, or both corners of side
	 */
	distort(shape, index, dx, dy) {
		var corners = index < 4 ? [index] : [index - 4, (index - 3) % 4];
		this.map_quad(shape, ([x, y], i) => corners.includes(i) ? [x + dx, y + dy] : [x, y]);
	}

	/**
	 * corner moves along one of its sides, and other corner of that side moves the same distance to opposite direction
	 */
	change_perspective(shape, index, dx, dy) {
		var quad = shape.quad;
		var best = null;
		for (var other of [(index + 1) % 4, (index + 3) % 4]) {
			var side = [quad[other][0] - quad[index][0], quad[other][1] - quad[index][1]];
			var length = Math.hypot(side[0], side[1]);
			var distance = (dx * side[0] + dy * side[1]) / length;
			if (best == null || Math.abs(distance) > Math.abs(best.distance)) {
				best = { other: other, distance: distance, x: side[0] / length * distance, y: side[1] / length * distance };
			}
		}
		this.map_quad(shape, ([x, y], i) => {
			if (i == index) {
				return [x + best.x, y + best.y];
			}
			return i == best.other ? [x - best.x, y - best.y] : [x, y];
		});
	}

	/**
	 * moves control point, or point of image
	 */
	warp(drag, dx, dy) {
		var shape = drag.shape;
		var warp = shape.warp || get_default_warp();
		var inverse = invert_matrix(get_quad_matrix(shape.quad));
		var start = apply_matrix(inverse, [drag.x, drag.y]);
		var end = apply_matrix(inverse, [drag.x + dx, drag.y + dy]);
		var x = end[0] - start[0];
		var y = end[1] - start[1];

		if (drag.hit.type == 'point') {
			var index = drag.hit.index;
			var moved = [index];
			var column = index % 4;
			var row = (index - column) / 4;
			if (column % 3 == 0 && row % 3 == 0) {
				//corner: points near it move together
				var next_column = column == 0 ? 1 : 2;
				var next_row = row == 0 ? 1 : 2;
				moved.push(row * 4 + next_column, next_row * 4 + column, next_row * 4 + next_column);
			}
			warp = warp.map((point, i) => moved.includes(i) ? [point[0] + x, point[1] + y] : point);
		}
		else if (drag.image_point != null) {
			warp = drag_warp_surface(warp, drag.image_point[0], drag.image_point[1], x, y);
		}
		else {
			return;
		}
		this.set_shape({ quad: shape.quad, warp: warp });
	}

	//drawing

	render_overlay() {
		var session = this.update_session();
		if (session == null) {
			return;
		}
		if (session.shape !== session.original && session.preview_scale < Math.min(1, config.ZOOM)
			&& this.drag == null && session.preview_zoom != config.ZOOM) {
			//zoomed in: more details are needed
			session.preview_zoom = config.ZOOM;
			this.render_preview();
		}

		//this canvas is not limited to document area
		var ctx = this.Base_layers.ctx_overlay;
		var { quad, warp } = session.shape;
		var matrix = get_quad_matrix(quad);
		var is_warp = this.get_mode() == 'Warp';
		var pixel = 1 / config.ZOOM;

		//lines of image
		var lines = new Path2D();
		var positions = is_warp ? [0, 1 / 3, 2 / 3, 1] : [0, 1];
		var steps = warp != null ? 24 : 1;
		for (var position of positions) {
			for (var direction = 0; direction < 2; direction++) {
				for (var i = 0; i <= steps; i++) {
					var [u, v] = direction == 0 ? [i / steps, position] : [position, i / steps];
					var point = apply_matrix(matrix, get_warped_point(warp, u, v));
					if (i == 0) {
						lines.moveTo(point[0], point[1]);
					}
					else {
						lines.lineTo(point[0], point[1]);
					}
				}
			}
		}
		ctx.save();
		for (var [color, width] of [['#ffffff', 3], ['#000000', 1]]) {
			ctx.strokeStyle = color;
			ctx.lineWidth = width * pixel;
			ctx.stroke(lines);
		}

		//handles
		var size = HANDLE_SIZE * pixel;
		ctx.lineWidth = pixel;
		ctx.fillStyle = '#ffffff';
		for (var [x, y] of is_warp ? this.get_warp_points() : this.get_handles()) {
			ctx.beginPath();
			if (is_warp) {
				ctx.arc(x, y, size / 2, 0, Math.PI * 2);
			}
			else {
				ctx.rect(x - size / 2, y - size / 2, size, size);
			}
			ctx.fill();
			ctx.stroke();
		}
		ctx.restore();
	}

}

export default Transform_class;
