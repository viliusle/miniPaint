/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from './../../config.js';
import Tools_translate_class from './../../modules/tools/translate.js';

/**
 * Notice on start after crash and in File > Recover Unsaved Work: documents that were not saved can be restored, see core/base-autosave.js. It does not block the app,
 * if it is closed, same documents are still in the menu.
 */
class GUI_recovery_class {

	constructor() {
		this.Tools_translate = new Tools_translate_class();
		this.element = null;
		this.preview_urls = [];
	}

	/**
	 * @param {object[]} records see libs/document-store.js
	 * @param {object} handlers on_restore(record), on_discard(record)
	 */
	show(records, handlers) {
		this.hide();

		this.element = document.createElement('div');
		this.element.id = 'recovery_notice';
		this.element.className = 'recovery_notice';
		this.element.innerHTML = `
			<div class="recovery_head">
				<span class="trn">Unsaved work was found</span>
				<button type="button" class="recovery_close trn" title="Decide later">×</button>
			</div>
			<div class="recovery_list"></div>
		`;
		this.element.querySelector('.recovery_close').addEventListener('click', () => this.hide());
		var list = this.element.querySelector('.recovery_list');
		for (var record of records) {
			list.appendChild(this.create_row(record, handlers));
		}
		document.body.appendChild(this.element);
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, this.element);
		}
	}

	create_row(record, handlers) {
		var row = document.createElement('div');
		row.className = 'recovery_row';
		row.innerHTML = `
			<div class="recovery_preview"></div>
			<div class="recovery_info">
				<div class="recovery_name"><span class="trn">Untitled</span></div>
				<div class="recovery_time"></div>
			</div>
			<button type="button" class="recovery_restore trn">Restore</button>
			<button type="button" class="recovery_discard trn">Discard</button>
		`;
		if (record.preview != null) {
			var image = document.createElement('img');
			image.alt = '';
			image.src = URL.createObjectURL(record.preview);
			this.preview_urls.push(image.src);
			row.querySelector('.recovery_preview').appendChild(image);
		}
		if (record.name != null) {
			//name of file, can have any characters
			row.querySelector('.recovery_name').textContent = record.name;
		}
		row.querySelector('.recovery_time').textContent = new Date(record.time).toLocaleString();

		row.querySelector('.recovery_restore').addEventListener('click', () => {
			//tab has one document, other ones are still in the menu
			this.hide();
			handlers.on_restore(record);
		});
		row.querySelector('.recovery_discard').addEventListener('click', () => {
			row.remove();
			if (this.element?.querySelector('.recovery_row') == null) {
				this.hide();
			}
			handlers.on_discard(record);
		});
		return row;
	}

	hide() {
		this.element?.remove();
		this.element = null;
		this.preview_urls.forEach((url) => URL.revokeObjectURL(url));
		this.preview_urls = [];
	}

}

export default GUI_recovery_class;
