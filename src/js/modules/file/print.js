/**
 * manages files / print
 *
 * Prints only the rendered document (like export): no guides, grid, rulers, selection or other GUI.
 * Also used when printing is started from the browser's own menu.
 *
 * @author ViliusL
 */
import app from './../../app.js';
import config from './../../config.js';

class File_print_class {

	constructor() {
		this.print_canvas = null;
		window.addEventListener('beforeprint', () => this.prepare());
		window.addEventListener('afterprint', () => this.cleanup());
	}

	print() {
		this.prepare();
		window.print();
		this.cleanup();
	}

	/**
	 * renders document into a canvas that is the only visible element while printing
	 */
	prepare() {
		if (this.print_canvas != null || app.Layers == null) {
			return;
		}

		var canvas = document.createElement('canvas');
		canvas.id = 'print_canvas';
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d');
		ctx.imageSmoothingEnabled = false;
		app.Layers.convert_layers_to_canvas(ctx, null, false);

		document.body.appendChild(canvas);
		document.body.classList.add('print_mode');
		this.print_canvas = canvas;
	}

	cleanup() {
		if (this.print_canvas == null) {
			return;
		}
		this.print_canvas.remove();
		this.print_canvas = null;
		document.body.classList.remove('print_mode');
	}

}

export default File_print_class;
