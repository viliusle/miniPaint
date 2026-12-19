import Base_effect_class from './abstract/effect.js';

/**
 * Motion Blur: average of pixels on line of given angle and length, centered on pixel
 */
class Effects_motionBlur_class extends Base_effect_class {

	constructor() {
		super('Motion Blur', [
			{name: "angle", title: "Angle:", value: 0, range: [-180, 180]},
			{name: "distance", title: "Distance:", value: 20, range: [1, 500]},
		]);
	}

	motion_blur() {
		return this.start();
	}

	scale_params(params, scale) {
		if (scale == undefined) {
			return params;
		}
		//direction changes on stretched preview
		var angle = parseFloat(params.angle) * Math.PI / 180;
		var x = Math.cos(angle) * params.distance * scale.x;
		var y = Math.sin(angle) * params.distance * scale.y;
		return { ...params, angle: Math.atan2(y, x) * 180 / Math.PI, distance: Math.hypot(x, y) };
	}

	get_margin(params) {
		return Math.ceil(parseFloat(params.distance) / 2) + 2;
	}

	/**
	 * image is averaged with its shifted copy, shift is halved each time: 2^n samples with only n draws
	 */
	change(canvas, params) {
		var angle = parseFloat(params.angle) * Math.PI / 180;
		var distance = parseFloat(params.distance);
		var dx = Math.cos(angle);
		var dy = Math.sin(angle);

		var result = document.createElement('canvas');
		result.width = canvas.width;
		result.height = canvas.height;
		var ctx = result.getContext('2d');
		ctx.drawImage(canvas, 0, 0);
		var copy = document.createElement('canvas');
		copy.width = canvas.width;
		copy.height = canvas.height;
		var copy_ctx = copy.getContext('2d');

		for (var shift = distance / 2; shift >= 0.5; shift /= 2) {
			copy_ctx.clearRect(0, 0, copy.width, copy.height);
			copy_ctx.drawImage(result, 0, 0);
			ctx.clearRect(0, 0, result.width, result.height);
			//sum of premultiplied halves is average, also for transparent pixels
			ctx.globalCompositeOperation = 'lighter';
			ctx.globalAlpha = 0.5;
			ctx.drawImage(copy, dx * shift / 2, dy * shift / 2);
			ctx.drawImage(copy, -dx * shift / 2, -dy * shift / 2);
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = 'source-over';
		}
		return result;
	}

}

export default Effects_motionBlur_class;
