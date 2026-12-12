import Base_effect_class from './abstract/effect.js';
import ImageFilters from './../../libs/imagefilters.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_tiltShift_class extends Base_effect_class {

	constructor() {
		super('Tilt Shift', [
			//extra
			{name: "param7", title: "Saturation:", value: 3, range: [0, 20]},
			{name: "param8", title: "Sharpen:", value: 1, range: [0, 5]},
			//main
			{name: "param1", title: "Blur Radius:", value: 10, range: [0, 30]},
			{name: "param2", title: "Gradient Radius:", value: 70, range: [40, 100]},
			//startX, startY, endX, endY
			{name: "param3", title: "X start:", value: 0, range: [0, 100]},
			{name: "param4", title: "Y start:", value: 50, range: [0, 100]},
			{name: "param5", title: "X end:", value: 100, range: [0, 100]},
			{name: "param6", title: "Y end:", value: 50, range: [0, 100]},
		]);
	}

	tilt_shift() {
		return this.start();
	}

	preview(params, ctx, width, height, canvas) {
		super.preview(params, ctx, width, height, canvas);

		//draw line
		ctx.beginPath();
		ctx.strokeStyle = "#ff0000";
		ctx.lineWidth = 1;
		ctx.moveTo(width * params.param3 / 100 + 0.5, height * params.param4 / 100 + 0.5);
		ctx.lineTo(width * params.param5 / 100 + 0.5, height * params.param6 / 100 + 0.5);
		ctx.stroke();
	}

	/**
	 * blur in 2 perpendicular directions and sharpen
	 */
	get_margin(params) {
		return (area, size) => {
			var margin = Math.ceil(size.height * parseInt(params.param1) / 100 * Math.SQRT2) + 3;
			return {
				x: area.x - margin,
				y: area.y - margin,
				width: area.width + margin * 2,
				height: area.height + margin * 2,
			};
		};
	}

	change(canvas, params, place = whole_place(canvas)) {
		//convert % to px
		var get_x = (value) => place.width * parseInt(value) / 100 - place.x;
		var get_y = (value) => place.height * parseInt(value) / 100 - place.y;
		var blurred = this.apply_glfx(canvas, 'tiltShift',
			get_x(params.param3), get_y(params.param4), get_x(params.param5), get_y(params.param6),
			place.height * parseInt(params.param1) / 100, place.height * parseInt(params.param2) / 100);

		var ctx = canvas.getContext("2d");
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.drawImage(blurred, 0, 0);

		var data = ctx.getImageData(0, 0, canvas.width, canvas.height);
		data = ImageFilters.HSLAdjustment(data, 0, parseInt(params.param7), 0);
		data = ImageFilters.Sharpen(data, parseInt(params.param8));
		ctx.putImageData(data, 0, 0);
		return canvas;
	}

}

export default Effects_tiltShift_class;
