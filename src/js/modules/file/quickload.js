import app from './../../app.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import { quicksave_writer } from './../../libs/document-store.js';

/** 
 * manages files / quick-load
 * 
 * @author ViliusL
 */
class File_quickload_class {

	async quickload() {
		try {
			//saving can be still running
			await quicksave_writer.queue;
			if (await app.FileOpen.load_stored_document(quicksave_writer.id, null, 'quick_load', 'Quick Load') != null) {
				return;
			}
			//saved by older version
			var json = localStorage.getItem('quicksave_data');
			if (json == '' || json == null) {
				alertify.warning('There is no quick save yet.');
				return;
			}
			await app.FileOpen.load_json(json);
		}
		catch (error) {
			console.warn(error);
			alertify.error('Quick save could not be loaded.');
		}
	}

}

export default File_quickload_class;
