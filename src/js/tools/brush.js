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
 * Brush. Strokes stay editable: layer data is list of strokes, stroke is list of [x, y, size]. Array of finished stroke
 * is never changed, because drawn strokes are cached by it.
 *
 * Hard brush is drawn as vector path. Soft or dotted brush is drawn as row of dabs into image of document resolution
 * ("raster", see get_raster()), which is kept and gets only new dabs.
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

	stroke_start(e, point, input) {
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
		for (var point of points) {
			input.group.push([round(point.x - this.layer.x), round(point.y - this.layer.y), round(point.size)]);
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
		else if (layer.params.hardness >= 100 && layer.params.spacing <= MAX_CONTINUOUS_SPACING) {
			this.render_hard(ctx, layer);
		}
		else {
			this.render_soft(ctx, layer);
		}
	}

	//hard brush

	render_hard(ctx, layer) {
		ctx.save();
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
		ctx.drawImage(raster.canvas, raster.x + layer.x - raster.layer_x, raster.y + layer.y - raster.layer_y);

		//ends of strokes that are painted now, they change with next point
		ctx.save();
		ctx.translate(layer.x, layer.y);
		for (var state of raster.groups.values()) {
			if (state.is_finished) {
				continue;
			}
			var walker = state.walker.clone();
			for (var point of state.curve.get_tail()) {
				this.draw_dabs(ctx, walker.add(point), layer);
			}
		}
		ctx.restore();
	}

	draw_dabs(ctx, dabs, layer) {
		for (var dab of dabs) {
			draw_dab(ctx, dab, layer.params.hardness / 100, layer.color);
		}
	}

	/**
	 * returns image with all strokes of layer, except ends of strokes that are painted now
	 *
	 * @param {object} layer
	 * @returns {object|null} null if there are no strokes
	 */
	get_raster(layer) {
		var key = [layer.color, layer.params.hardness, layer.params.spacing, layer.params.size, layer.params.pressure].join('|');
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

		for (var group of layer.data) {
			var state = raster.groups.get(group);
			if (state == undefined) {
				state = {
					count: 0,
					is_finished: false,
					curve: new Curve(),
					walker: new Dab_walker(layer.params.spacing / 100, 0.5),
				};
				raster.groups.set(group, state);
			}
			if (state.is_finished) {
				continue;
			}
			var points = [];
			for (; state.count < group.length; state.count++) {
				var item = group[state.count];
				points.push(...state.curve.add({ x: item[0], y: item[1], size: this.get_dab_size(layer, item[2]) }));
			}
			if (!active.has(group)) {
				state.is_finished = true;
				points.push(...state.curve.get_tail());
			}
			for (var point of points) {
				var dabs = state.walker.add(point);
				for (var dab of dabs) {
					//Position in image, rounded: result must be exactly the same when image is created again after layer
					//position changed. Small shift: middle points are often exactly between 2 values.
					dab.x = Math.round((dab.x + raster.layer_x - raster.x) * 64 + 0.01) / 64;
					dab.y = Math.round((dab.y + raster.layer_y - raster.y) * 64 + 0.01) / 64;
					var radius = dab.size / 2 + 1;
					if (layer.status == 'draft' && (dab.x < radius || dab.y < radius
						|| dab.x > raster.canvas.width - radius || dab.y > raster.canvas.height - radius)) {
						raster.is_clipped = true;
					}
				}
				this.draw_dabs(ctx, dabs, layer);
			}
		}
	}

	/**
	 * without pressure size can be changed later in layer details
	 */
	get_dab_size(layer, size) {
		return layer.params.pressure === true ? size : layer.params.size;
	}

	delete_raster(layer) {
		var raster = this.rasters.get(layer);
		if (raster != undefined) {
			raster.canvas.width = 1;
			raster.canvas.height = 1;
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
				: group.map((item) => [item[0] - min_x, item[1] - min_y, item[2]]);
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
