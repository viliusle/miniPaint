import app from './../../app.js';
import notify from './../../libs/notify.js';
import { quicksave_writer } from './../../libs/document-store.js';

/** 
 * manages files / quick-save
 * 
 * @author ViliusL
 */
class File_quicksave_class {

	async quicksave() {
		try {
			await app.DocumentFile.show_progress(
				() => quicksave_writer.write(app.FileSave.get_document_data())
			);
		}
		catch (error) {
			console.warn(error);
			if (error?.name == 'QuotaExceededError') {
				notify.error('There is not enough space in browser storage.');
			}
			else {
				notify.error('Document could not be saved in browser.');
			}
			return;
		}
		try {
			//older versions saved it here
			localStorage.removeItem('quicksave_data');
		}
		catch (error) {
			//no storage
		}
		notify.success('Saved');
	}

}

export default File_quicksave_class;
