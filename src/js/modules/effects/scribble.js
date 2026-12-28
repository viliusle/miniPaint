import Base_effect_class from './abstract/effect.js';
import Helper_class from './../../libs/helpers.js';
import { whole_place } from './../../libs/filters/effect-area.js';
import { create_scribble, draw_scribble } from './../../libs/scribble.js';

/**
 * Chaotic pen drawing, see libs/scribble.js
 */
class Effects_scribble_class extends Base_effect_class {

	constructor() {
		super('Scribble', [
			{name: "density", title: "Density:", value: 40, range: [0, 100]},
			{name: "chaos", title: "Chaos:", value: 50, range: [0, 100]},
			{name: "length", title: "Line length:", value: 200, range: [30, 600]},
			{name: "line_width", title: "Line width:", value: 0.6, range: [0.3, 3], step: 0.1},
			{name: "detail", title: "Detail:", value: 50, range: [0, 100]},
			{name: "ink", title: "Ink color:", value: '#111111', type: 'color'},
			{name: "paper", title: "Paper color:", value: '#ffffff', type: 'color'},
			{name: "transparent", title: "Transparent paper:", value: false},
			{name: "seed", title: "Variation:", value: 1, range: [1, 100]},
			{title: "Tip:", html: '<span class="trn">Works best after removing the background.</span>'},
		]);
		this.Helper = new Helper_class();
	}

	scribble() {
		return this.start();
	}

	get_brightness(color) {
		var { r, g, b } = this.Helper.hexToRgb(color);
		return r * 0.299 + g * 0.587 + b * 0.114;
	}

	/**
	 * Lines are not wider or longer on small image, all sizes depend on size of whole layer, so params are not scaled
	 */
	change(canvas, params, place = whole_place(canvas)) {
		var scribble = create_scribble(canvas, {
			density: params.density / 100,
			chaos: params.chaos / 100,
			length: params.length,
			line_width: params.line_width,
			detail: params.detail / 100,
			//light ink on dark paper draws light places
			light_ink: this.get_brightness(params.ink) > this.get_brightness(params.paper),
			seed: params.seed,
			size: Math.max(place.width, place.height),
		});

		var result = document.createElement('canvas');
		result.width = canvas.width;
		result.height = canvas.height;
		var ctx = result.getContext('2d');
		if (!params.transparent) {
			ctx.fillStyle = params.paper;
			ctx.fillRect(0, 0, result.width, result.height);
		}
		draw_scribble(ctx, scribble, params.ink);
		return result;
	}

}

export default Effects_scribble_class;
