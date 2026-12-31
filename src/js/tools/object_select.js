import app from './../app.js';
import config from './../config.js';
import Magic_wand_class from './magic_wand.js';
import * as Mask from './../libs/selection-mask.js';
import { confirm_download, get_segment_image, run_with_progress, select_object } from './../libs/ai/ai.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

//click on already analyzed image is fast, progress would only blink
const PROGRESS_DELAY = 300;

//modes of click that corrects object, other modes are in libs/selection-mask.js
const MODE_INCLUDE = 'include';
const MODE_EXCLUDE = 'exclude';

/**
 * Object Select: selects object at clicked point with AI model, see libs/ai.
 * Samples active layer as rendered, or all visible layers.
 * Click selects new object, tool attribute "mode" combines it with current selection. Shift + click adds missing part to
 * the last object, Alt + click removes part from it: model gets all points of the object. If last object can not be
 * corrected (selection or image was changed), Shift and Alt add and subtract new object.
 */
class Object_select_class extends Magic_wand_class {

	constructor(ctx) {
		super(ctx);
		this.name = 'object_select';
		//selection => object that made it: {base, mode, points, image}. It is found by selection, so after undo and redo the
		//right object is corrected
		this.objects = new WeakMap();
		this.busy = false;
	}

	get_mode(event) {
		if (event && event.altKey) return MODE_EXCLUDE;
		if (event && event.shiftKey) return MODE_INCLUDE;
		return super.get_mode(null);
	}

	/**
	 * @param {int} x
	 * @param {int} y
	 * @param {string} mode see get_mode()
	 */
	async select(x, y, mode) {
		//next click is ignored until this one is finished, also while question about download is open
		if (this.busy) {
			return;
		}
		this.busy = true;
		try {
			if (await confirm_download('segment')) {
				await this.select_point({ x: x + 0.5, y: y + 0.5, include: mode != MODE_EXCLUDE }, mode);
			}
		}
		finally {
			this.busy = false;
		}
	}

	async select_point(point, mode) {
		var canvas = this.Selection.get_document_canvas(this.getParams().sample_all_layers ? null : config.layer);
		var image = get_segment_image(canvas);
		var selection = this.Selection.get_mask();
		var object = selection ? this.objects.get(selection) : null;

		if ((mode == MODE_INCLUDE || mode == MODE_EXCLUDE) && object && object.image === image) {
			object = Object.assign({}, object, { points: object.points.concat([point]) });
		}
		else {
			var is_empty = canvas.getContext('2d').getImageData(Math.floor(point.x), Math.floor(point.y), 1, 1).data[3] == 0;
			if (is_empty) {
				alertify.error('There is nothing to select here.');
				return;
			}
			if (mode == MODE_INCLUDE) {
				mode = Mask.MODE_ADD;
			}
			else if (mode == MODE_EXCLUDE) {
				mode = Mask.MODE_SUBTRACT;
			}
			object = { base: selection, mode: mode, points: [Object.assign(point, { include: true })], image: image };
		}

		var last_action = this.get_last_action();
		var shape = await run_with_progress('Selecting object',
			(options) => select_object(image, object.points, options), PROGRESS_DELAY);
		if (shape === undefined) {
			//failed or canceled
			return;
		}
		if (this.get_last_action() !== last_action) {
			alertify.error('Document was changed while processing, change was canceled.');
			return;
		}
		shape = Mask.trim(shape);
		if (shape == null) {
			alertify.error('Object was not found.');
			return;
		}
		var result = Mask.combine(object.base, shape, object.mode);
		if (result === selection) {
			return;
		}
		if (result != null) {
			this.objects.set(result, object);
		}
		return app.State.do_action(new app.Actions.Set_selection_mask_action(result, 'Select Object'));
	}

	/**
	 * last action of history, it is other one after any change of document
	 */
	get_last_action() {
		return app.State.action_history[app.State.action_history_index - 1];
	}

}

export default Object_select_class;
