import app from '../app.js';
import { Base_action } from './base.js';

export class Set_document_file_action extends Base_action {
	/**
	 * Sets file that "Save" writes to (see core/base-document-file.js). Used when document is replaced, so undo returns
	 * file of previous document too.
	 *
	 * @param {object|null} file from app.DocumentFile.create_file()
	 */
	constructor(file) {
		super('set_document_file', 'Set Document File');
		this.file = file;
		this.old_file = null;
	}

	async do() {
		super.do();
		this.old_file = app.DocumentFile.file;
		app.DocumentFile.set_file(this.file);
	}

	async undo() {
		super.undo();
		// Document could be saved to other file after this action, redo must not return to the first one
		this.file = app.DocumentFile.file;
		app.DocumentFile.set_file(this.old_file);
		this.old_file = null;
	}

	free() {
		this.file = null;
		this.old_file = null;
	}
}
