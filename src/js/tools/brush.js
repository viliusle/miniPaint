import app from './../app.js';
import config from './../config.js';
import Base_brush_class from './../core/base-brush.js';
import { Curve, Dab_walker, add_capsule, draw_dab } from './../libs/brush-engine.js';

//up to this spacing hard brush is drawn as one continuous shape, % of size
const MAX_CONTINUOUS_SPACING = 25;
//images of soft strokes kept in memory, pixels
const MAX_RASTER_PIXELS = 100 * 1000 * 1000;
const MAX_RASTER_SIZE = 16384;

/**
 * Brush. Strokes stay editable: layer data is list of strokes, stroke is list of [x, y, size], or [x, y, size, alpha] if
 * pressure changes flow. Array of finished stroke is never changed, because drawn strokes are cached by it.
 *
 * Opacity (with alpha of color) is max opacity of each stroke: stroke does not cover itself. Flow is strength of dabs,
 * they add up when brush goes over same place in one stroke. Flow does not depend on spacing: it is opacity of the
 * stroke along its middle after one pass.
 *
 * Hard brush with full flow is drawn as vector path. Other brushes are drawn as row of dabs into image of document
 * resolution ("raster", see get_raster()), which is kept and gets only new dabs. With opacity, each stroke is first
 * drawn into own image ("buffer").
 */
class Brush_class extends Base_brush_class {

	constructor(ctx) {
		super();
		this.name = 'brush';
		this.layer = {};
		this.params_hash = false;
		this.multi_touch = true;
		this.max_speed = 20;
		this.power = 2; //how speed affects size
		this.paths = new WeakMap(); //stroke => path of hard brush
		this.rasters = new Map(); //layer => image of soft brush, last used is the last
	}

	/**
	 * without pen: size depends on mouse speed
	 */
	get_brush_size(input) {
		var size = input.params.size;
		if (input.params.pressure === true && input.pressure.value == null) {
			var new_size = size + size / this.max_speed * (config.mouse.speed_average || 0) * this.power;
			return Math.round(Math.max(new_size, size / 4));
		}
		return super.get_brush_size(input);
	}

	/**
	 * alpha of color is part of opacity
	 */
	get_layer_params(params) {
		params = super.get_layer_params(params);
		params.opacity = Math.round((params.opacity ?? 100) * config.ALPHA / 255);
		return params;
	}

	stroke_start(e, point, input) {
		if (app.Layers.is_mask_edit(config.layer) && app.Layers.warn_if_locked()) {
			//draft is painted on mask of locked layer
			return false;
		}
		if (this.inputs.size > 0 && app.Layers.get_layer(this.layer.id) === this.layer) {
			//other finger, same history step
			input.group = [];
			this.layer.data.push(input.group);
			this.add_points([point], input);
			return;
		}

		var params_hash = this.get_params_hash();
		var params = this.get_layer_params(input.params);
		var in_selection = this.needs_new_draft();
		app.GUI.GUI_colors.add_recent();
		if (!this.can_continue_layer(params, params_hash) || in_selection) {
			//register new object - current layer is not ours or params changed, or painting in selection
			var previous_layer = config.layer;
			app.State.do_action(
				new app.Actions.Bundle_action('new_brush_layer', 'New Brush Layer', [
					new app.Actions.Insert_layer_action({
						type: this.name,
						data: [[]],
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
			app.State.do_action(
				new app.Actions.Bundle_action('update_brush_layer', 'Update Brush Layer', [
					new app.Actions.Update_layer_action(config.layer.id, {
						data: [...this.check_legacy_format(config.layer.data), []]
					})
				])
			);
		}
		this.layer = config.layer;
		this.layer.status = 'draft';
		input.group = this.layer.data[this.layer.data.length - 1];
		this.add_points([point], input);
	}

	stroke_move(e, points, input) {
		this.add_points(points, input);
	}

	async stroke_end() {
		if (this.inputs.size > 0) {
			//other fingers are still painting
			return;
		}
		var layer = this.layer;
		layer.status = null;
		if (app.Layers.get_layer(layer.id) !== layer) {
			return;
		}
		await this.check_dimensions(layer);
		var result = this.apply_draft(layer, ['new_brush_layer', 'update_brush_layer']);
		if (result != null) {
			//strokes became pixels of other layer
			await result;
			this.delete_raster(layer);
		}
		this.Base_layers.render();
	}

	add_points(points, input) {
		//short numbers for saved files
		var round = (value) => Math.round(value * 64) / 64;
		var has_alpha = this.layer.params.pressure_flow === true;
		for (var point of points) {
			var item = [round(point.x - this.layer.x), round(point.y - this.layer.y), round(point.size)];
			if (has_alpha) {
				item.push(Math.round((point.alpha ?? 1) * 100) / 100);
			}
			input.group.push(item);
		}
		this.Base_layers.render();
	}

	render(ctx, layer) {
		if (layer.data.length == 0)
			return;

		if (layer.params.hardness === undefined) {
			//layer was created before brush had hardness
			this.render_legacy(ctx, layer);
		}
		else if (this.is_hard(layer)) {
			this.render_hard(ctx, layer);
		}
		else {
			this.render_soft(ctx, layer);
		}
	}

	/**
	 * true if strokes can be drawn as vector paths
	 */
	is_hard(layer) {
		var params = layer.params;
		return params.hardness >= 100 && params.spacing <= MAX_CONTINUOUS_SPACING && (params.flow ?? 100) >= 100
			&& params.pressure_flow !== true;
	}

	/**
	 * max opacity of each stroke, 0-1
	 */
	get_opacity(layer) {
		return Math.max(0, Math.min(100, layer.params.opacity ?? 100)) / 100;
	}

	/**
	 * opacity of one dab: flow, changed by pressure. Dabs are closer with less spacing, so each one is weaker.
	 */
	get_dab_alpha(layer, dab) {
		var flow = Math.max(0, Math.min(100, layer.params.flow ?? 100)) / 100 * (dab.alpha ?? 1);
		if (flow >= 1) {
			return 1;
		}
		var spacing = Math.min(1, Math.max(0.01, layer.params.spacing / 100));
		return 1 - Math.pow(1 - flow, spacing);
	}

	//hard brush

	render_hard(ctx, layer) {
		ctx.save();
		//each stroke is one shape, so it does not cover itself
		ctx.globalAlpha *= this.get_opacity(layer);
		ctx.translate(layer.x, layer.y);
		ctx.fillStyle = layer.color;
		ctx.strokeStyle = layer.color;
		ctx.lineWidth = layer.params.size;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		for (var group of layer.data) {
			if (group.length == 0) {
				continue;
			}
			if (layer.params.pressure === true) {
				ctx.fill(this.get_variable_path(group));
			}
			else if (group.length == 1) {
				//point
				ctx.beginPath();
				ctx.arc(group[0][0], group[0][1], layer.params.size / 2, 0, 2 * Math.PI, false);
				ctx.fill();
			}
			else {
				ctx.stroke(this.get_line_path(group));
			}
		}
		ctx.restore();
	}

	/**
	 * returns center line of stroke
	 */
	get_line_path(group) {
		var cache = this.paths.get(group);
		if (cache == undefined || cache.is_variable) {
			cache = { is_variable: false, path: new Path2D(), count: 1 };
			cache.path.moveTo(group[0][0], group[0][1]);
			this.paths.set(group, cache);
		}
		//curves through middles of segments
		for (; cache.count < group.length; cache.count++) {
			var [x, y] = group[cache.count];
			var [last_x, last_y] = group[cache.count - 1];
			cache.path.quadraticCurveTo(last_x, last_y, (last_x + x) / 2, (last_y + y) / 2);
		}
		var path = new Path2D(cache.path);
		var last = group[group.length - 1];
		path.lineTo(last[0], last[1]);
		return path;
	}

	/**
	 * returns outline of stroke with different widths
	 */
	get_variable_path(group) {
		var cache = this.paths.get(group);
		if (cache == undefined || !cache.is_variable) {
			cache = { is_variable: true, path: new Path2D(), count: 0, curve: new Curve(), last: null };
			this.paths.set(group, cache);
		}
		for (; cache.count < group.length; cache.count++) {
			for (var point of cache.curve.add(this.to_point(group[cache.count]))) {
				if (cache.last == null) {
					add_capsule(cache.path, point, point);
					cache.last = point;
				}
				else if (Math.hypot(point.x - cache.last.x, point.y - cache.last.y) >= Math.min(2, point.size * 0.1)) {
					add_capsule(cache.path, cache.last, point);
					cache.last = point;
				}
			}
		}
		var path = new Path2D(cache.path);
		add_capsule(path, cache.last, this.to_point(group[group.length - 1]));
		return path;
	}

	to_point(item) {
		return { x: item[0], y: item[1], size: item[2] };
	}

	//soft or dotted brush

	render_soft(ctx, layer) {
		var raster = this.get_raster(layer);
		if (raster == null) {
			return;
		}
		var left = raster.x + layer.x - raster.layer_x;
		var top = raster.y + layer.y - raster.layer_y;
		ctx.drawImage(raster.canvas, left, top);

		//strokes that are painted now, ends of them change with next point
		for (var state of raster.groups.values()) {
			if (state.is_finished) {
				continue;
			}
			var walker = state.walker.clone();
			var tail = [];
			for (var point of state.curve.get_tail()) {
				tail.push(...walker.add(point));
			}
			if (state.buffer == null) {
				ctx.save();
				ctx.translate(layer.x, layer.y);
				this.draw_dabs(ctx, tail, layer);
				ctx.restore();
			}
			else {
				this.render_buffer(ctx, state.buffer, tail, raster, layer, left, top);
			}
		}
	}

	/**
	 * draws stroke that has own image, with its end, with opacity
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {object} buffer
	 * @param {object[]} tail dabs of the end, layer coordinates
	 * @param {object} raster
	 * @param {object} layer
	 * @param {number} left position of raster in document
	 * @param {number} top
	 */
	render_buffer(ctx, buffer, tail, raster, layer, left, top) {
		ctx.save();
		ctx.globalAlpha *= this.get_opacity(layer);
		var dabs = tail.map((dab) => this.to_raster_dab(dab, raster));
		var rect = this.get_dabs_rect(dabs, buffer);
		if (rect == null) {
			ctx.drawImage(buffer.canvas, left + buffer.x, top + buffer.y);
			ctx.restore();
			return;
		}
		//end is drawn on copy of that part of the stroke: it must not be over the stroke, opacity would add up
		var copy = this.get_tail_canvas(rect.width, rect.height);
		var copy_ctx = copy.getContext('2d');
		copy_ctx.clearRect(0, 0, rect.width, rect.height);
		copy_ctx.drawImage(buffer.canvas, rect.x - buffer.x, rect.y - buffer.y, rect.width, rect.height,
			0, 0, rect.width, rect.height);
		copy_ctx.save();
		copy_ctx.translate(-rect.x, -rect.y);
		this.draw_dabs(copy_ctx, dabs, layer);
		copy_ctx.restore();

		ctx.beginPath();
		ctx.rect(left + buffer.x, top + buffer.y, buffer.canvas.width, buffer.canvas.height);
		ctx.rect(left + rect.x, top + rect.y, rect.width, rect.height);
		ctx.save();
		ctx.clip('evenodd');
		ctx.drawImage(buffer.canvas, left + buffer.x, top + buffer.y);
		ctx.restore();
		ctx.drawImage(copy, 0, 0, rect.width, rect.height, left + rect.x, top + rect.y, rect.width, rect.height);
		ctx.restore();
	}

	/**
	 * small canvas for ends of strokes, reused
	 */
	get_tail_canvas(width, height) {
		if (this.tail_canvas == undefined) {
			this.tail_canvas = document.createElement('canvas');
		}
		var canvas = this.tail_canvas;
		if (canvas.width < width || canvas.height < height) {
			canvas.width = Math.max(canvas.width, width);
			canvas.height = Math.max(canvas.height, height);
		}
		return canvas;
	}

	/**
	 * returns integer area of dabs inside of buffer, or null
	 */
	get_dabs_rect(dabs, buffer) {
		var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
		for (var dab of dabs) {
			var radius = dab.size / 2 + 2;
			left = Math.min(left, dab.x - radius);
			top = Math.min(top, dab.y - radius);
			right = Math.max(right, dab.x + radius);
			bottom = Math.max(bottom, dab.y + radius);
		}
		left = Math.max(buffer.x, Math.floor(left));
		top = Math.max(buffer.y, Math.floor(top));
		right = Math.min(buffer.x + buffer.canvas.width, Math.ceil(right));
		bottom = Math.min(buffer.y + buffer.canvas.height, Math.ceil(bottom));
		if (right <= left || bottom <= top) {
			return null;
		}
		return { x: left, y: top, width: right - left, height: bottom - top };
	}

	draw_dabs(ctx, dabs, layer) {
		var alpha = ctx.globalAlpha;
		for (var dab of dabs) {
			ctx.globalAlpha = alpha * this.get_dab_alpha(layer, dab);
			draw_dab(ctx, dab, layer.params.hardness / 100, layer.color);
		}
		ctx.globalAlpha = alpha;
	}

	/**
	 * returns dab with position in raster image
	 */
	to_raster_dab(dab, raster) {
		//Rounded: result must be exactly the same when image is created again after layer position changed. Small
		//shift: middle points are often exactly between 2 values.
		return Object.assign({}, dab, {
			x: Math.round((dab.x + raster.layer_x - raster.x) * 64 + 0.01) / 64,
			y: Math.round((dab.y + raster.layer_y - raster.y) * 64 + 0.01) / 64,
		});
	}

	/**
	 * returns image with all strokes of layer, except ends of strokes that are painted now
	 *
	 * @param {object} layer
	 * @returns {object|null} null if there are no strokes
	 */
	get_raster(layer) {
		var key = layer.color + '|' + JSON.stringify(layer.params);
		var raster = this.rasters.get(layer);
		if (raster == undefined || !this.is_raster_valid(raster, layer, key)) {
			raster = this.create_raster(layer, key);
			if (raster == null) {
				return null;
			}
		}
		this.update_raster(raster, layer);

		//last used
		this.rasters.delete(layer);
		this.rasters.set(layer, raster);
		return raster;
	}

	is_raster_valid(raster, layer, key) {
		if (raster.key != key || (raster.is_clipped && layer.status != 'draft')) {
			return false;
		}
		//moved by part of pixel: would be blurred
		if (!Number.isInteger(layer.x - raster.layer_x) || !Number.isInteger(layer.y - raster.layer_y)) {
			return false;
		}
		//removed strokes
		var groups = new Set(layer.data);
		for (var group of raster.groups.keys()) {
			if (!groups.has(group)) {
				return false;
			}
		}
		return true;
	}

	create_raster(layer, key) {
		this.delete_raster(layer);

		//area of strokes, document coordinates
		var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
		for (var group of layer.data) {
			for (var [x, y, size] of group) {
				var radius = this.get_dab_size(layer, size) / 2 + 2;
				left = Math.min(left, layer.x + x - radius);
				top = Math.min(top, layer.y + y - radius);
				right = Math.max(right, layer.x + x + radius);
				bottom = Math.max(bottom, layer.y + y + radius);
			}
		}
		if (left == Infinity) {
			return null;
		}
		if (layer.status == 'draft') {
			//space for next points
			left = Math.min(left, 0);
			top = Math.min(top, 0);
			right = Math.max(right, config.WIDTH);
			bottom = Math.max(bottom, config.HEIGHT);
		}
		left = Math.floor(left);
		top = Math.floor(top);
		var width = Math.ceil(right) - left;
		var height = Math.ceil(bottom) - top;
		if (width > MAX_RASTER_SIZE || height > MAX_RASTER_SIZE) {
			//too big for canvas, the rest is not drawn
			left = Math.max(left, Math.min(0, Math.ceil(right) - MAX_RASTER_SIZE));
			top = Math.max(top, Math.min(0, Math.ceil(bottom) - MAX_RASTER_SIZE));
			width = Math.min(width, MAX_RASTER_SIZE);
			height = Math.min(height, MAX_RASTER_SIZE);
		}

		//limit memory, not used images are created again when needed
		var total = width * height;
		for (var item of this.rasters.values()) {
			total += item.canvas.width * item.canvas.height;
		}
		for (var old_layer of [...this.rasters.keys()]) {
			if (total <= MAX_RASTER_PIXELS) {
				break;
			}
			var old = this.rasters.get(old_layer);
			total -= old.canvas.width * old.canvas.height;
			this.delete_raster(old_layer);
		}

		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var raster = {
			key: key,
			canvas: canvas,
			//position of image when layer is at layer_x, layer_y
			x: left,
			y: top,
			layer_x: layer.x,
			layer_y: layer.y,
			is_clipped: false, //some dabs of draft are outside of image
			groups: new Map(), //stroke => drawn part
		};
		this.rasters.set(layer, raster);
		return raster;
	}

	/**
	 * draws new dabs
	 */
	update_raster(raster, layer) {
		var active = new Set();
		if (this.layer === layer) {
			for (var input of this.inputs.values()) {
				active.add(input.group);
			}
		}
		var ctx = raster.canvas.getContext('2d');
		var opacity = this.get_opacity(layer);

		for (var group of layer.data) {
			var state = raster.groups.get(group);
			if (state == undefined) {
				state = {
					count: 0,
					is_finished: false,
					curve: new Curve(),
					walker: new Dab_walker(layer.params.spacing / 100, 0.5),
					buffer: null, //own image of stroke, if it has opacity
				};
				raster.groups.set(group, state);
			}
			if (state.is_finished) {
				continue;
			}
			var points = [];
			for (; state.count < group.length; state.count++) {
				var item = group[state.count];
				var point = { x: item[0], y: item[1], size: this.get_dab_size(layer, item[2]) };
				if (item.length > 3) {
					point.alpha = item[3];
				}
				points.push(...state.curve.add(point));
			}
			if (!active.has(group)) {
				state.is_finished = true;
				points.push(...state.curve.get_tail());
			}
			if (opacity < 1 && state.buffer == null) {
				state.buffer = this.create_buffer(raster, layer, group, !state.is_finished);
			}
			var target = ctx;
			if (state.buffer != null) {
				target = state.buffer.canvas.getContext('2d');
				target.setTransform(1, 0, 0, 1, -state.buffer.x, -state.buffer.y);
			}
			for (var point of points) {
				var dabs = state.walker.add(point).map((dab) => this.to_raster_dab(dab, raster));
				for (var dab of dabs) {
					var radius = dab.size / 2 + 1;
					if (layer.status == 'draft' && (dab.x < radius || dab.y < radius
						|| dab.x > raster.canvas.width - radius || dab.y > raster.canvas.height - radius)) {
						raster.is_clipped = true;
					}
				}
				this.draw_dabs(target, dabs, layer);
			}
			if (state.is_finished && state.buffer != null) {
				//stroke is added with its opacity
				ctx.save();
				ctx.globalAlpha = opacity;
				ctx.drawImage(state.buffer.canvas, state.buffer.x, state.buffer.y);
				ctx.restore();
				this.delete_buffer(state);
			}
		}
	}

	/**
	 * creates own image of stroke, position in raster. Stroke that is painted now can go anywhere in raster.
	 */
	create_buffer(raster, layer, group, is_active) {
		var left = 0, top = 0, right = raster.canvas.width, bottom = raster.canvas.height;
		if (!is_active) {
			left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
			for (var [x, y, size] of group) {
				var radius = this.get_dab_size(layer, size) / 2 + 2;
				x += raster.layer_x - raster.x;
				y += raster.layer_y - raster.y;
				left = Math.min(left, x - radius);
				top = Math.min(top, y - radius);
				right = Math.max(right, x + radius);
				bottom = Math.max(bottom, y + radius);
			}
			left = Math.max(0, Math.floor(left));
			top = Math.max(0, Math.floor(top));
			right = Math.min(raster.canvas.width, Math.ceil(right));
			bottom = Math.min(raster.canvas.height, Math.ceil(bottom));
		}
		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, right - left);
		canvas.height = Math.max(1, bottom - top);
		return { canvas: canvas, x: left, y: top };
	}

	delete_buffer(state) {
		if (state.buffer != null) {
			state.buffer.canvas.width = 1;
			state.buffer.canvas.height = 1;
			state.buffer = null;
		}
	}

	/**
	 * without pressure size can be changed later in top bar
	 */
	get_dab_size(layer, size) {
		return layer.params.pressure === true ? size : layer.params.size;
	}

	delete_raster(layer) {
		var raster = this.rasters.get(layer);
		if (raster != undefined) {
			raster.canvas.width = 1;
			raster.canvas.height = 1;
			for (var state of raster.groups.values()) {
				this.delete_buffer(state);
			}
			this.rasters.delete(layer);
		}
	}

	//layers of old versions

	render_legacy(ctx, layer) {
		var params = layer.params;
		var size = params.size;

		//set styles
		ctx.save();
		ctx.fillStyle = layer.color;
		ctx.strokeStyle = layer.color;
		ctx.lineWidth = params.size;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';

		ctx.translate(layer.x, layer.y);

		var data = layer.data;

		//check for legacy format
		data = this.check_legacy_format(data);

		var n = data.length;
		for (var k = 0; k < n; k++) {
			var group_data = data[k]; //data from mouse down till mouse release
			var group_n = group_data.length;

			if (params.pressure == false) {
				//stabilized lines method does not support multiple line sizes
				this.render_stabilized(ctx, group_data);
			}
			else {
				if (group_data[0]) {
					ctx.beginPath();
					ctx.moveTo(group_data[0][0], group_data[0][1]);
					for (var i = 1; i < group_n; i++) {
						if (group_data[i] === null) {
							//break
							ctx.beginPath();
						}
						else {
							//line

							ctx.lineWidth = group_data[i][2];

							if (group_data[i - 1] == null && group_data[i + 1] == null) {
								//exception - point
								ctx.arc(group_data[i][0], group_data[i][1], size / 2, 0, 2 * Math.PI, false);
								ctx.fill();
							}
							else if (group_data[i - 1] != null) {
								//lines
								ctx.lineWidth = group_data[i][2];
								ctx.beginPath();
								ctx.moveTo(group_data[i - 1][0], group_data[i - 1][1]);
								ctx.lineTo(group_data[i][0], group_data[i][1]);
								ctx.stroke();
							}
						}
					}
					if (group_data[1] == null) {
						//point
						ctx.beginPath();
						ctx.arc(group_data[0][0], group_data[0][1], size / 2, 0, 2 * Math.PI, false);
						ctx.fill();
					}
				}
			}
		}

		ctx.translate(-layer.x, -layer.y);
		ctx.restore();
	}

	/**
	 * draw stabilized lines
	 * author: Manoj Verma
	 * source: https://stackoverflow.com/questions/7891740/drawing-smooth-lines-with-canvas/44810470#44810470
	 *
	 * @param ctx
	 * @param queue
	 */
	render_stabilized(ctx, queue) {
		var data = JSON.parse(JSON.stringify(queue));
		var n = data.length;

		if (data.length == 1) {
			//point
			var point = data[0];
			ctx.beginPath();
			ctx.arc(point[0], point[1], point[2] / 2, 0, 2 * Math.PI, false);
			ctx.fill();
			return;
		}
		else if (data.length <= 5) {
			//not enough points yet

			for (var i = 1; i < n; i++) {
				ctx.beginPath();
				ctx.moveTo(data[i - 1][0], data[i - 1][1]);
				ctx.lineTo(data[i][0], data[i][1]);
				ctx.stroke();
			}
			return;
		}

		//fix for loose ending, so lets duplicate last point
		data.push([data[n - 1][0], data[n - 1][1]]);

		ctx.beginPath();
		ctx.moveTo(data[0][0], data[0][1]);

		//prepare
		var temp_data1 = [data[0]];
		var c, d;
		for (var i = 1; i < data.length - 1;  i = i+1) {
			c = (data[i][0] + data[i + 1][0]) / 2;
			d = (data[i][1] + data[i + 1][1]) / 2;
			temp_data1.push([c, d]);
		}

		var temp_data2 = [temp_data1[0]];
		for (var i = 1; i < temp_data1.length - 1;  i = i+1) {
			c = (temp_data1[i][0] + temp_data1[i + 1][0]) / 2;
			d = (temp_data1[i][1] + temp_data1[i + 1][1]) / 2;
			temp_data2.push([c, d]);
		}

		var temp_data = [temp_data2[0]];
		for (var i = 1; i < temp_data2.length - 1;  i = i+1) {
			c = (temp_data2[i][0] + temp_data2[i + 1][0]) / 2;
			d = (temp_data2[i][1] + temp_data2[i + 1][1]) / 2;
			temp_data.push([c, d]);
		}

		//draw
		for (var i = 1; i < temp_data.length - 2;  i = i+1) {
			c = (temp_data[i][0] + temp_data[i + 1][0]) / 2;
			d = (temp_data[i][1] + temp_data[i + 1][1]) / 2;
			ctx.quadraticCurveTo(temp_data[i][0], temp_data[i][1], c, d);
		}

		// For the last 2 points
		ctx.quadraticCurveTo(
			temp_data[i][0],
			temp_data[i][1],
			temp_data[i+1][0],
			temp_data[i+1][1]
		);
		ctx.stroke();
	}

	check_legacy_format(data) {
		//check for legacy format
		if(data.length > 0 && typeof data[0][0] == "number"){
			//convert
			var legacy = JSON.parse(JSON.stringify(data));
			data = [];
			data.push([]);
			var group_index = 0;
			for(var i in legacy){
				if(legacy[i] === null){
					data.push([]);
					group_index++;
				}
				else {
					data[group_index].push([legacy[i][0], legacy[i][1], legacy[i][2]]);
				}
			}
		}

		return data;
	}

	/**
	 * recalculate layer x, y, width and height values.
	 */
	check_dimensions(layer) {
		var groups = this.check_legacy_format(layer.data).filter((group) => group.length > 0);
		if (groups.length == 0)
			return;

		//find bounds
		var min_x = Infinity, min_y = Infinity, max_x = -Infinity, max_y = -Infinity;
		for (var group of groups) {
			for (var [x, y] of group) {
				min_x = Math.min(min_x, x);
				min_y = Math.min(min_y, y);
				max_x = Math.max(max_x, x);
				max_y = Math.max(max_y, y);
			}
		}
		//whole pixels, so position of layer stays integer
		min_x = Math.floor(min_x);
		min_y = Math.floor(min_y);

		//move current data
		var raster = this.rasters.get(layer);
		if (raster != undefined) {
			this.update_raster(raster, layer);
		}
		var new_groups = new Map();
		var data = groups.map((group) => {
			var new_group = min_x == 0 && min_y == 0 ? group
				: group.map((item) => [item[0] - min_x, item[1] - min_y, ...item.slice(2)]);
			if (raster != undefined && raster.groups.has(group)) {
				new_groups.set(new_group, raster.groups.get(group));
			}
			return new_group;
		});
		if (raster != undefined) {
			//image stays the same
			raster.groups = new_groups;
			raster.layer_x += min_x;
			raster.layer_y += min_y;
		}

		//change layers bounds
		return app.State.do_action(
			new app.Actions.Update_layer_action(layer.id, {
				x: layer.x + min_x,
				y: layer.y + min_y,
				width: Math.ceil(max_x) - min_x,
				height: Math.ceil(max_y) - min_y,
				data
			}),
			{
				merge_with_history: ['new_brush_layer', 'update_brush_layer']
			}
		);
	}

}

export default Brush_class;
