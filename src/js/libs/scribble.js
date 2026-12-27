/**
 * Scribble drawing: image is drawn with many thin pen lines. Dark places get more lines, not thicker ones.
 *
 * Pen moves with inertia, it is pulled by places that still need ink and by direction of edges, overshoots edges and
 * returns with loops. Everything is computed on a small copy of image (WORK_SIZE), lines are curves, so they can be drawn
 * in any size, or one by one.
 */

//longest side of whole image, all sizes below are in these pixels
const WORK_SIZE = 800;
//size of cells of ink maps
const FINE = 2;
const COARSE = 6;
//distance between points of line
const STEP = 2;
const MAX_LINES = 20000;
//from long loose lines to short dense ones. steer: how fast
//pen turns to places that need ink, until: part of ink that is left for next pass
const PASSES = [
	{ length: 1.7, radius: 1.5, fine: 0.8, steer: 0.14, until: 0.75 },
	{ length: 1, radius: 1, fine: 1.5, steer: 0.24, until: 0.4 },
	{ length: 0.5, radius: 0.6, fine: 2.5, steer: 0.4, until: 0.15 },
];

/**
 * returns function that returns random numbers 0-1, always the same for the same seed
 */
function create_random(seed) {
	var state = Math.imul(seed + 1, 0x9E3779B1) >>> 0;
	return function () {
		state = (state + 0x6D2B79F5) | 0;
		var t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * returns blurred copy of map, 2 passes of box blur
 */
function blur(map, width, height, radius) {
	var source = map;
	for (var pass = 0; pass < 2; pass++) {
		source = blur_lines(blur_lines(source, width, height, radius), height, width, radius);
	}
	return source;
}

/**
 * blurs rows, result is transposed
 */
function blur_lines(source, width, height, radius) {
	var result = new Float32Array(source.length);
	var size = radius * 2 + 1;
	for (var y = 0; y < height; y++) {
		var row = y * width;
		var sum = 0;
		for (var i = -radius; i <= radius; i++) {
			sum += source[row + Math.min(width - 1, Math.max(0, i))];
		}
		for (var x = 0; x < width; x++) {
			result[x * height + y] = sum / size;
			sum += source[row + Math.min(width - 1, x + radius + 1)] - source[row + Math.max(0, x - radius)];
		}
	}
	return result;
}

/**
 * returns how dark each pixel must be (0-1), with full contrast and stronger edges
 */
function get_tone(image, detail, light_ink) {
	var { data, width, height } = image;
	var tone = new Float32Array(width * height);
	var histogram = new Uint32Array(256);
	var count = 0;
	for (var i = 0, j = 0; i < tone.length; i++, j += 4) {
		var value = (data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114) / 255;
		value = light_ink ? value : 1 - value;
		if (data[j + 3] > 127) {
			histogram[Math.round(value * 255)]++;
			count++;
		}
		//transparent pixels are paper
		tone[i] = value * data[j + 3] / 255;
	}

	var percentile = function (part) {
		var left = count * part;
		for (var i = 0; i < 255; i++) {
			left -= histogram[i];
			if (left > 0)
				continue;
			break;
		}
		return i / 255;
	};
	//image without contrast stays flat
	var low = Math.min(percentile(0.03), 0.5);
	var high = Math.max(percentile(0.985), low + 0.25);

	var smooth = blur(tone, width, height, 12);
	for (var i = 0; i < tone.length; i++) {
		var value = tone[i] + (tone[i] - smooth[i]) * detail;
		value = Math.min(1, Math.max(0, (value - low) / (high - low)));
		//light places stay almost empty
		tone[i] = Math.pow(Math.max(0, value - 0.06) / 0.94, 1.25);
	}
	return tone;
}

/**
 * returns angle of lines for each fine cell: along edges, in flat places it slowly changes
 */
function get_directions(tone, width, height, random) {
	var columns = Math.ceil(width / FINE);
	var rows = Math.ceil(height / FINE);
	var xx = new Float32Array(columns * rows);
	var xy = new Float32Array(columns * rows);
	var get = (x, y) => tone[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
	for (var row = 0; row < rows; row++) {
		for (var column = 0; column < columns; column++) {
			var x = column * FINE;
			var y = row * FINE;
			var dx = get(x + 2, y) - get(x - 2, y);
			var dy = get(x, y + 2) - get(x, y - 2);
			//doubled angle: opposite directions are the same line
			xx[row * columns + column] = dx * dx - dy * dy;
			xy[row * columns + column] = 2 * dx * dy;
		}
	}
	xx = blur(xx, columns, rows, 3);
	xy = blur(xy, columns, rows, 3);

	var waves = [];
	for (var i = 0; i < 4; i++) {
		waves.push([(random() - 0.5) * 0.05, (random() - 0.5) * 0.05, random() * Math.PI * 2]);
	}
	var angles = new Float32Array(columns * rows);
	for (var i = 0; i < angles.length; i++) {
		var flat = 0;
		for (var wave of waves) {
			flat += Math.sin((i % columns) * wave[0] + Math.floor(i / columns) * wave[1] + wave[2]);
		}
		//perpendicular to gradient
		angles[i] = Math.atan2(-xy[i] + Math.sin(flat * 2) * 0.004, -xx[i] + Math.cos(flat * 2) * 0.004) / 2;
	}
	return angles;
}

/**
 * Ink that is still needed, in cells of 2 sizes. Amount 1: lines without overlaps would cover all paper.
 */
class Ink_map {

	constructor(tone, width, height, density) {
		this.width = width;
		this.height = height;
		this.tone = tone;
		this.fine_columns = Math.ceil(width / FINE);
		this.coarse_columns = Math.ceil(width / COARSE);
		this.fine = new Float32Array(this.fine_columns * Math.ceil(height / FINE));
		this.coarse = new Float32Array(this.coarse_columns * Math.ceil(height / COARSE));
		this.total = 0;
		for (var y = 0; y < height; y++) {
			for (var x = 0; x < width; x++) {
				//lines overlap randomly, so black needs much more ink than gray
				var amount = -Math.log(1 - Math.min(0.95, tone[y * width + x])) * density;
				this.add(x, y, amount);
				this.total += amount;
			}
		}
	}

	/**
	 * @param {number} amount area in pixels, negative when it is drawn
	 */
	add(x, y, amount) {
		if (!this.is_inside(x, y))
			return;
		this.fine[Math.floor(y / FINE) * this.fine_columns + Math.floor(x / FINE)] += amount / (FINE * FINE);
		this.coarse[Math.floor(y / COARSE) * this.coarse_columns + Math.floor(x / COARSE)] += amount / (COARSE * COARSE);
	}

	is_inside(x, y) {
		return x >= 0 && y >= 0 && x < this.width && y < this.height;
	}

	/**
	 * returns how light the place is in image, 0-1
	 */
	get_light(x, y) {
		return this.is_inside(x, y) ? 1 - this.tone[Math.floor(y) * this.width + Math.floor(x)] : 1;
	}

	get_fine(x, y) {
		return this.fine[Math.floor(y / FINE) * this.fine_columns + Math.floor(x / FINE)];
	}

	/**
	 * returns how much ink is needed around the point
	 *
	 * @param {number} fine importance of small details
	 */
	get(x, y, fine) {
		if (!this.is_inside(x, y))
			return -0.5;
		return this.coarse[Math.floor(y / COARSE) * this.coarse_columns + Math.floor(x / COARSE)]
			+ Math.min(2, Math.max(-1.5, this.get_fine(x, y))) * fine;
	}

}

/**
 * Pen that draws one line after another
 */
class Pen {

	constructor(ink, angles, options, random) {
		this.ink = ink;
		this.angles = angles;
		this.options = options;
		this.random = random;
	}

	/**
	 * returns place that needs ink, or null if it was not found
	 */
	find_start(pass) {
		var best = null;
		var best_need = 0.1 * (1 + pass.fine);
		for (var i = 0; i < 10; i++) {
			var x = this.random() * this.ink.width;
			var y = this.random() * this.ink.height;
			var need = this.ink.get(x, y, pass.fine);
			if (need > best_need) {
				best = { x: x, y: y };
				best_need = need;
			}
		}
		return best;
	}

	get_line_angle(x, y) {
		return this.angles[Math.floor(y / FINE) * this.ink.fine_columns + Math.floor(x / FINE)];
	}

	/**
	 * returns how much to turn to get to place that needs more ink
	 */
	look_around(x, y, angle, pass) {
		var best = 0;
		var best_need = -Infinity;
		for (var turn = -1.2; turn <= 1.21; turn += 0.4) {
			var need = 0;
			for (var distance = 5; distance <= 17; distance += 6) {
				need += this.ink.get(x + Math.cos(angle + turn) * distance * pass.radius,
					y + Math.sin(angle + turn) * distance * pass.radius, pass.fine);
			}
			need += this.random() * 0.3;
			if (need > best_need) {
				best_need = need;
				best = turn;
			}
		}
		return best;
	}

	/**
	 * draws line and removes its ink from map
	 *
	 * @returns {{points: number[], width: number, useful: number}} points: x, y, x, y..., useful: area of
	 *     needed ink
	 */
	draw(start, pass) {
		var { ink, random } = this;
		var { chaos, length, line_width } = this.options;
		var { x, y } = start;
		var width = line_width * (0.75 + random() * 0.5);
		var angle = this.get_line_angle(x, y) + (random() < 0.5 ? Math.PI : 0) + (random() - 0.5) * chaos;
		var steps = length * pass.length * (0.4 + random() * 1.2) / STEP;
		var points = [x, y];
		var wobble = 0;
		var loop_left = 0; //angle that is left to turn
		var loop_speed = 0;
		var useful = 0;
		var free = 8 + random() * 16; //distance without steering
		var outside = 0;
		var overshoot = this.get_overshoot(pass);
		var returns = 0;

		for (var i = 0; i < steps; i++) {
			wobble = wobble * 0.93 + (random() - 0.5) * (0.01 + chaos * 0.045);
			if (loop_left > 0) {
				angle += loop_speed;
				loop_left -= Math.abs(loop_speed);
				free = 6 + random() * 24 * (1 + ink.get_light(x, y));
			}
			else if (free > 0) {
				//hand moves fast, so line is almost straight after loop
				free -= STEP;
			}
			else {
				if (ink.is_inside(x, y)) {
					//turns to direction of edge, line has no start and end
					var difference = this.get_line_angle(x, y) - angle;
					difference -= Math.round(difference / Math.PI) * Math.PI;
					angle += difference * (0.12 - chaos * 0.08);
				}
				if (outside == 0) {
					angle += this.look_around(x, y, angle, pass) * pass.steer;
				}
				if (random() < 0.003 + chaos * 0.012) {
					outside = overshoot; //sudden turn
				}
			}
			angle += wobble;
			x += Math.cos(angle) * STEP;
			y += Math.sin(angle) * STEP;
			points.push(x, y);
			if (ink.is_inside(x, y)) {
				//ink over already dark place does not make drawing closer to image
				useful += Math.min(STEP * width, Math.max(0, ink.get_fine(x, y)) * FINE * FINE);
				ink.add(x, y, -STEP * width);
			}

			if (loop_left > 0)
				continue;
			outside = ink.get(x, y, pass.fine) > 0.05 ? 0 : outside + STEP;
			if (outside >= overshoot) {
				//nothing to draw here: returns with loop, or lifts the pen
				returns++;
				//in light places lines are open, with large loops
				var light = Math.pow(ink.get_light(x, y), 2);
				if (returns > (2 + random() * 8) * (1 - light * 0.7))
					break;
				//usually half of circle, sometimes whole one
				loop_left = Math.PI * (0.8 + random() * 0.3 + (random() < chaos * 0.12 ? 1 : 0));
				loop_speed = STEP / ((1.2 + light * 1.5 + random() * random() * (3 + chaos * 9)) * (pass.radius + light * 0.6));
				loop_speed = Math.min(1.5, loop_speed) * (random() < 0.5 ? -1 : 1);
				outside = 0;
				overshoot = this.get_overshoot(pass);
			}
		}
		return { points: points, width: width, useful: useful };
	}

	/**
	 * returns how far line goes after its place ends: usually not far, sometimes much further
	 */
	get_overshoot(pass) {
		return 4 - Math.log(1 - this.random() * 0.98) * (2 + this.options.chaos * 18) * pass.radius;
	}

}

/**
 * returns lines of drawing, in order of drawing
 *
 * @param {CanvasImageSource} source has width and height
 * @param {object} options
 * @param {number} options.density 0-1, amount of lines
 * @param {number} options.chaos 0-1
 * @param {number} options.length average length of line, longest side of image is 800
 * @param {number} options.line_width same units
 * @param {number} options.detail 0-1, contrast of small details
 * @param {boolean} options.light_ink lines are lighter than paper, so light places are drawn
 * @param {int} options.seed
 * @param {int} [options.size] longest side of whole image, if source is part of it
 * @returns {{lines: object[], scale: number}} scale: pixels of source per unit of line
 */
export function create_scribble(source, options) {
	var scale = (options.size || Math.max(source.width, source.height)) / WORK_SIZE;
	var canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(source.width / scale));
	canvas.height = Math.max(1, Math.round(source.height / scale));
	var ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
	var image = ctx.getImageData(0, 0, canvas.width, canvas.height);

	var random = create_random(options.seed);
	var tone = get_tone(image, options.detail * 2, options.light_ink);
	var ink = new Ink_map(tone, image.width, image.height, 0.2 + options.density * 1.6);
	var pen = new Pen(ink, get_directions(tone, image.width, image.height, random), options, random);

	var lines = [];
	var total = ink.total;
	var left = total;
	for (var pass of PASSES) {
		var misses = 0;
		while (left > total * pass.until && misses < 60 && lines.length < MAX_LINES) {
			var start = pen.find_start(pass);
			if (start == null) {
				misses++;
				continue;
			}
			misses = 0;
			var line = pen.draw(start, pass);
			lines.push(line);
			left -= line.useful;
		}
	}
	return { lines: lines, scale: scale };
}

/**
 * draws lines
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{lines: object[], scale: number}} scribble
 * @param {string} color
 * @param {int} [from] first line
 * @param {int} [to] line after last one
 */
export function draw_scribble(ctx, scribble, color, from = 0, to = scribble.lines.length) {
	ctx.save();
	ctx.scale(scribble.scale, scribble.scale);
	ctx.strokeStyle = color;
	ctx.globalAlpha = 0.85;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (var i = from; i < to; i++) {
		var points = scribble.lines[i].points;
		ctx.lineWidth = scribble.lines[i].width;
		ctx.beginPath();
		ctx.moveTo(points[0], points[1]);
		for (var j = 2; j < points.length - 2; j += 2) {
			ctx.quadraticCurveTo(points[j], points[j + 1],
				(points[j] + points[j + 2]) / 2, (points[j + 1] + points[j + 3]) / 2);
		}
		ctx.lineTo(points[points.length - 2], points[points.length - 1]);
		ctx.stroke();
	}
	ctx.restore();
}
