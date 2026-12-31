import app from './../../app.js';
import notify from './../../libs/notify.js';

class Edit_paste_class {

	async paste() {
		if (!await app.FileOpen.paste_from_clipboard()) {
			notify.error('Use Ctrl+V keyboard shortcut to paste from Clipboard.');
		}
	}
}

export default Edit_paste_class;
