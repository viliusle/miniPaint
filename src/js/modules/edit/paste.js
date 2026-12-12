import app from './../../app.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

class Edit_paste_class {

	async paste() {
		if (!await app.FileOpen.paste_from_clipboard()) {
			alertify.error('Use Ctrl+V keyboard shortcut to paste from Clipboard.');
		}
	}
}

export default Edit_paste_class;
