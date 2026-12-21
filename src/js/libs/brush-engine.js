/*
 * Brush engine: turns pointer positions into a smooth stroke and draws it. No app state.
 *
 * Order of work: Pressure (size of brush) -> Stabilizer (smoothing) -> Curve (round corners) -> Dab_walker (brush marks,
 * "dabs", at equal distances) -> draw_dab(). Each step is incremental: gets new points, returns new points.
 *
 * Point is {x, y, size} in document coordinates, size = diameter of brush there. Optional "alpha" (0-1, strength of
 * dabs there) is kept by every step.
 */

import { get_dab_strength } from './retouch.js';

/**
 * Pen pressure of one stroke as multiplier of brush size: 1 is normal size, pressure 0.5.
 */
export class Pressure {

	constructor() {
		this.value = null; //null: device has no pressure
	}

	/**
	 * @param {string} type pointerType of event: mouse, pen, touch
	 * @param {number} pressure 0-1
	 * @returns {number} size multiplier
	 */
	add(type, pressure) {
		//Devices without pressure report always 0.5, 0 or 1. Exactly 1 can also be an input error when pen is lifted.
		if (type != 'mouse' && pressure > 0 && pressure < 1 && (pressure != 0.5 || this.value != null)) {
			this.value = pressure;
		}
		return this.get();
	}

	get() {
		return this.value == null ? 1 : Math.max(0.02, this.value * 2);
	}

	/**
	 * returns pressure as strength of dabs, 1 without pressure
	 */
	get_alpha() {
		return this.value == null ? 1 : Math.max(0.02, Math.min(1, this.value));
	}

}

/**
 * Smoothing: brush follows the pointer like it is pulled behind at given distance, so shaking is filtered out. Depends
 * only on path of the pointer, not on its speed or count of events.
 */
export class Stabilizer {

	/**
	 * @param {number} length distance to pointer, 0 = no smoothing
	 */
	constructor(length) {
		this.length = length;
		this.pointer = null;
		this.brush = null;
	}

	/**
	 * @param {object} point position of pointer
	 * @returns {object[]} new positions of brush
	 */
	add(point) {
		var from = this.pointer;
		this.pointer = point;
		if (from == null || !(this.length > 0)) {
			this.brush = point;
			return [point];
		}
		var distance = Math.hypot(point.x - from.x, point.y - from.y);
		if (distance == 0) {
			return [];
		}

		//exact solution of "brush moves towards pointer by (distance to pointer / length) for each moved pixel"
		var length = this.length;
		var lag_x = (point.x - from.x) / distance * length;
		var lag_y = (point.y - from.y) / distance * length;
		var offset_x = this.brush.x - from.x + lag_x;
		var offset_y = this.brush.y - from.y + lag_y;
		var count = Math.min(200, Math.ceil(distance / Math.max(1, length / 4)));
		var result = [];
		for (var i = 1; i <= count; i++) {
			var t = i / count;
			var decay = Math.exp(-distance * t / length);
			result.push(add_alpha({
				x: from.x + (point.x - from.x) * t - lag_x + offset_x * decay,
				y: from.y + (point.y - from.y) * t - lag_y + offset_y * decay,
				size: from.size + (point.size - from.size) * t,
			}, [from, point], [1 - t, t]));
		}
		this.brush = result[result.length - 1];
		return result;
	}

	/**
	 * end of stroke: brush goes to the pointer
	 *
	 * @returns {object[]}
	 */
	finish() {
		if (this.pointer == null || this.brush === this.pointer) {
			return [];
		}
		this.brush = this.pointer;
		return [this.pointer];
	}

}

/**
 * sets alpha of new point as weighted sum of alpha of given points, if they have it
 */
function add_alpha(result, points, weights) {
	if (points.some((point) => point.alpha !== undefined)) {
		result.alpha = 0;
		points.forEach((point, i) => result.alpha += (point.alpha === undefined ? 1 : point.alpha) * weights[i]);
	}
	return result;
}

/**
 * Rounds corners between points: quadratic curves through middles of segments.
 */
export class Curve {

	/**
	 * @param {number} tolerance max distance between curve and returned lines
	 */
	constructor(tolerance = 0.05) {
		this.tolerance = tolerance;
		this.last = null; //last given point
		this.end = null; //end of returned curve
	}

	/**
	 * @param {object} point
	 * @returns {object[]} points of curve, first call returns the point itself
	 */
	add(point) {
		var control = this.last;
		this.last = point;
		if (control == null) {
			this.end = point;
			return [point];
		}
		var from = this.end;
		var to = add_alpha({
			x: (control.x + point.x) / 2,
			y: (control.y + point.y) / 2,
			size: (control.size + point.size) / 2,
		}, [control, point], [0.5, 0.5]);
		this.end = to;

		//max distance between curve and straight line
		var deviation = Math.hypot(from.x - 2 * control.x + to.x, from.y - 2 * control.y + to.y) / 4;
		var count = Math.min(50, Math.max(1, Math.ceil(Math.sqrt(deviation / this.tolerance))));
		var result = [];
		for (var i = 1; i < count; i++) {
			var t = i / count;
			var a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
			result.push(add_alpha({
				x: from.x * a + control.x * b + to.x * c,
				y: from.y * a + control.y * b + to.y * c,
				size: from.size * a + control.size * b + to.size * c,
			}, [from, control, to], [a, b, c]));
		}
		result.push(to);
		return result;
	}

	/**
	 * returns the rest of curve, to the last point
	 */
	get_tail() {
		return this.last == null || this.last === this.end ? [] : [this.last];
	}

}

/**
 * Finds positions of dabs along connected lines.
 */
export class Dab_walker {

	/**
	 * @param {number} spacing distance between dabs, part of brush size
	 * @param {number} min_distance
	 */
	constructor(spacing, min_distance = 1) {
		this.spacing = spacing;
		this.min_distance = min_distance;
		this.last = null;
		this.left = 0; //distance to next dab
	}

	clone() {
		return Object.assign(new Dab_walker(this.spacing, this.min_distance), this);
	}

	/**
	 * @param {object} point end of next line, or start of stroke
	 * @returns {object[]} new dabs {x, y, size, distance}, distance is from previous dab, 0 for the first one
	 */
	add(point) {
		var from = this.last;
		this.last = point;
		if (from == null) {
			this.left = this.get_distance(point.size);
			return [add_alpha({ x: point.x, y: point.y, size: point.size, distance: 0 }, [point], [1])];
		}
		var length = Math.hypot(point.x - from.x, point.y - from.y);
		var position = 0;
		var result = [];
		while (this.left <= length - position) {
			position += this.left;
			var t = position / length;
			var size = from.size + (point.size - from.size) * t;
			result.push(add_alpha({
				x: from.x + (point.x - from.x) * t,
				y: from.y + (point.y - from.y) * t,
				size: size,
				distance: this.get_distance(size),
			}, [from, point], [1 - t, t]));
			this.left = this.get_distance(size);
		}
		this.left -= length - position;
		return result;
	}

	get_distance(size) {
		return Math.max(this.min_distance, size * this.spacing);
	}

}

/**
 * Adds line with round ends to path, its width can change. All shapes have same direction, so path with many of them is
 * filled as one area.
 *
 * @param {Path2D|CanvasRenderingContext2D} path
 * @param {object} a point
 * @param {object} b
 */
export function add_capsule(path, a, b) {
	var ra = a.size / 2;
	var rb = b.size / 2;
	var distance = Math.hypot(b.x - a.x, b.y - a.y);
	if (distance <= Math.abs(ra - rb) || distance < 0.001) {
		//one circle covers other
		var [point, r] = ra > rb ? [a, ra] : [b, rb];
		path.moveTo(point.x + r, point.y);
		path.arc(point.x, point.y, r, 0, Math.PI * 2);
		path.closePath();
		return;
	}
	var angle = Math.atan2(b.y - a.y, b.x - a.x);
	var side = Math.acos((ra - rb) / distance);
	path.moveTo(a.x + Math.cos(angle + side) * ra, a.y + Math.sin(angle + side) * ra);
	path.arc(a.x, a.y, ra, angle + side, angle - side + Math.PI * 2);
	path.arc(b.x, b.y, rb, angle - side, angle + side);
	path.closePath();
}

//images of soft dabs

const MAX_SPRITES = 60;
const MAX_SPRITE_RADIUS = 512;
const sprites = new Map();

/**
 * returns image of soft round dab. Radius is rounded up to one of few sizes, so it must be scaled when drawn.
 *
 * @param {number} radius in pixels
 * @param {number} hardness 0-1
 * @param {string} color #rrggbb
 * @returns {{canvas: HTMLCanvasElement, radius: number}}
 */
function get_dab_sprite(radius, hardness, color) {
	var step = Math.ceil(Math.log2(Math.max(0.5, radius)) * 2);
	radius = Math.min(MAX_SPRITE_RADIUS, Math.pow(2, step / 2));
	var key = radius + '|' + hardness + '|' + color;
	var sprite = sprites.get(key);
	if (sprite != undefined) {
		return sprite;
	}

	//at least 1 pixel of soft edge
	hardness = Math.max(0, Math.min(hardness, 1 - 1 / Math.max(1, radius)));
	var size = Math.ceil(radius + 1) * 2;
	var canvas = document.createElement('canvas');
	canvas.width = size;
	canvas.height = size;
	var ctx = canvas.getContext('2d');
	var image_data = ctx.createImageData(size, size);
	var pixels = image_data.data;
	var [r, g, b] = [1, 3, 5].map((i) => parseInt(color.substring(i, i + 2), 16) || 0);
	var samples = radius < 16 ? 4 : 1; //small dabs: average of more points in each pixel
	for (var y = 0, i = 0; y < size; y++) {
		for (var x = 0; x < size; x++, i += 4) {
			var sum = 0;
			for (var sy = 0; sy < samples; sy++) {
				for (var sx = 0; sx < samples; sx++) {
					var dx = x + (sx + 0.5) / samples - size / 2;
					var dy = y + (sy + 0.5) / samples - size / 2;
					sum += get_dab_strength(Math.sqrt(dx * dx + dy * dy) / radius, hardness);
				}
			}
			pixels[i] = r;
			pixels[i + 1] = g;
			pixels[i + 2] = b;
			pixels[i + 3] = Math.round(sum / (samples * samples) * 255);
		}
	}
	ctx.putImageData(image_data, 0, 0);

	if (sprites.size >= MAX_SPRITES) {
		sprites.delete(sprites.keys().next().value);
	}
	sprite = { canvas: canvas, radius: radius };
	sprites.set(key, sprite);
	return sprite;
}

/**
 * draws one round dab, soft dabs add up
 *
 * @param {CanvasRenderingContext2D} ctx in document coordinates
 * @param {object} dab
 * @param {number} hardness 0-1
 * @param {string} color #rrggbb
 */
export function draw_dab(ctx, dab, hardness, color) {
	var radius = dab.size / 2;
	if (hardness >= 1) {
		ctx.fillStyle = color;
		ctx.beginPath();
		ctx.arc(dab.x, dab.y, radius, 0, Math.PI * 2);
		ctx.fill();
		return;
	}
	var sprite = get_dab_sprite(radius, hardness, color);
	var size = sprite.canvas.width * radius / sprite.radius;
	ctx.drawImage(sprite.canvas, dab.x - size / 2, dab.y - size / 2, size, size);
}
