import Base_effect_class from './effect.js';
import { whole_place } from './../../../libs/filters/effect-area.js';

/**
 * Base class of photo filters (Instagram style): color layer is blended with image, then CSS filters are applied.
 * Values are from https://github.com/una/CSSgram
 */
class Photo_filter_class extends Base_effect_class {

	/**
	 * @param {string} title
	 * @param {object} settings
	 * @param {string} settings.filter CSS filters
	 * @param {string} [settings.blend] blend mode. Without it there is no color layer.
	 * @param {string|function(object): object} [settings.color] color of layer, or function(place) that returns radial
	 *     gradient {from, to, colors: [center, edge]}, where from and to are distances from center
	 * @param {boolean} [settings.below] true: image is blended over color, otherwise color over image
	 */
	constructor(title = '', settings = {}) {
		super(title);
		this.settings = settings;
	}

	change(canvas, params, place = whole_place(canvas)) {
		var { filter, blend, color, below } = this.settings;
		var result = document.createElement('canvas');
		result.width = canvas.width;
		result.height = canvas.height;
		var ctx = result.getContext('2d');

		if (blend == undefined) {
			ctx.filter = filter;
			ctx.drawImage(canvas, 0, 0);
			return result;
		}

		var draw_image = () => ctx.drawImage(canvas, 0, 0);
		var draw_color = () => {
			ctx.fillStyle = typeof color == 'function' ? this.create_gradient(ctx, color(place), place) : color;
			ctx.fillRect(0, 0, result.width, result.height);
		};
		(below ? draw_color : draw_image)();
		ctx.globalCompositeOperation = blend;
		(below ? draw_image : draw_color)();
		ctx.globalCompositeOperation = 'source-over';

		ctx.filter = filter;
		ctx.drawImage(result, 0, 0);
		return result;
	}

	create_gradient(ctx, { from, to, colors }, place) {
		//gradient belongs to whole layer, canvas can be part of it
		var x = place.width / 2 - place.x;
		var y = place.height / 2 - place.y;
		var gradient = ctx.createRadialGradient(x, y, from, x, y, to);
		gradient.addColorStop(0, colors[0]);
		gradient.addColorStop(1, colors[1]);
		return gradient;
	}

}

export default Photo_filter_class;
