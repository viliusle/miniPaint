import app from '../app.js';
import config from '../config.js';
import zoom_view from '../libs/zoom-view.js';
import { Base_action } from './base.js';

export class Init_canvas_zoom_action extends Base_action {
	/**
	 * Resets the canvas
	 */
	constructor() {
		super('init_canvas_zoom', 'Initialize Canvas Zoom');
		this.old_document = null;
		this.old_stable_dimensions = null;
	}

	async do() {
		super.do();
		this.old_document = zoom_view.get_document();
		this.old_stable_dimensions = app.Layers.stable_dimensions;
		zoom_view.set_document(app.Layers.ctx, config.WIDTH, config.HEIGHT);
		app.Layers.stable_dimensions = [
			config.WIDTH,
			config.HEIGHT
		];
	}

	async undo() {
		super.undo();
		const { ctx, width, height } = this.old_document;
		zoom_view.set_document(ctx, width, height);
		app.Layers.stable_dimensions = this.old_stable_dimensions;
		this.old_document = null;
		this.old_stable_dimensions = null;
	}

	free() {
		this.old_document = null;
		this.old_stable_dimensions = null;
	}
}