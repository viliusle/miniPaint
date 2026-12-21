import Base_effect_class from './abstract/effect.js';
import { whole_place } from './../../libs/filters/effect-area.js';

/**
 * Swirl: pixels in circle are rotated around center, more near center
 */
class Effects_swirl_class extends Base_effect_class {

	constructor() {
		super('Swirl', [
			{name: "angle", title: "Angle:", value: 180, range: [-720, 720]},
			{name: "radius", title: "Radius:", value: 50, range: [1, 100]},
			{name: "x", title: "Center x:", value: 50, range: [0, 100]},
			{name: "y", title: "Center y:", value: 50, range: [0, 100]},
		]);
	}

	swirl() {
		return this.start();
	}

	/**
	 * returns circle in layer pixels: radius in % of smaller side, center in % of size
	 */
	get_circle(params, size) {
		return {
			x: size.width * parseFloat(params.x) / 100,
			y: size.height * parseFloat(params.y) / 100,
			radius: Math.min(size.width, size.height) * parseFloat(params.radius) / 100,
		};
	}

	/**
	 * pixels in circle are read from anywhere in circle
	 */
	get_margin(params) {
		return (area, size) => {
			var circle = this.get_circle(params, size);
			var left = Math.floor(circle.x - circle.radius) - 2;
			var top = Math.floor(circle.y - circle.radius) - 2;
			var right = Math.ceil(circle.x + circle.radius) + 2;
			var bottom = Math.ceil(circle.y + circle.radius) + 2;
			if (area.x >= right || area.y >= bottom || area.x + area.width <= left || area.y + area.height <= top) {
				return area;
			}
			var x = Math.min(area.x, left);
			var y = Math.min(area.y, top);
			return {
				x: x,
				y: y,
				width: Math.max(area.x + area.width, right) - x,
				height: Math.max(area.y + area.height, bottom) - y,
			};
		};
	}

	change(canvas, params, place = whole_place(canvas)) {
		var circle = this.get_circle(params, place);
		return this.apply_glfx(canvas, 'swirl', circle.x - place.x, circle.y - place.y, circle.radius,
			parseFloat(params.angle) * Math.PI / 180);
	}

}

export default Effects_swirl_class;
