import { compile_adjustment, count_histogram } from './adjustments.js';

//select value in dialog -> channel key
export const CHANNEL_TITLES = { 'RGB': 'rgb', 'Red': 'red', 'Green': 'green', 'Blue': 'blue' };
export const CHANNEL_COLORS = { rgb: '#404040', red: '#e00000', green: '#00a000', blue: '#0000e0' };

/**
 * Histogram that follows changes of adjustment: colors before adjustment are drawn light, result over them.
 */
export class Live_histogram {

	/**
	 * @param {Uint8ClampedArray} pixels RGBA
	 */
	constructor(pixels) {
		this.pixels = pixels;
		this.before = count_histogram(pixels);
		this.after = this.before;
	}

	/**
	 * counts colors after adjustment
	 *
	 * @param {object} data
	 */
	update(data) {
		var program = compile_adjustment(data);
		this.after = program == null ? this.before : count_histogram(this.pixels, program.lut);
	}

	draw_canvas(canvas, channel) {
		var ctx = canvas.getContext('2d');
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		this.draw(ctx, channel, canvas.width, canvas.height);
	}

	draw(ctx, channel, width, height) {
		//square root: single big peak (e.g. background) does not hide everything else. Same scale for both.
		var max = Math.sqrt(Math.max(1, ...this.before[channel]));
		ctx.save();
		ctx.fillStyle = CHANNEL_COLORS[channel];
		for (var [counts, alpha] of [[this.before, 0.2], [this.after, 0.5]]) {
			ctx.globalAlpha = alpha;
			for (var i = 0; i < 256; i++) {
				var value = Math.min(1, Math.sqrt(counts[channel][i]) / max) * height;
				ctx.fillRect(i * width / 256, height - value, width / 256, value);
			}
		}
		ctx.restore();
	}

}
