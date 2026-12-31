import config from './../../config.js';
import Base_effect_class from './abstract/effect.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_zoomBlur_class extends Base_effect_class {

	constructor() {
		super('Zoom Blur');
	}

	zoom_blur() {
		return this.start();
	}

	get_dialog_params() {
		//center is in layer pixels
		var width = config.layer.width_original;
		var height = config.layer.height_original;
		return [
			{name: "param1", title: "Strength:", value: 0.3, range: [0, 1], step: 0.01},
			{name: "param2", title: "Center x:", value: Math.round(width / 2), range: [0, width]},
			{name: "param3", title: "Center y:", value: Math.round(height / 2), range: [0, height]},
		];
	}

	/**
	 * recorded center is in %, so it is at the same place of image of any size
	 */
	get_recorded_params(params) {
		return {
			...params,
			param2: params.param2 / config.layer.width_original * 100,
			param3: params.param3 / config.layer.height_original * 100,
		};
	}

	get_played_params(params) {
		return {
			...params,
			param2: Math.round(params.param2 / 100 * config.layer.width_original),
			param3: Math.round(params.param3 / 100 * config.layer.height_original),
		};
	}

	draw_small(params, ctx, width, height, canvas) {
		params = {
			...params,
			param2: params.param2 / config.layer.width_original * width,
			param3: params.param3 / config.layer.height_original * height,
		};
		super.draw_small(params, ctx, width, height, canvas);
	}

	/**
	 * pixels are read from each point towards center
	 */
	get_margin(params) {
		var strength = Math.min(1, parseFloat(params.param1) * 1.03);

		function add_center(start, size, center) {
			var end = start + size;
			return [
				Math.min(start, start + (center - start) * strength) - 2,
				Math.max(end, end + (center - end) * strength) + 2,
			];
		}
		return (area) => {
			var [left, right] = add_center(area.x, area.width, parseInt(params.param2));
			var [top, bottom] = add_center(area.y, area.height, parseInt(params.param3));
			return { x: left, y: top, width: right - left, height: bottom - top };
		};
	}

	change(canvas, params, place = whole_place(canvas)) {
		return this.apply_glfx(canvas, 'zoomBlur',
			parseInt(params.param2) - place.x, parseInt(params.param3) - place.y, parseFloat(params.param1));
	}

}

export default Effects_zoomBlur_class;
