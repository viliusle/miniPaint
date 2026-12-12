import Base_effect_class from './abstract/effect.js';
import ImageFilters from './../../libs/imagefilters.js';
import { whole_place } from './../../libs/filters/effect-area.js';

class Effects_blueprint_class extends Base_effect_class {

	constructor() {
		super('Blueprint');
	}

	blueprint() {
		return this.start();
	}

	get_margin() {
		return 9; //edge 1, denoise 2 passes of 9 x 9 pixels
	}

	change(canvas, params, place = whole_place(canvas)) {
		//white edges
		var source_ctx = canvas.getContext('2d');
		source_ctx.putImageData(ImageFilters.Edge(source_ctx.getImageData(0, 0, canvas.width, canvas.height)), 0, 0);
		var edges = this.apply_glfx(canvas, 'denoise', 20);

		//on blue paper
		var result = document.createElement('canvas');
		result.width = canvas.width;
		result.height = canvas.height;
		var ctx = result.getContext('2d');
		ctx.fillStyle = '#0e58a3';
		ctx.fillRect(0, 0, result.width, result.height);
		ctx.globalCompositeOperation = 'screen';
		ctx.filter = 'grayscale(1)';
		ctx.drawImage(edges, 0, 0);
		ctx.globalCompositeOperation = 'source-over';
		ctx.filter = 'none';

		ctx.translate(-place.x, -place.y);
		this.draw_grid(ctx, 20, place.width, place.height);
		return result;
	}

	/**
	 * draws grid, every 5th line is brighter
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {int} step
	 * @param {int} width size of whole layer
	 * @param {int} height
	 */
	draw_grid(ctx, step, width, height) {
		ctx.lineWidth = 1;
		var draw_line = (position, x1, y1, x2, y2) => {
			ctx.strokeStyle = position % (step * 5) == 0 ? 'rgba(255, 255, 255, 0.5)' : 'rgba(255, 255, 255, 0.1)';
			ctx.beginPath();
			ctx.moveTo(x1, y1);
			ctx.lineTo(x2, y2);
			ctx.stroke();
		};
		for (let x = step; x < width; x += step) {
			draw_line(x, x + 0.5, 0, x + 0.5, height);
		}
		for (let y = step; y < height; y += step) {
			draw_line(y, 0, y + 0.5, width, y + 0.5);
		}
	}

}

export default Effects_blueprint_class;
