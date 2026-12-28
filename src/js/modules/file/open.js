import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_gui_class from './../../core/base-gui.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import EXIF from './../../../../node_modules/exif-js/exif.js';
import Tools_settings_class from './../tools/settings.js';
import GUI_tools_class from "../../core/gui/gui-tools";
import { validate_parents } from './../../libs/layer-groups.js';
import { can_pick_files, pick_open_files } from './../../libs/file-access.js';
import { read_document } from './../../libs/document-store.js';
import {
	get_files, get_html_image, get_text_image, get_text_svg, read_directories,
} from './../../libs/data-transfer.js';
import semver_compare from './../../../../node_modules/semver-compare/';

var instance = null;

const PSD_EXTENSION = /\.(psd|psb)$/i;
const JSON_EXTENSION = /\.json$/i;
//some browsers give empty type for files from directories
const IMAGE_EXTENSION = /\.(png|jpe?g|jfif|webp|gif|avif|bmp|svg|ico|tiff?)$/i;

/**
 * @param {*} value id from file
 * @returns {number}
 */
function to_id(value) {
	var id = typeof value == 'number' || typeof value == 'string' ? Number(value) : NaN;
	if (!Number.isFinite(id)) {
		throw new Error('Wrong id in file: ' + String(value).slice(0, 50));
	}
	return id;
}

/**
 * makes ids of layers and filters numbers. Files can come from other websites (?image=), and ids are used in HTML.
 *
 * @param {object} json content of file, changed in place
 */
function validate_ids(json) {
	if (!Array.isArray(json.layers)) {
		throw new Error('Wrong file: layers are missing.');
	}
	for (var layer of json.layers) {
		layer.id = to_id(layer.id);
		if (layer.parent_id != null) {
			layer.parent_id = Number.isFinite(Number(layer.parent_id)) ? Number(layer.parent_id) : 0;
		}
		if (Array.isArray(layer.filters)) {
			layer.filters = layer.filters.map((filter) => Object.assign({}, filter, { id: to_id(filter.id) }));
		}
		else if (layer.filters != null) {
			layer.filters = [];
		}
	}
	if (json.info.layer_active != undefined && !Number.isFinite(Number(json.info.layer_active))) {
		delete json.info.layer_active;
	}
}

/** 
 * manages files / open
 * 
 * @author ViliusL
 */
class File_open_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.Helper = new Helper_class();
		this.Tools_settings = new Tools_settings_class();
		this.GUI_tools = new GUI_tools_class();

		//if something from this page is dragged
		this.is_internal_drag = false;
		this.drop_timer = null;

		this.events();

		this.maybe_file_open_url_handler();
	}

	events() {
		window.addEventListener('dragstart', () => {
			this.is_internal_drag = true;
		});
		for (var type of ['dragend', 'pointerdown']) {
			//"dragend" is missing if dragged element was removed
			window.addEventListener(type, () => {
				this.is_internal_drag = false;
			}, true);
		}
		window.ondragover = (event) => {
			if (!this.is_external_drag(event)) {
				return;
			}
			event.preventDefault();
			var types = [...event.dataTransfer.types];
			var can_drop = !this.is_dialog_open() && (types.includes('Files') || types.includes('text/uri-list'));
			event.dataTransfer.dropEffect = can_drop ? 'copy' : 'none';
			this.show_drop_hint(can_drop);
		};
		window.ondrop = (event) => {
			this.show_drop_hint(false);
			if (!this.is_external_drag(event)) {
				return;
			}
			event.preventDefault();
			if (!this.is_dialog_open()) {
				this.open_handler(event);
			}
		};
		document.addEventListener('paste', (event) => {
			this.on_paste(event);
		}, false);
	}

	/**
	 * @param {DragEvent} event
	 * @returns {boolean} false if browser must do default action: text dropped to input, or drag started in this page
	 */
	is_external_drag(event) {
		var types = [...event.dataTransfer.types];
		if (types.includes('Files')) {
			return !this.is_internal_drag;
		}
		var is_input = event.target instanceof Element && this.Helper.is_input(event.target);
		return !this.is_internal_drag && !is_input;
	}

	is_dialog_open() {
		return document.querySelector('#popups .popup') != null;
	}

	/**
	 * shows that files can be dropped. Hides itself, because "dragleave" is not reliable.
	 *
	 * @param {boolean} visible
	 */
	show_drop_hint(visible) {
		clearTimeout(this.drop_timer);
		document.body.classList.toggle('drop_active', visible);
		if (visible) {
			this.drop_timer = setTimeout(() => this.show_drop_hint(false), 600);
		}
	}

	/**
	 * Ctrl+V: files (also PSD and JSON), image, address of image, SVG code
	 *
	 * @param {ClipboardEvent} event
	 */
	async on_paste(event) {
		var data = event.clipboardData;
		if (data == null || this.is_dialog_open()) {
			return;
		}
		var text = data.getData('text/plain');
		if (this.Helper.is_input(event.target)) {
			//image can be pasted also when number input of tool is focused, text belongs to input
			if (event.target.tagName == 'TEXTAREA' || event.target.isContentEditable || text != '' || data.files.length == 0) {
				return;
			}
		}

		var { items } = get_files(data);
		if (items.length > 0) {
			event.preventDefault();
			await this.open_pasted_files(items.map((item) => item.file));
			return;
		}
		if (await this.open_pasted_text(data.getData('text/html'), text, () => event.preventDefault())) {
			return;
		}
	}

	/**
	 * Edit > Paste. Browser can ask user for permission.
	 *
	 * @returns {Promise<boolean>} false if browser does not allow to read clipboard
	 */
	async paste_from_clipboard() {
		var files = [];
		var html = '';
		var text = '';
		try {
			for (var item of await navigator.clipboard.read()) {
				var type = item.types.find((type) => type.startsWith('image/'));
				if (type) {
					files.push(new File([await item.getType(type)], 'image.' + type.split('/')[1].split('+')[0], { type: type }));
					continue;
				}
				if (item.types.includes('text/html'))
					html = await (await item.getType('text/html')).text();
				if (item.types.includes('text/plain'))
					text = await (await item.getType('text/plain')).text();
			}
		}
		catch (error) {
			return false;
		}
		if (files.length > 0) {
			await this.open_pasted_files(files);
		}
		else if (!await this.open_pasted_text(html, text)) {
			alertify.error('There is no image in clipboard.');
		}
		return true;
	}

	/**
	 * @param {File[]} files
	 */
	async open_pasted_files(files) {
		await this.open_files(files.map((file) => ({
			file: file,
			//browsers use this name if clipboard has only pixels
			name: /^image\.(?!svg)\w+$/.test(file.name) ? 'Paste' : file.name,
		})), { is_document: false });
	}

	/**
	 * @param {string} html
	 * @param {string} text
	 * @param {function} on_found called before anything is loaded
	 * @returns {Promise<boolean>} false if there is no image
	 */
	async open_pasted_text(html, text, on_found = () => {}) {
		var svg = get_text_svg(text);
		var url = svg ? null : get_html_image(html) || get_text_image(text);
		if (svg == null && url == null) {
			return false;
		}
		on_found();
		if (svg != null) {
			await this.open_files([{ file: svg }], { is_document: false });
		}
		else {
			this.open_image_address(url);
		}
		return true;
	}

	/**
	 * @param {string} url normal or data URL
	 */
	open_image_address(url) {
		if (/^data:/i.test(url))
			this.file_open_data_url_handler(url);
		else
			this.file_open_url_handler({ url: url });
	}

	async open_file() {
		alertify.success('You can also drag and drop items into browser.');

		if (can_pick_files()) {
			//files opened this way can be saved back
			var handles = await pick_open_files();
			if (handles != null) {
				var items = [];
				try {
					for (var handle of handles) {
						items.push({ file: await handle.getFile(), handle: handle });
					}
				}
				catch (error) {
					console.warn(error);
					alertify.error('File could not be read.');
					return;
				}
				await this.open_files(items);
				return;
			}
		}

		document.getElementById("tmp").innerHTML = '';
		var a = document.createElement('input');
		a.setAttribute("id", "file_open");
		a.type = 'file';
		a.multiple = 'multiple';
		document.getElementById("tmp").appendChild(a);
		a.addEventListener('change', (e) => {
			this.open_handler(e);
		}, false);

		//force click
		a.click();
	}
	
	open_webcam(){
		var _this = this;
		var video = document.createElement('video');
		video.autoplay = true;
		video.style.maxWidth = '100%';
		var track = null;
		
		function handleSuccess(stream) {	
			track = stream.getTracks()[0];
			video.srcObject = stream;	
		}

		function handleError(error) {
			alertify.error('Sorry, cold not load getUserMedia() data: ' + error);
		}
		
		var settings = {
			title: 'Webcam',
			params: [
				{title: "Stream:", html: '<div id="webcam_container"></div>'},
			],
			on_load: function(params){
				document.getElementById('webcam_container').appendChild(video);
			},
			on_finish: function(params){
				//capture data
				var width = video.videoWidth;
				var height = video.videoHeight;
				
				var tmpCanvas = document.createElement('canvas');
				var tmpCanvasCtx = tmpCanvas.getContext("2d");
				tmpCanvas.width = width;
				tmpCanvas.height = height;
				tmpCanvasCtx.drawImage(video, 0, 0);
				
				//create requested layer
				_this.add_image_layer(tmpCanvas, "Webcam #" + _this.Base_layers.auto_increment,
					{ id: 'open_file_webcam', title: 'Open File Webcam' });
				
				//destroy
				if(track != null){
					track.stop();
				}
				video.pause();
				video.src = "";
				video.load();
			},
			on_cancel: function(params){
				if(track != null){
					track.stop();
				}
				video.pause();
				video.src = "";
				video.load();
			},
		};
		this.POP.show(settings);
		
		navigator.mediaDevices.getUserMedia({audio: false, video: true})
			.then(handleSuccess)
			.catch(handleError);
	}

	open_dir() {
		var _this = this;

		document.getElementById("tmp").innerHTML = '';
		var a = document.createElement('input');
		a.setAttribute("id", "file_open_dir");
		a.type = 'file';
		a.webkitdirectory = 'webkitdirectory';
		document.getElementById("tmp").appendChild(a);
		document.getElementById('file_open_dir').addEventListener('change', function (e) {
			_this.open_handler(e);
		}, false);

		//force click
		document.querySelector('#file_open_dir').click();
	}

	/**
	 * opens data URLs, like: "data:image/png;base64,xxxxxx"
	 * 
	 * data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVQYV2N89+7df0FBQQbG/////3///j0DAF9wCsg9spQfAAAAAElFTkSuQmCC
	 */
	open_data_url() {
		var _this = this;

		var settings = {
			title: 'Open data URL',
			params: [
				{name: "data", title: "Data URL:", type: "textarea", value: ""},
			],
			on_finish: function (params) {
				_this.file_open_data_url_handler(params.data);
			},
		};
		this.POP.show(settings);
	}

	file_open_data_url_handler(data) {
		var _this = this;
		if (data == '')
			return;

		var img = new Image();
		img.crossOrigin = "Anonymous";
		img.onload = function () {
			_this.add_image_layer(img, "Data URL", { id: 'open_file_data_url', title: 'Open File Data URL' });
		};
		img.onerror = function (ex) {
			alertify.error('Sorry, image could not be loaded. Try copy image and paste it.');
		};
		img.src = data;
	}

	open_url() {
		var _this = this;

		var settings = {
			title: 'Open URL',
			params: [
				{name: "url", title: "URL:", value: ""},
			],
			on_finish: function (params) {
				_this.file_open_url_handler(params);
			},
		};
		this.POP.show(settings);
	}

	/**
	 * opens files from <input type="file"> or drop
	 *
	 * @param {Event} e
	 */
	async open_handler(e) {
		if (e.dataTransfer) {
			//everything is read before first "await", later it is not available
			var { items, directories } = get_files(e.dataTransfer);
			if (items.length == 0 && directories.length == 0) {
				//image from other page
				var url = get_html_image(e.dataTransfer.getData('text/html'))
					|| (e.dataTransfer.getData('text/uri-list') || '').split('\n').map((line) => line.trim())
						.find((line) => /^(https?:|data:image\/)/i.test(line));
				if (url) {
					this.open_image_address(url);
				}
				return;
			}
			for (var item of items) {
				item.handle = await item.handle;
			}
			await this.open_files(items, { is_document: directories.length == 0 });
			if (directories.length > 0) {
				await this.open_directory_files(await read_directories(directories));
			}
			return;
		}

		var files = [...e.target.files];
		if (e.target.webkitdirectory) {
			await this.open_directory_files(files);
			return;
		}
		await this.open_files(files.map((file) => ({ file: file })));
	}

	/**
	 * opens only images, other files are skipped
	 *
	 * @param {File[]} files
	 */
	async open_directory_files(files) {
		files = files.filter((file) => this.is_image(file));
		if (files.length == 0) {
			alertify.error('No images found.');
			return;
		}
		await this.open_files(files.map((file) => ({ file: file })), { is_document: false });
	}

	/**
	 * opens files: PSD and JSON replace document, images are added as layers
	 *
	 * @param {Array<{file: File, handle: FileSystemFileHandle, name: string}>} items handle gives access to file on disk,
	 *   name is for layer
	 * @param {object} options is_document = false: image is only a layer, "Save" does not write to its file
	 */
	async open_files(items, options = {}) {
		//sort, first one is the lowest layer
		items = [...items].sort((a, b) => (a.file.name < b.file.name ? -1 : (a.file.name > b.file.name ? 1 : 0)));

		//these files replace document, so they are opened before images
		var is_layered = (file) => this.is_psd(file) || JSON_EXTENSION.test(file.name);
		var documents = items.filter((item) => is_layered(item.file));
		var images = items.filter((item) => !is_layered(item.file));
		if (documents.length > 1) {
			alertify.error('Only one PSD or JSON file can be opened at the same time.');
		}

		config.background_tasks++;
		var notice = null;
		var is_paused = false;
		try {
			if (documents.length > 0) {
				await this.open_document_file(documents[0]);
			}
			//several images opened to empty document: it gets size of the largest one
			var is_new = this.is_document_empty();
			if (images.length > 1) {
				//rendered once at the end: each render would draw all large images added so far
				this.Base_layers.pause_render();
				is_paused = true;
				var notice_content = document.createElement('div');
				var notice_title = document.createElement('span');
				notice_title.className = 'trn';
				notice_title.textContent = 'Opening images...';
				var notice_count = document.createElement('span');
				notice_content.append(notice_title, ' ', notice_count);
				notice = alertify.message(notice_content, 0);
			}
			for (var i = 0; i < images.length; i++) {
				var item = images[i];
				if (notice != null) {
					notice_count.textContent = (i + 1) + ' / ' + images.length;
				}
				if (!this.is_image(item.file)) {
					alertify.error('Wrong file type, must be image, PSD or JSON.');
					continue;
				}
				var is_document = options.is_document !== false && items.length == 1 && this.is_document_empty();
				await this.open_image_file(item, is_document, is_new);
			}
		}
		finally {
			if (is_paused) {
				this.Base_layers.resume_render();
			}
			if (notice != null) {
				notice.dismiss();
			}
			config.background_tasks--;
		}
	}

	/**
	 * opens PSD or JSON file
	 */
	async open_document_file({ file, handle }) {
		var document_file = app.DocumentFile.create_file(file.name, { handle: handle || null, last_modified: file.lastModified });
		try {
			var content = this.is_psd(file) ? await file.arrayBuffer() : await file.text();
		}
		catch (error) {
			console.warn(error);
			alertify.error('File could not be read.');
			return;
		}
		if (this.is_psd(file)) {
			await this.open_psd(content, document_file);
			return;
		}
		try {
			await this.load_json(content, document_file);
		}
		catch (error) {
			console.warn(error);
			alertify.error('JSON file could not be opened.');
		}
	}

	/**
	 * adds image as layer
	 *
	 * @param {object} item
	 * @param {boolean} is_document true if image is the whole document, then "Save" writes to its file
	 * @param {boolean} is_new true if document gets size of image
	 */
	async open_image_file({ file, handle, name }, is_document, is_new) {
		var url = await new Promise((resolve) => {
			var reader = new FileReader();
			reader.onload = () => resolve(reader.result);
			reader.onerror = () => resolve(null);
			reader.readAsDataURL(file);
		});
		var image = url == null ? null : await new Promise((resolve) => {
			var image = new Image();
			image.onload = () => resolve(image);
			image.onerror = () => resolve(null);
			image.src = url;
		});
		if (image == null) {
			alertify.error('Sorry, image could not be loaded.');
			return;
		}

		var document_file = null;
		if (is_document) {
			document_file = app.DocumentFile.create_file(file.name, { handle: handle || null, last_modified: file.lastModified });
		}
		await this.add_image_layer(image, name || file.name, {
			is_new: is_new,
			settings: { _exif: await this.extract_exif(file) },
			actions: document_file != null ? [new app.Actions.Set_document_file_action(document_file)] : [],
		});
		app.DocumentFile.mark_saved(document_file);
	}

	/**
	 * adds loaded image as layer. Empty document gets its size. Otherwise document is not changed: image is centered,
	 * larger one is scaled down to fit, and "Select" tool is activated, so it can be moved and resized.
	 *
	 * @param {HTMLImageElement|HTMLCanvasElement} image it is used directly, so it must not be changed later
	 * @param {string} name
	 * @param {object} options
	 *     id, title: history step
	 *     is_new: true if document gets size of image, default - if document is empty
	 *     settings: other properties of layer
	 *     actions: other actions of the same history step
	 */
	async add_image_layer(image, name, { id = 'open_image', title = 'Open Image', is_new = null, settings = {}, actions = [] } = {}) {
		var { width, height } = image;
		await app.GUI.finish_tool_changes();
		if (is_new == null) {
			is_new = this.is_document_empty();
		}
		var position = is_new ? { x: 0, y: 0, width, height } : app.GUI.GUI_object.get_fit_size(image, 1);

		await app.State.do_action(
			new app.Actions.Bundle_action(id, title, [
				new app.Actions.Insert_layer_action({
					name: name,
					type: 'image',
					link: image,
					...position,
					width_original: width,
					height_original: height,
					...settings,
				}),
				is_new ? new app.Actions.Autoresize_canvas_action(width, height, null, true, true)
					: new app.Actions.Activate_tool_action('select'),
				...actions,
			])
		);
	}

	/**
	 * @returns {boolean} true if opened image becomes whole document: canvas gets its size
	 */
	is_document_empty() {
		return config.layers.length == 1 && config.layers[0].type == null && this.Base_layers.is_layer_empty(config.layers[0].id)
			&& this.Tools_settings.get_setting('enable_autoresize') != false && !config.SIZE_LOCKED;
	}

	/**
	 * @param {File} file
	 * @returns {boolean}
	 */
	is_image(file) {
		return !this.is_psd(file) && (file.type.startsWith('image/') || (file.type == '' && IMAGE_EXTENSION.test(file.name)));
	}

	/**
	 * @param {File} file
	 * @returns {boolean} true if it is Photoshop file. Browsers also give it type "image/...".
	 */
	is_psd(file) {
		return PSD_EXTENSION.test(file.name) || /photoshop|[/.-]psd$/i.test(file.type);
	}

	/**
	 * opens Photoshop file (PSD, PSB), it replaces current document
	 *
	 * @param {ArrayBuffer} buffer
	 * @param {object|null} document_file where to save it later, see app.DocumentFile
	 */
	async open_psd(buffer, document_file = null) {
		var notice = alertify.message('Opening PSD file...', 0);
		config.background_tasks++;
		try {
			const { open_psd } = await import(/* webpackChunkName: "psd" */ './../../libs/psd/psd-open.js');
			const { document, warnings, lost } = await open_psd(buffer);
			if (document_file != null) {
				document_file.lost = lost;
			}
			await this.load_document(document, 'open_psd_file', 'Open PSD File', document_file);
			if (warnings.length > 0) {
				alertify.warning('Some parts of this PSD file can look different: ' + warnings.join(', ') + '.', 15);
			}
			return true;
		}
		catch (error) {
			console.warn(error);
			alertify.error('PSD file could not be opened. ' + this.Helper.escapeHtml(String(error.message)));
			return false;
		}
		finally {
			notice.dismiss();
			config.background_tasks--;
		}
	}

	/**
	 * opens sample document that shows main features (Help menu)
	 */
	async open_sample() {
		var json;
		try {
			var response = await window.fetch('images/sample.json');
			if (!response.ok)
				throw new Error(response.status);
			json = await response.json();
		}
		catch (error) {
			console.warn(error);
			alertify.error('Sorry, image could not be loaded.');
			return;
		}
		await this.load_json(json, app.DocumentFile.create_file('sample.json'));
	}

	/**
	 * check if url has url params, for example: https://viliusle.github.io/miniPaint/?image=http://i.imgur.com/ATda8Ae.jpg
	 */
	maybe_file_open_url_handler() {
		var _this = this;
		var url_params = this.Helper.get_url_parameters();

		if (url_params.image != undefined) {
			this.open_resource(url_params.image);
		}
	}

	/**
	 * includes provided resource (image or json)
	 *
	 * @param string resource_url
	 */
	open_resource(resource_url) {
		var _this = this;

		if(resource_url.toLowerCase().indexOf('.json') == resource_url.length - 5){
			//load json
			window.fetch(resource_url).then(function(response) {
				return response.json();
			}).then(function(json) {
				return _this.load_json(json, app.DocumentFile.create_file(_this.get_url_file_name(resource_url)));
			}).catch(function(ex) {
				alertify.error('Sorry, image could not be loaded.');
			});
		}
		else{
			//load image
			var data = {
				url: resource_url,
			};
			this.file_open_url_handler(data);
		}
	}

	//handler for open url. Example url: http://i.imgur.com/ATda8Ae.jpg
	file_open_url_handler(user_response) {
		var _this = this;
		var url = user_response.url;
		if (url == '')
			return;

		// Keep signed query strings and fragments out of the layer name.
		var layer_name = url.split(/[?#]/, 1)[0].replace(/^.*[\\\/]/, '') || 'Image';

		if (PSD_EXTENSION.test(url.replace(/[?#].*$/, ''))) {
			window.fetch(url).then(function(response) {
				if (!response.ok)
					throw new Error(response.status);
				return response.arrayBuffer();
			}).then(function(buffer) {
				return _this.open_psd(buffer, app.DocumentFile.create_file(_this.get_url_file_name(url)));
			}).catch(function(ex) {
				alertify.error('Sorry, image could not be loaded.');
			});
			return;
		}

		var img = new Image();
		img.crossOrigin = "Anonymous";
		img.onload = function () {
			_this.add_image_layer(img, layer_name, { id: 'open_file_url', title: 'Open File URL' });
		};
		img.onerror = function (ex) {
			alertify.error('Sorry, image could not be loaded. Try copy image and paste it.');
		};
		img.src = url;
	}

	/**
	 * @param {string} url
	 * @returns {string}
	 */
	get_url_file_name(url) {
		var name = url.replace(/[?#].*$/, '').replace(/^.*[\\\/]/, '');
		try {
			return decodeURIComponent(name);
		}
		catch (error) {
			return name;
		}
	}

	/**
	 * @param {string|object} data
	 * @param {object|null} document_file where to save it later, see app.DocumentFile
	 * @param {string} action_id
	 * @param {string} action_name
	 * @returns {Promise<boolean>} true if document was replaced
	 */
	async load_json(data, document_file = null, action_id = 'open_json_file', action_name = 'Open JSON File') {
		//older versions had boolean here, other websites can still use it
		document_file = document_file || null;
		var json;
		if(typeof data == 'string')
			json = JSON.parse(data);
		else
			json = data;
		if (json.info.version == undefined) {
			json.info.version = "3.0.0";
		}

		//migration
		if(semver_compare(json.info.version, '4.0.0') < 0) {
			//convert from v3 to v4
			for (var i in json.layers) {
				//layers data
				json.layers[i].id = (parseInt(i) + 1);
				json.layers[i].opacity = json.layers[i].opacity * 100 || 100;
				json.layers[i].type = "image";
				json.layers[i].width = json.info.width;
				json.layers[i].height = json.info.height;
				json.layers[i].visible = (json.layers[i].visible == true); //convert to boolean
				delete json.layers[i].title;
			}
			json.data = [];
			for (var i in json.image_data) {
				//image data
				var new_id = null;
				for (var j in json.layers) {
					if (json.layers[j].name == json.image_data[i].name) {
						new_id = json.layers[j].id;
					}
				}
				if (new_id == null)
					continue;
				json.data.push(
					{
						id: new_id,
						data: json.image_data[i].data,
					}
				);
			}
		}
		if(semver_compare(json.info.version, '4.5.0') < 0) {
			//migrate "rectangle", "circle" and "line" types to "shape"
			for (var i in json.layers) {
				var old_type = json.layers[i].type;

				if(old_type == 'line' && json.layers[i].params.type.value == "Arrow"){
					//migrate line (type=arrow) to arrow.
					json.layers[i].type = 'arrow';
					delete json.layers[i].params.type;
					json.layers[i].render_function = ["arrow", "render"];
				}
				if(old_type == 'rectangle' || old_type == 'circle'){
					//migrate params
					json.layers[i].params.border_size = json.layers[i].params.size;
					delete json.layers[i].params.size;

					if(json.layers[i].params.fill == true) {
						json.layers[i].params.border = false;
					}
					else{
						json.layers[i].params.border = true;
					}
					json.layers[i].params.border_color = json.layers[i].color;
					json.layers[i].params.fill_color = json.layers[i].color;

					json.layers[i].color = null;
				}
				if(old_type == 'circle'){
					//rename circle to ellipse
					json.layers[i].type = 'ellipse';
					json.layers[i].render_function = ["ellipse", "render"];
				}
			}
		}
		if(semver_compare(json.info.version, '4.8.0') < 0) {
			//migrate "borders" layer to rectangle
			for (var i in json.layers) {
				var old_type = json.layers[i].type;

				if(old_type == 'borders'){
					json.layers[i].type = 'rectangle';
					json.layers[i].name += ' (legacy)';
					json.layers[i].params = {
						radius: 0,
						fill: false,
						square: false,
						border_size: json.layers[i].params.size,
						border: true,
						border_color: json.layers[i].color,
						fill_color: "#000000",
					};
					json.layers[i].render_function = ["rectangle", "render"];
				}
			}
		}
		if(semver_compare(json.info.version, '4.11.0') < 0) {
			//migrate star and star24 objects
			for (var i in json.layers) {
				var old_type = json.layers[i].type;

				if(old_type == 'star' && typeof json.layers[i].params.corners == "undefined"){
					json.layers[i].params.corners = 5;
					json.layers[i].params.inner_radius = 40;
					json.layers[i].render_function = ["star", "render"];
				}
				else if(old_type == 'star24'){
					json.layers[i].type = 'star';
					json.layers[i].params.corners = 24;
					json.layers[i].params.inner_radius = 80;
					json.layers[i].render_function = ["star", "render"];
				}
			}
		}

		//Effects > Borders filter was removed, it becomes outside stroke style
		for (var i in json.layers) {
			var layer = json.layers[i];
			if (!Array.isArray(layer.filters)) {
				continue;
			}
			var borders = layer.filters.filter((filter) => filter.name == 'borders');
			if (borders.length == 0) {
				continue;
			}
			layer.filters = layer.filters.filter((filter) => filter.name != 'borders');
			var params = borders[borders.length - 1].params || {};
			if (layer.styles == null || layer.styles.stroke == null) {
				layer.styles = Object.assign({}, layer.styles, { stroke: {
					size: Math.max(0, parseInt(params.size) || 0),
					position: 'outside',
					color: params.color || '#000000',
					opacity: 100,
				} });
			}
		}

		return await this.load_document(json, action_id, action_name, document_file);
	}

	/**
	 * replaces current document with the one saved in browser, see libs/document-store.js
	 *
	 * @param {string} id
	 * @param {object|null} document_file
	 * @param {string} action_id
	 * @param {string} action_name
	 * @returns {Promise<object|null>} saved record, null if there is no such document
	 */
	async load_stored_document(id, document_file, action_id, action_name) {
		var saved = await read_document(id);
		if (saved == null) {
			return null;
		}
		var { record, blobs } = saved;
		var bitmaps = [];
		var decode = async (image_id) => {
			if (image_id == null) {
				return null;
			}
			var bitmap = await createImageBitmap(blobs.get(image_id));
			bitmaps.push(bitmap);
			return bitmap;
		};
		try {
			var json = JSON.parse(record.json);
			json.data = [];
			for (var item of record.images) {
				json.data.push({ id: item.id, data: await decode(item.data), mask: await decode(item.mask) });
			}
			//pixels are copied there
			if (!await this.load_json(json, document_file, action_id, action_name)) {
				//no-translate BEGIN
				throw new Error('Saved document could not be opened');
				//no-translate END
			}
		}
		finally {
			bitmaps.forEach((bitmap) => bitmap.close());
		}
		return record;
	}

	/**
	 * replaces current document
	 *
	 * @param {object} json content of JSON file of current version. Images and masks can also be canvases.
	 * @param {string} action_id
	 * @param {string} action_name
	 * @param {object|null} document_file where to save it later, see app.DocumentFile
	 * @returns {Promise<boolean>} true if document was replaced
	 */
	async load_document(json, action_id, action_name, document_file = null) {
		validate_ids(json);
		const actions = [];

		//reset zoom
		await this.Base_gui.GUI_preview.zoom(100); //reset zoom

		//set attributes
		actions.push(
			new app.Actions.Set_document_file_action(document_file),
			new app.Actions.Refresh_action_attributes_action('undo'),
			new app.Actions.Prepare_canvas_action('undo'),
			new app.Actions.Update_config_action({
				ZOOM: 1,
				WIDTH: parseInt(json.info.width),
				HEIGHT: parseInt(json.info.height),
				SIZE_LOCKED: true,
				user_fonts: json.user_fonts || {}
			}),
			new app.Actions.Reset_layers_action(),
			new app.Actions.Prepare_canvas_action('do'),
			new app.Actions.Refresh_action_attributes_action('do')
		);

		validate_parents(json.layers);
		var max_id_order = 0;
		for (var i in json.layers) {
			var value = json.layers[i];

			if(value.id > max_id_order)
				max_id_order = value.id;
			if(typeof value.order != 'undefined' && value.order > max_id_order)
				max_id_order = Math.ceil(value.order);

			if (value.type == 'image') {
				//add image data
				value.link = null;
				for (var j in json.data) {
					if (json.data[j].id == value.id) {
						value.data = json.data[j].data;
						//layer mask, data URL
						value.mask = json.data[j].mask || null;
					}
				}
			}
			else {
				//mask of adjustment, text, vector or group layer
				var image_data = (json.data || []).find((item) => item.id == value.id);
				value.mask = image_data ? image_data.mask : null;
			}
			actions.push(
				new app.Actions.Insert_layer_action(value, false)
			);
		}
		if (json.info.layer_active != undefined) {
			actions.push(
				new app.Actions.Select_layer_action(json.info.layer_active, true)
			);
		}
		if (json.info.guides != undefined) {
			config.guides = json.info.guides;
		}
		actions.push(
			new app.Actions.Set_object_property_action(this.Base_layers, 'auto_increment', max_id_order + 1),
			new app.Actions.Update_config_action({
				WIDTH: parseInt(json.info.width),
				HEIGHT: parseInt(json.info.height),
			}),
			new app.Actions.Prepare_canvas_action('do')
		);
		const result = await app.State.do_action(
			new app.Actions.Bundle_action(action_id, action_name, actions)
		);
		app.DocumentFile.mark_saved(document_file);
		return result.status == 'completed';
	}

	/**
	 * reads file information and exif data, saved as layer._exif
	 *
	 * @param {File} object
	 * @returns {Promise<{general: object, exif: object}>}
	 */
	async extract_exif(object) {
		var exif_data = {
			general: {},
			exif: {},
		};

		//exif data, only in JPEG
		try {
			var exif = EXIF.readFromBinaryFile(await object.arrayBuffer());
			if (exif) {
				delete exif.thumbnail;
				exif_data.exif = exif;
			}
		}
		catch (error) {
			console.warn(error);
		}

		//general
		if (object.name != undefined)
			exif_data.general.Name = object.name;
		if (object.size != undefined)
			exif_data.general.Size = this.Helper.number_format(object.size / 1000, 2) + ' KB';
		if (object.type != undefined)
			exif_data.general.Type = object.type;
		if (object.lastModified != undefined)
			exif_data.general['Last modified'] = this.Helper.format_time(object.lastModified);

		return exif_data;
	}

	search(){
		this.GUI_tools.activate_tool('media');
	}
}

export default File_open_class;

