import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Image_resize_class from './../image/resize.js';
import Tools_translate_class from './../tools/translate.js';
import { MAX_CANVAS_SIZE } from './../image/size.js';
import { wait_font } from './../../tools/text.js';
import { Batch_window } from './../../libs/batch-window.js';
import { get_free_name, get_output_name, get_output_size, get_output_type } from './../../libs/batch.js';
import { can_pick_folder, get_file_type, get_type_info, has_file, pick_folder, write_new_file } from './../../libs/file-access.js';
import { copy_to_layer_canvas, create_canvas, get_source_size } from './../../libs/layer-image.js';
import { Zip_writer } from './../../libs/zip.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import filesaver from './../../../../node_modules/file-saver/dist/FileSaver.min.js';

const SAME_TYPE = 'Same as original';
const TYPES = ['PNG', 'JPG', 'WEBP', 'AVIF', 'TIFF'];
const RESIZE_MODES = {
	none: 'Do not resize',
	percent: 'Percent',
	fit: 'Fit into size',
};
const OUTPUT_FOLDER = 'Folder';
const OUTPUT_ZIP = 'ZIP file';
const ZIP_NAME = 'images.zip';
const NO_ACTION = '-1';
const FONT_TIMEOUT = 5000;

/**
 * File > Batch Process: plays recorded action on many files, resizes and converts them. Current document is not used and
 * does not change: actions, PSD and JSON files use other miniPaint in hidden iframe, see process_document().
 */
class File_batch_class {

	constructor() {
		this.POP = new Dialog_class();
		this.POP_progress = new Dialog_class();
		this.Helper = new Helper_class();
		this.Resize = new Image_resize_class();
		this.Tools_translate = new Tools_translate_class();
		this.files = [];
		this.last_params = {}; //until page is closed
		this.action = null; //selected recorded action
	}

	batch() {
		this.files = [];
		this.show_dialog();
	}

	/**
	 * shows settings, with files and values that are already selected
	 */
	show_dialog() {
		var last = this.last_params;
		var outputs = can_pick_folder() ? [OUTPUT_FOLDER, OUTPUT_ZIP] : [OUTPUT_ZIP];
		var type = last.type ?? SAME_TYPE;
		var actions = app.Recorder.actions.filter((action) => action.steps.length > 0
			&& action !== app.Recorder.recording?.action);

		this.POP.show({
			title: 'Batch Process',
			params: [
				{ title: 'Images:', html: '<button type="button" class="button trn" id="batch_select_files">Select Files</button>'
					+ '<button type="button" class="button trn" id="batch_select_folder">Select Folder</button>'
					+ ' <span id="batch_count">0</span>'
					+ '<input type="file" id="batch_files" accept="image/*,.psd,.psb,.json" multiple hidden />'
					+ '<input type="file" id="batch_folder" webkitdirectory hidden />' },
				{ name: 'action', title: 'Action:', type: 'select', values: [NO_ACTION, ...actions.keys()],
					titles: { [NO_ACTION]: 'None' }, value: actions.indexOf(this.action) },
				{ name: 'resize', title: 'Resize:', type: 'select', values: Object.keys(RESIZE_MODES), titles: RESIZE_MODES,
					value: last.resize ?? 'none' },
				{ name: 'percent', title: 'Percent:', value: this.get_number(last.percent, 50), placeholder: 50, comment: '%' },
				{ name: 'width', title: 'Width:', value: this.get_number(last.width, 1920), placeholder: 1920, comment: 'px' },
				{ name: 'height', title: 'Height:', value: this.get_number(last.height, 1920), placeholder: 1920, comment: 'px' },
				{ name: 'no_enlarge', title: 'Do not enlarge:', value: last.no_enlarge ?? true },
				{ name: 'type', title: 'Save as type:', type: 'select', values: [SAME_TYPE, ...TYPES],
					titles: { [SAME_TYPE]: SAME_TYPE }, value: type },
				{ name: 'quality', title: 'Quality:', value: last.quality ?? 90, range: [1, 100] },
				{ name: 'quality_avif', title: 'AVIF quality:', value: last.quality_avif ?? 60, range: [1, 100] },
				{ name: 'transparency', title: 'Keep transparency:', value: last.transparency ?? true },
				{ name: 'prefix', title: 'Name prefix:', value: this.Helper.escapeHtml(last.prefix ?? '') },
				{ name: 'suffix', title: 'Name suffix:', value: this.Helper.escapeHtml(last.suffix ?? '') },
				{ name: 'output', title: 'Save to:', values: outputs, value: last.output ?? outputs[0] },
				{ title: '', html: '<span class="trn">Original files are not changed. Photo information (EXIF) is not kept.</span>' },
			],
			on_load: (params, popup) => {
				for (let [button, input] of [['#batch_select_files', '#batch_files'], ['#batch_select_folder', '#batch_folder']]) {
					let element = popup.el.querySelector(input);
					popup.el.querySelector(button).addEventListener('click', () => element.click());
					element.addEventListener('change', () => {
						this.select_files([...element.files]);
						//same files can be selected again
						element.value = '';
					});
				}
				for (let option of popup.el.querySelectorAll('#pop_data_action option')) {
					if (option.value != NO_ACTION) {
						//name is written by user: not HTML, not translated
						option.textContent = actions[option.value].name;
						option.classList.remove('trn');
					}
				}
				this.update_dialog(params);
			},
			on_change: (params) => {
				if (params.type != type) {
					type = params.type;
					app.FileSave.set_dialog_quality(type == 'AVIF' ? 60 : 90);
				}
				this.update_dialog(params);
			},
			on_finish: (params) => {
				this.last_params = params;
				this.action = actions[params.action] ?? null;
				this.start(params);
			},
		});
	}

	/**
	 * number fields return NaN if they are empty
	 */
	get_number(value, default_value) {
		return value === undefined ? default_value : (isNaN(value) ? '' : value);
	}

	/**
	 * @param {File[]} files
	 */
	select_files(files) {
		var images = files.filter((file) => app.FileOpen.is_image(file) || app.FileOpen.is_psd(file)
			|| get_file_type(file.name) == 'JSON');
		if (files.length == 0) {
			return;
		}
		if (images.length == 0) {
			alertify.error('No images found.');
			return;
		}
		this.files = images;
		this.update_dialog(this.POP.get_params());
	}

	/**
	 * shows count of files, and only fields that are used
	 */
	update_dialog(params) {
		var el = this.POP.el;
		el.querySelector('#batch_count').textContent = this.files.length;
		//same number means different quality in AVIF, so files that stay AVIF have own field
		var same_types = params.type == SAME_TYPE ? this.files.map((file) => get_output_type(file, null)) : [];
		var lossy = params.type != SAME_TYPE ? get_type_info(params.type).lossy === true
			: same_types.length == 0 || same_types.some((type) => type != 'AVIF' && get_type_info(type).lossy);
		var alpha = params.type == SAME_TYPE || get_type_info(params.type).alpha === true;
		var visible = {
			percent: params.resize == 'percent',
			width: params.resize == 'fit',
			height: params.resize == 'fit',
			no_enlarge: params.resize == 'fit',
			quality: lossy,
			quality_avif: same_types.includes('AVIF'),
			transparency: alpha,
		};
		for (var name in visible) {
			el.querySelector('#popup-tr-' + name).style.display = visible[name] ? '' : 'none';
		}
	}

	/**
	 * @param {object} params
	 * @returns {string|null} what is wrong
	 */
	get_params_error(params) {
		if (params.resize == 'percent' && !(params.percent > 0)) {
			return 'Wrong dimensions';
		}
		if (params.resize == 'fit') {
			var sides = [params.width, params.height].filter((value) => !isNaN(value));
			if (sides.length == 0) {
				return 'Missing at least 1 size parameter.';
			}
			if (sides.some((value) => value < 1)) {
				return 'Wrong dimensions';
			}
		}
		return null;
	}

	/**
	 * checks settings, asks for folder and processes files
	 */
	async start(params) {
		//dialog is closed after this method returns, then it can be shown again
		var show_again = () => setTimeout(() => this.show_dialog(), 0);

		if (this.files.length == 0) {
			alertify.error('Select images first.');
			return;
		}
		var error = this.get_params_error(params);
		if (error != null) {
			alertify.error(error);
			show_again();
			return;
		}
		if (this.action != null && !await app.Recorder.confirm_models(this.action)) {
			show_again();
			return;
		}
		var folder = null;
		if (params.output == OUTPUT_FOLDER) {
			folder = await pick_folder();
			if (!folder) {
				if (folder === null) {
					alertify.error('Browser does not allow to save to this folder.');
				}
				show_again();
				return;
			}
		}
		await this.run(this.files, params, folder, this.action);
	}

	/**
	 * processes files one by one, so only one of them is in memory. File that fails does not stop other ones.
	 *
	 * @param {File[]} files
	 * @param {object} params
	 * @param {FileSystemDirectoryHandle|null} folder null: files are downloaded, several ones as ZIP
	 * @param {object|null} action recorded action, see app.Recorder
	 */
	async run(files, params, folder, action = null) {
		var job = { is_running: true, is_canceled: false, cancel: null, done: 0, old_size: 0, new_size: 0, errors: [] };
		var canceled = new Promise((resolve) => {
			job.cancel = () => {
				job.is_canceled = true;
				resolve(null);
			};
		});
		var batch_window = new Batch_window();
		var zip = folder == null && files.length > 1 ? new Zip_writer() : null;
		var used_names = new Set();
		var on_unload = (event) => {
			event.preventDefault();
			event.returnValue = '';
		};

		this.show_progress(job);
		window.addEventListener('beforeunload', on_unload);
		try {
			for (var i = 0; i < files.length && !job.is_canceled; i++) {
				var file = files[i];
				this.update_progress(i, files.length, file.name);
				try {
					//action can take long, it is not waited after cancel
					var result = await Promise.race([this.process_file(file, params, action, batch_window), canceled]);
					if (job.is_canceled) {
						break;
					}
					var { blob, name } = result;
					if (folder != null) {
						name = await get_free_name(name, (value) => has_file(folder, value));
						await write_new_file(folder, name, blob);
					}
					else {
						name = await get_free_name(name, (value) => used_names.has(value.toLowerCase()));
						if (zip != null) {
							await zip.add(name, blob);
						}
						else {
							filesaver.saveAs(blob, name);
						}
					}
					used_names.add(name.toLowerCase());
					job.done++;
					job.old_size += file.size;
					job.new_size += blob.size;
				}
				catch (error) {
					console.warn(error);
					job.errors.push({ name: file.name, message: error.message });
				}
			}
			if (zip != null && job.done > 0 && !job.is_canceled) {
				filesaver.saveAs(zip.finish(), ZIP_NAME);
			}
		}
		finally {
			job.is_running = false;
			batch_window.close();
			window.removeEventListener('beforeunload', on_unload);
		}

		if (job.is_canceled) {
			//files in folder stay there
			alertify.message('<span class="trn">Batch process was canceled. Saved files</span>: ' + (folder != null ? job.done : 0));
			return;
		}
		this.show_result(job);
	}

	/**
	 * @param {File} file
	 * @param {object} params
	 * @param {object|null} action
	 * @param {Batch_window} batch_window
	 * @returns {Promise<{blob: Blob, name: string}>}
	 */
	async process_file(file, params, action, batch_window) {
		var is_image = app.FileOpen.is_image(file);
		var canvas = is_image ? await this.read_image(file) : null;
		if (action != null || !is_image) {
			var frame = await batch_window.load();
			if (frame == null) {
				throw new Error('Actions, PSD and JSON files can not be processed: miniPaint could not be started in a frame.');
			}
			//models that user has agreed to download
			frame.AppConfig.ai_models = config.ai_models;
			var result = await frame.Layers.Base_gui.modules['file/batch'].process_document(file, canvas, action);
			if (result.error != undefined) {
				var step = result.step != null ? app.Recorder.get_step_title(action.steps, result.step) : null;
				throw new Error([step, this.Tools_translate.get_text(result.error)].filter(Boolean).join(' - '));
			}
			canvas = result.canvas;
		}
		var size = get_output_size(canvas.width, canvas.height, params);
		if (size.width > MAX_CANVAS_SIZE || size.height > MAX_CANVAS_SIZE) {
			throw new Error('Maximum width and height is 16384 pixels.');
		}
		if (size.width != canvas.width || size.height != canvas.height) {
			var resized = create_canvas(size.width, size.height);
			await this.Resize.resize_pixels(canvas, resized, { mode: 'Lanczos' });
			canvas = resized;
		}

		var type = get_output_type(file, params.type == SAME_TYPE ? null : params.type);
		if (!get_type_info(type).alpha || !params.transparency) {
			var ctx = canvas.getContext('2d');
			ctx.globalCompositeOperation = 'destination-over';
			app.FileSave.fillCanvasBackground(ctx, '#ffffff', canvas.width, canvas.height);
			ctx.globalCompositeOperation = 'source-over';
		}
		var quality = params.type == SAME_TYPE && type == 'AVIF' ? params.quality_avif : params.quality;
		return {
			blob: await app.FileSave.encode(canvas, type, quality / 100),
			name: get_output_name(file.name, type, params.prefix, params.suffix),
		};
	}

	/**
	 * Opens file as document, plays action and returns the result. It is called in hidden iframe (libs/batch-window.js),
	 * because current document is replaced. Values come from other window, "instanceof" does not work with them.
	 *
	 * @param {File} file
	 * @param {HTMLCanvasElement|null} image pixels of file, null if it is PSD or JSON
	 * @param {object|null} action
	 * @returns {Promise<{canvas: HTMLCanvasElement}|{error: string, step: int|null}>} step: index of failed step
	 */
	async process_document(file, image, action) {
		try {
			var error = await this.open_document(file, image);
			if (error != null) {
				return { error: error, step: null };
			}
			//previous document
			await app.State.free(Infinity, Infinity);

			if (action != null) {
				var is_played = await app.Recorder.play(app.Recorder.check_action(action), { is_confirmed: true });
				//also if other steps are done: result would be different from what user expects
				var [step_error] = app.Recorder.step_errors;
				if (!is_played || step_error != undefined) {
					return {
						error: this.get_plain_text(step_error?.message ?? 'Step failed.'),
						step: step_error?.index ?? null,
					};
				}
			}
			return { canvas: app.DocumentFile.render_document() };
		}
		finally {
			//only the last document stays in memory
			await app.State.free(Infinity, Infinity);
		}
	}

	/**
	 * @param {File} file
	 * @param {HTMLCanvasElement|null} image
	 * @returns {Promise<string|null>} error
	 */
	async open_document(file, image) {
		app.Recorder.last_error = null;
		if (image != null) {
			var { width, height } = image;
			await app.FileOpen.load_document({
				info: { width, height },
				layers: [{ id: 1, name: file.name, type: 'image', width, height, width_original: width, height_original: height }],
				data: [{ id: 1, data: image }],
			}, 'open_image', 'Open Image');
		}
		else if (app.FileOpen.is_psd(file)) {
			await app.FileOpen.open_psd(await file.arrayBuffer());
		}
		else {
			try {
				await app.FileOpen.load_json(await file.text());
			}
			catch (error) {
				console.warn(error);
				return 'JSON file could not be opened.';
			}
		}
		if (!app.State.can_undo()) {
			//history was empty: document was not replaced, there is still the previous one
			return this.get_plain_text(app.Recorder.last_error ?? 'File could not be read.');
		}
		if (get_file_type(file.name) == 'JSON' && app.Recorder.last_error != null) {
			//part of document is missing, e.g. broken image of layer
			return this.get_plain_text(app.Recorder.last_error);
		}
		if (image == null) {
			await this.wait_fonts();
		}
		return null;
	}

	/**
	 * waits for fonts of text layers. If font can not be loaded, other one is used, same as in opened document.
	 */
	async wait_fonts() {
		var texts = config.layers.filter((layer) => layer.type == 'text');
		if (texts.length == 0) {
			return;
		}
		//layers of old files are converted, and size of text is updated when it is drawn
		app.DocumentFile.render_document();
		var spans = texts.flatMap((layer) => Array.isArray(layer.data) ? layer.data.flat() : []);
		var families = new Set(spans.map((span) => span.meta?.family).filter(Boolean));
		await Promise.all([...families].map((family) => wait_font(family, FONT_TIMEOUT)));
		app.Layers.invalidate_render_cache();
		app.DocumentFile.render_document();
	}

	/**
	 * @param {string} html text of message, it can have tags
	 * @returns {string}
	 */
	get_plain_text(html) {
		return new DOMParser().parseFromString(html, 'text/html').body.textContent;
	}

	/**
	 * @param {File} file
	 * @returns {Promise<HTMLCanvasElement>} rotated as saved in EXIF
	 */
	async read_image(file) {
		var url = URL.createObjectURL(file);
		try {
			var image = new Image();
			var is_loaded = await new Promise((resolve) => {
				image.onload = () => resolve(true);
				image.onerror = () => resolve(false);
				image.src = url;
			});
			if (!is_loaded || get_source_size(image) == null) {
				throw new Error('Image could not be loaded.');
			}
			return copy_to_layer_canvas(image);
		}
		finally {
			URL.revokeObjectURL(url);
		}
	}

	/**
	 * shows progress, closing of this dialog cancels the job
	 */
	show_progress(job) {
		this.POP_progress.show({
			title: 'Batch Process',
			params: [
				{ title: '', html: '<div id="batch_status"><progress id="batch_progress" max="1" value="0"></progress>'
					+ '<div id="batch_file"></div></div>' },
			],
			on_load: (params, popup) => {
				popup.el.querySelector('[data-id="popup_ok"]').textContent = 'Cancel';
			},
			on_close: () => {
				if (job.is_running) {
					job.cancel();
				}
			},
		});
	}

	update_progress(index, count, name) {
		document.getElementById('batch_progress').value = index / count;
		document.getElementById('batch_file').textContent = (index + 1) + ' / ' + count + ' - ' + name;
	}

	/**
	 * replaces progress with result
	 */
	show_result(job) {
		var get_text = (text) => this.Tools_translate.get_text(text);
		var get_size = (size) => (size / 1024 / 1024).toFixed(2) + ' MB';
		var lines = [get_text('Saved files') + ': ' + job.done];
		if (job.done > 0) {
			lines.push(get_text('Size') + ': ' + get_size(job.old_size) + ' → ' + get_size(job.new_size));
		}
		if (job.errors.length > 0) {
			lines.push(get_text('Failed files') + ': ' + job.errors.length);
		}

		var status = document.getElementById('batch_status');
		status.replaceChildren(...lines.map((line) => {
			var element = document.createElement('div');
			element.textContent = line;
			return element;
		}));
		if (job.errors.length > 0) {
			var list = document.createElement('ul');
			list.id = 'batch_errors';
			for (var error of job.errors) {
				var item = document.createElement('li');
				item.textContent = error.name + ' - ' + get_text(error.message);
				list.append(item);
			}
			status.append(list);
		}
		var button = this.POP_progress.el.querySelector('[data-id="popup_ok"]');
		button.dataset.trnKey = 'Ok'; //text that is translated, if language changes
		button.textContent = get_text('Ok');
	}

}

export default File_batch_class;
