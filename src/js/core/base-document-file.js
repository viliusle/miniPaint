/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Dialog_class from './../libs/popup.js';
import Helper_class from './../libs/helpers.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';
import filesaver from './../../../node_modules/file-saver/dist/FileSaver.min.js';
import {
	get_type_info, get_file_type, can_pick_files, pick_save_file, ask_write_permission, write_file,
	remove_extension,
} from './../libs/file-access.js';

var instance = null;

//history steps that do not change what is saved
const IGNORED_ACTIONS = ['activate_tool', 'select_layer', 'select_next_layer', 'select_previous_layer',
	'set_selection_mask', 'set_selection', 'reset_selection'];

/**
 * File of current document (app.DocumentFile): "Save" (Ctrl+S) writes to it, page title shows its name.
 *
 * "file" is null for new document, or object:
 * - handle (FileSystemFileHandle|null): access to file on disk, null if there is no access (browser without this
 *   feature, file from URL)
 * - name, type: "photo.jpg", "JPG" (see libs/file-access.js)
 * - last_modified: time of file on disk when it was opened or saved
 * - saved_action: last history step that is in the file, to know if document has unsaved changes
 * - lost: names of features that were lost on open
 * - accepted: what user already agreed to lose in this file, not asked again
 * - quality, keep_transparency: settings for images
 */
class Base_document_file_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.file = null;
		this.saving = false;
		this.default_title = document.title;
	}

	/**
	 * @param {string} name file name with extension
	 * @param {object} settings other values of file
	 * @returns {object|null} null if document can not be saved to file of this type
	 */
	create_file(name, settings = {}) {
		if (/\.psb$/i.test(name)) {
			//PSB can be opened, but is saved only as PSD
			name = name.replace(/\.psb$/i, '.psd');
			settings = Object.assign({}, settings, { handle: null });
		}
		var type = get_file_type(name);
		if (type == null) {
			return null;
		}
		return Object.assign({
			handle: null,
			name: name,
			type: type,
			last_modified: null,
			saved_action: null,
			lost: [],
			accepted: new Set(),
			quality: type == 'AVIF' ? 60 : 90,
			keep_transparency: true,
			shown_warnings: '',
		}, settings);
	}

	/**
	 * to change file together with document use Set_document_file_action
	 *
	 * @param {object|null} file
	 */
	set_file(file) {
		this.file = file;
		this.update_title();
	}

	/**
	 * @param {object|null} file
	 * @param {object|null} action content of file is document after this history step, current one by default
	 */
	mark_saved(file, action = this.get_last_change()) {
		if (file != null) {
			file.saved_action = action;
		}
		this.update_title();
		//copy is not needed anymore
		app.Autosave.schedule(0);
	}

	/**
	 * @returns {object|null} last history step that changed document
	 */
	get_last_change() {
		var history = app.State.action_history;
		for (var i = app.State.action_history_index - 1; i >= 0; i--) {
			if (!IGNORED_ACTIONS.includes(history[i].action_id)) {
				return history[i];
			}
		}
		return null;
	}

	/**
	 * @returns {boolean} false only if everything is in the file
	 */
	has_unsaved_changes() {
		if (this.file == null || this.saving) {
			return true;
		}
		var action = this.get_last_change();
		return action == null || action !== this.file.saved_action;
	}

	/**
	 * @returns {boolean} true if something would be lost on exit, false also if document is empty
	 */
	has_unsaved_work() {
		return this.has_unsaved_changes() && (config.layers.length > 1 || !app.Layers.is_layer_empty(config.layer.id));
	}

	update_title() {
		var title = this.default_title;
		if (this.file != null) {
			title = (this.has_unsaved_changes() ? '* ' : '') + this.file.name + ' - miniPaint';
		}
		if (document.title != title) {
			document.title = title;
		}
	}

	/**
	 * saves to the same file. Asks where to save if there is no file yet. If miniPaint is embedded in other page that
	 * wants to get the image (app.Embed.on_save), it is sent there.
	 */
	async save() {
		if (this.saving || document.querySelector('#popups .popup') != null) {
			return;
		}
		if (app.Embed.on_save != null) {
			await this.save_to_page(app.Embed.on_save);
			return;
		}
		var file = this.file;
		if (file == null || (file.handle == null && can_pick_files())) {
			app.FileSave.save();
			return;
		}

		var is_missing = false;
		this.saving = true;
		try {
			var is_changed = false;
			if (file.handle != null) {
				is_changed = (await file.handle.getFile()).lastModified != file.last_modified;
			}
			if (!await this.confirm_save(file, is_changed) || this.file !== file) {
				return;
			}
			if (file.handle != null && !await ask_write_permission(file.handle)) {
				alertify.error('Browser does not allow to change this file. Use "Save as" to save to other file.');
				return;
			}
			await this.write(file);
		}
		catch (error) {
			is_missing = error.name == 'NotFoundError';
			this.show_error(error);
		}
		finally {
			this.saving = false;
			this.update_title();
		}
		if (is_missing) {
			app.FileSave.save();
		}
	}

	/**
	 * gives image to page that shows miniPaint in iframe
	 *
	 * @param {function} on_save see core/base-embed.js
	 */
	async save_to_page(on_save) {
		var old_file = this.file;
		var file = old_file || this.create_file('image.png');
		var action = this.get_last_change();
		var name = file.name;
		var image_file = file;
		if (get_type_info(file.type).layers) {
			name = remove_extension(name) + '.png';
			image_file = this.create_file(name);
		}

		this.saving = true;
		try {
			await this.show_progress(async () => {
				var { blob } = await this.encode(image_file);
				await on_save({ blob, name });
			});
			if (this.file === old_file) {
				this.set_file(file);
			}
			this.mark_saved(file, action);
			this.show_saved(name);
		}
		catch (error) {
			//can be anything, it comes from other page
			this.show_error(new Error(error?.message || String(error), { cause: error }));
		}
		finally {
			this.saving = false;
			this.update_title();
		}
	}

	/**
	 * saves document with layers to new file, later "Save" uses it. Must be called right after user action.
	 *
	 * @param {string} type JSON or PSD
	 * @param {string} name file name
	 * @param {Promise|null} encoded result of encode(), if it is already created from current document
	 */
	async save_as(type, name, encoded = null) {
		if (this.saving) {
			return;
		}
		if (get_file_type(name) != type) {
			name += get_type_info(type).extensions[0];
		}
		var action = this.get_last_change();

		this.saving = true;
		try {
			var handle = null;
			if (can_pick_files()) {
				var types = app.FileSave.LAYERED_TYPES;
				handle = await pick_save_file(name, [type, ...types.filter((item) => item != type)]);
				if (handle === false) {
					//canceled
					return;
				}
				if (handle != null) {
					name = handle.name;
					var picked_type = get_file_type(name);
					if (types.includes(picked_type) && picked_type != type) {
						//user selected other type in browser dialog
						type = picked_type;
						encoded = null;
					}
				}
			}
			if (encoded == null) {
				action = this.get_last_change();
			}
			var file = Object.assign(this.create_file('file' + get_type_info(type).extensions[0]), { handle, name });
			await this.write(file, encoded, action);
			this.set_file(file);
		}
		catch (error) {
			this.show_error(error);
		}
		finally {
			this.saving = false;
			this.update_title();
		}
	}

	/**
	 * shows message if saving is not finished soon
	 *
	 * @param {function} callback async function
	 * @returns {Promise} result of callback
	 */
	async show_progress(callback) {
		var notice = null;
		var timer = setTimeout(() => {
			notice = alertify.message('Saving file...', 0);
		}, 300);
		config.background_tasks++;
		try {
			return await callback();
		}
		finally {
			config.background_tasks--;
			clearTimeout(timer);
			if (notice != null) {
				notice.dismiss();
			}
		}
	}

	show_saved(name) {
		alertify.success('<span class="trn">Saved</span>: ' + this.Helper.escapeHtml(name));
	}

	/**
	 * creates content of file and writes it, or downloads it if there is no access to file
	 */
	async write(file, encoded = null, action = this.get_last_change()) {
		var warnings = await this.show_progress(async () => {
			var { blob, warnings } = await (encoded || this.encode(file));
			if (file.handle != null) {
				await write_file(file.handle, blob);
				file.last_modified = (await file.handle.getFile()).lastModified;
			}
			else {
				filesaver.saveAs(blob, file.name);
			}
			return warnings;
		});
		this.mark_saved(file, action);

		if (file.handle != null) {
			this.show_saved(file.name);
		}
		var warnings_text = (warnings || []).join(', ');
		if (warnings_text != '' && warnings_text != file.shown_warnings) {
			alertify.warning('PSD file does not support everything: ' + warnings_text
				+ '. Use JSON format to keep all data.', 15);
		}
		file.shown_warnings = warnings_text;
	}

	/**
	 * @param {object} file
	 * @returns {Promise<{blob: Blob, warnings: string[]}>}
	 */
	async encode(file) {
		if (file.type == 'JSON') {
			return { blob: new Blob([app.FileSave.export_as_json()], { type: 'application/json' }) };
		}
		if (file.type == 'PSD') {
			return await app.FileSave.encode_psd();
		}
		var canvas = this.render_document();
		if (!get_type_info(file.type).alpha || (config.TRANSPARENCY == false && !file.keep_transparency)) {
			var ctx = canvas.getContext('2d');
			ctx.globalCompositeOperation = 'destination-over';
			app.FileSave.fillCanvasBackground(ctx, '#ffffff', canvas.width, canvas.height);
		}
		return { blob: await app.FileSave.encode(canvas, file.type, file.quality / 100) };
	}

	render_document() {
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d');
		app.FileSave.disable_canvas_smooth(ctx);
		app.Layers.convert_layers_to_canvas(ctx, null, false);
		return canvas;
	}

	/**
	 * asks user if something would be lost in the file. Same thing is asked only once.
	 *
	 * @param {object} file
	 * @param {boolean} is_changed file was changed by other program
	 * @returns {Promise<boolean>} false if canceled
	 */
	async confirm_save(file, is_changed) {
		var type = get_type_info(file.type);
		var is_new = (name) => !file.accepted.has(name);
		var params = [{ title: 'File:', html: this.Helper.escapeHtml(file.name) }];
		var names = [];
		var add_note = (name, text) => {
			names.push(name);
			params.push({ title: '', html: '<span class="trn">' + text + '</span>' });
		};

		if (is_changed) {
			add_note('changed', 'File was changed by another program, these changes will be lost.');
		}
		if (file.lost.length > 0 && is_new('lost')) {
			add_note('lost', 'This file has parts that could not be opened exactly, originals will be lost: '
				+ file.lost.join(', ') + '.');
		}
		if (!type.layers) {
			if (is_new('layers') && this.has_layer_data()) {
				add_note('layers', 'This file type can not keep layers, they will be merged in the file. Use "Save as" to keep them.');
			}
			if (is_new('exif') && config.layers.some((layer) => Object.keys(layer._exif?.exif || {}).length > 0)) {
				add_note('exif', 'Photo information (EXIF) will be removed from the file.');
			}
			if (is_new('transparency') && type.alpha && config.TRANSPARENCY == false && this.has_transparency()) {
				//document is shown on white background
				names.push('transparency');
				params.push({ name: 'keep_transparency', title: 'Keep transparency:', value: file.keep_transparency });
			}
			if (is_new('quality') && type.lossy) {
				names.push('quality');
				params.push({ name: 'quality', title: 'Quality:', value: file.quality, range: [1, 100] });
			}
		}
		if (names.length == 0) {
			return true;
		}

		var response = await new Promise((resolve) => {
			this.POP.show({
				title: 'Save',
				params: params,
				on_finish: resolve,
				on_close: () => resolve(null),
			});
		});
		if (response == null) {
			return false;
		}
		for (var name of names) {
			if (name != 'changed') {
				file.accepted.add(name);
			}
		}
		if (response.quality != undefined) {
			file.quality = response.quality;
		}
		if (response.keep_transparency != undefined) {
			file.keep_transparency = response.keep_transparency;
		}
		return true;
	}

	/**
	 * @returns {boolean} true if document is more than 1 simple image
	 */
	has_layer_data() {
		var layers = config.layers.filter((layer) => layer.type != null);
		return layers.length > 1 || layers.some((layer) => layer.type != 'image' || layer.mask != null
			|| layer.filters.length > 0 || layer.styles != null);
	}

	has_transparency() {
		var canvas = this.render_document();
		var ctx = canvas.getContext('2d');
		var step = 512;
		for (var y = 0; y < canvas.height; y += step) {
			var data = ctx.getImageData(0, y, canvas.width, Math.min(step, canvas.height - y)).data;
			for (var i = 3; i < data.length; i += 4) {
				if (data[i] != 255) {
					return true;
				}
			}
		}
		return false;
	}

	show_error(error) {
		console.warn(error);
		if (error.name == 'NotFoundError') {
			alertify.error('File was moved or deleted.');
			return;
		}
		alertify.error('File could not be saved. ' + this.Helper.escapeHtml(String(error.message)));
	}

}

export default Base_document_file_class;
