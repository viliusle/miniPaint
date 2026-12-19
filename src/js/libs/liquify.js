/*
 * Moving pixels with a brush (bulge, pinch), without app state and DOM.
 *
 * Stroke does not change image again and again, because it would become blurry. Instead it collects offsets: for each
 * pixel, where its color comes from in the original image. Offsets are kept for points of grid ("nodes"), on big images
 * not every pixel has its own.
 */

const MAX_NODES = 4 * 1000 * 1000;

export class Liquify {

	/**
	 * @param {int} width image size
	 * @param {int} height
	 * @param {int} min_step smallest distance between nodes
	 */
	constructor(width, height, min_step = 1) {
		this.width = width;
		this.height = height;
		//distance between nodes in pixels. Node 0 is center of first pixel.
		this.step = Math.max(min_step, Math.ceil(Math.sqrt(width * height / MAX_NODES)));
		this.columns = Math.floor((width - 1) / this.step) + 2;
		this.rows = Math.floor((height - 1) / this.step) + 2;
		//x, y offsets in pixels
		this.offsets = new Float32Array(this.columns * this.rows * 2);
	}

	/**
	 * returns copy of offsets on bigger image: pixels of this image are at dx, dy. Offsets of new area are 0.
	 *
	 * @param {int} width new image size
	 * @param {int} height
	 * @param {int} dx
	 * @param {int} dy
	 * @returns {Liquify}
	 */
	grow(width, height, dx, dy) {
		var result = new Liquify(width, height, this.step);
		var step = result.step;
		var value = [0, 0];
		var field = { x: 0, y: 0, columns: this.columns, rows: this.rows, offsets: this.offsets };
		for (let y = 0; y < result.rows; y++) {
			//node position in nodes of this grid
			let old_y = (y * step - dy) / this.step;
			if (old_y < 0 || old_y > this.rows - 1) {
				continue;
			}
			for (let x = 0; x < result.columns; x++) {
				let old_x = (x * step - dx) / this.step;
				if (old_x < 0 || old_x > this.columns - 1) {
					continue;
				}
				read_offset(field, old_x, old_y, value);
				let k = (y * result.columns + x) * 2;
				result.offsets[k] = value[0];
				result.offsets[k + 1] = value[1];
			}
		}
		return result;
	}

	/**
	 * moves pixels away from center of dab (bulge) or to the center (pinch). Edge of dab does not change.
	 *
	 * @param {object} dab ellipse {x, y, rx, ry} in image pixels
	 * @param {number} strength from -0.3 (pinch) to 0.3 (bulge)
	 */
	add_dab(dab, strength) {
		var step = this.step;
		var left = Math.max(0, Math.floor((dab.x - dab.rx) / step));
		var top = Math.max(0, Math.floor((dab.y - dab.ry) / step));
		var right = Math.min(this.columns - 1, Math.ceil((dab.x + dab.rx) / step));
		var bottom = Math.min(this.rows - 1, Math.ceil((dab.y + dab.ry) / step));
		if (right < left || bottom < top) {
			return;
		}

		//old offsets are read while new ones are written. Positions inside of dab stay inside, +1 for interpolation.
		var old = {
			x: left,
			y: top,
			columns: Math.min(this.columns, right + 2) - left,
			rows: Math.min(this.rows, bottom + 2) - top,
			offsets: null,
		};
		old.offsets = new Float32Array(old.columns * old.rows * 2);
		for (let y = 0; y < old.rows; y++) {
			let start = ((top + y) * this.columns + left) * 2;
			old.offsets.set(this.offsets.subarray(start, start + old.columns * 2), y * old.columns * 2);
		}

		var value = [0, 0];
		for (let y = top; y <= bottom; y++) {
			let dy = y * step + 0.5 - dab.y;
			for (let x = left; x <= right; x++) {
				let dx = x * step + 0.5 - dab.x;
				let distance = dx * dx / (dab.rx * dab.rx) + dy * dy / (dab.ry * dab.ry);
				if (distance >= 1) {
					continue;
				}
				let part = strength * (1 - distance) * (1 - distance);
				let move_x = -dx * part;
				let move_y = -dy * part;
				//color is taken from new position, and there it comes from its own old offset
				read_offset(old, x + move_x / step, y + move_y / step, value);
				let k = (y * this.columns + x) * 2;
				this.offsets[k] = move_x + value[0];
				this.offsets[k + 1] = move_y + value[1];
			}
		}
	}

	/**
	 * returns part of original image that is needed to draw rect
	 *
	 * @param {object} rect {x, y, width, height}
	 * @returns {object} rect
	 */
	get_source_rect(rect) {
		var step = this.step;
		var right = rect.x + rect.width;
		var bottom = rect.y + rect.height;
		var min_x = 0, min_y = 0, max_x = 0, max_y = 0;
		var last_row = Math.min(this.rows - 1, Math.ceil(bottom / step));
		var last_column = Math.min(this.columns - 1, Math.ceil(right / step));
		for (let y = Math.floor(rect.y / step); y <= last_row; y++) {
			for (let x = Math.floor(rect.x / step); x <= last_column; x++) {
				let k = (y * this.columns + x) * 2;
				min_x = Math.min(min_x, this.offsets[k]);
				max_x = Math.max(max_x, this.offsets[k]);
				min_y = Math.min(min_y, this.offsets[k + 1]);
				max_y = Math.max(max_y, this.offsets[k + 1]);
			}
		}
		var source_left = Math.max(0, Math.floor(rect.x + min_x) - 1);
		var source_top = Math.max(0, Math.floor(rect.y + min_y) - 1);
		var source_right = Math.min(this.width, Math.ceil(right + max_x) + 1);
		var source_bottom = Math.min(this.height, Math.ceil(bottom + max_y) + 1);
		return { x: source_left, y: source_top, width: source_right - source_left, height: source_bottom - source_top };
	}

	/**
	 * draws changed image
	 *
	 * @param {Uint8ClampedArray} pixels RGBA of rect, with original pixels, changed in place
	 * @param {object} rect position of pixels in image
	 * @param {Uint8ClampedArray} source RGBA of source_rect, original pixels
	 * @param {object} source_rect from get_source_rect(rect)
	 */
	render(pixels, rect, source, source_rect) {
		var step = this.step;
		var field = { x: 0, y: 0, columns: this.columns, rows: this.rows, offsets: this.offsets };
		var offset = [0, 0];
		var max_x = source_rect.width - 1;
		var max_y = source_rect.height - 1;
		var row_size = source_rect.width * 4;

		for (let y = 0, i = 0; y < rect.height; y++) {
			for (let x = 0; x < rect.width; x++, i += 4) {
				read_offset(field, (rect.x + x) / step, (rect.y + y) / step, offset);
				if (offset[0] == 0 && offset[1] == 0) {
					continue;
				}
				//4 nearest pixels, premultiplied. Outside of image: edge pixels.
				let source_x = Math.min(max_x, Math.max(0, rect.x + x + offset[0] - source_rect.x));
				let source_y = Math.min(max_y, Math.max(0, rect.y + y + offset[1] - source_rect.y));
				let x0 = Math.floor(source_x);
				let y0 = Math.floor(source_y);
				let fx = source_x - x0;
				let fy = source_y - y0;
				let a = y0 * row_size + x0 * 4;
				let b = x0 < max_x ? a + 4 : a;
				let c = y0 < max_y ? a + row_size : a;
				let d = c + b - a;
				let wa = (1 - fx) * (1 - fy) * source[a + 3];
				let wb = fx * (1 - fy) * source[b + 3];
				let wc = (1 - fx) * fy * source[c + 3];
				let wd = fx * fy * source[d + 3];
				let alpha = wa + wb + wc + wd;
				if (alpha > 0) {
					for (let n = 0; n < 3; n++) {
						pixels[i + n] = (source[a + n] * wa + source[b + n] * wb + source[c + n] * wc + source[d + n] * wd) / alpha;
					}
				}
				pixels[i + 3] = alpha;
			}
		}
	}

}

/**
 * reads offset between nodes
 *
 * @param {object} field {x, y, columns, rows, offsets} part of grid
 * @param {number} x position in nodes
 * @param {number} y
 * @param {number[]} result [x, y]
 */
function read_offset(field, x, y, result) {
	x = Math.min(field.columns - 1, Math.max(0, x - field.x));
	y = Math.min(field.rows - 1, Math.max(0, y - field.y));
	var x0 = Math.floor(x);
	var y0 = Math.floor(y);
	var fx = x - x0;
	var fy = y - y0;
	var offsets = field.offsets;
	var a = (y0 * field.columns + x0) * 2;
	var b = x0 < field.columns - 1 ? a + 2 : a;
	var c = y0 < field.rows - 1 ? a + field.columns * 2 : a;
	var d = c + b - a;
	for (var n = 0; n < 2; n++) {
		result[n] = (offsets[a + n] * (1 - fx) + offsets[b + n] * fx) * (1 - fy)
			+ (offsets[c + n] * (1 - fx) + offsets[d + n] * fx) * fy;
	}
}
