import app from './../../app.js';

/**
 * manages files / recover unsaved work, see core/base-autosave.js
 */
class File_recover_class {

	async recover() {
		await app.Autosave.show_documents();
	}

}

export default File_recover_class;
