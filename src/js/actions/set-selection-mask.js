import app from '../app.js';
import config from '../config.js';
import { Base_action } from './base.js';

export class Set_selection_mask_action extends Base_action {
	/**
	 * Sets pixel selection of document (see core/base-selection-mask.js)
	 *
	 * @param {object|null} mask selection mask (libs/selection-mask.js), null to deselect. Must not be changed later.
	 * @param {string} [description] name in history
	 */
	constructor(mask, description) {
		super('set_selection_mask', description || (mask ? 'Set Selection' : 'Deselect'));
		this.mask = mask;
		this.old_mask = null;
	}

	async do() {
		super.do();
		this.old_mask = app.Selection.get_mask();
		if (this.mask == null && this.old_mask != null) {
			app.Selection.last_mask = this.old_mask;
		}
		app.Selection.set_mask(this.mask);
		config.need_render = true;
	}

	async undo() {
		super.undo();
		app.Selection.set_mask(this.old_mask);
		this.old_mask = null;
		config.need_render = true;
	}

	free() {
		this.mask = null;
		this.old_mask = null;
	}
}
