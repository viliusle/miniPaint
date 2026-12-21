import config from './../config.js';
import { Base_action } from './base.js';

export class Set_guides_action extends Base_action {
	/**
	 * replaces list of guides (config.guides). Guide is {x, y}: one of them is null.
	 *
	 * @param {object[]} guides new array, not changed later
	 * @param {string} description name in history
	 */
	constructor(guides, description) {
		super('set_guides', description || 'Guides');
		this.guides = guides;
		this.old_guides = null;
	}

	async do() {
		super.do();
		this.old_guides = config.guides;
		config.guides = this.guides;
		config.need_render = true;
	}

	async undo() {
		super.undo();
		config.guides = this.old_guides;
		this.old_guides = null;
		config.need_render = true;
	}

	free() {
		this.guides = null;
		this.old_guides = null;
	}
}
