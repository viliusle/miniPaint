/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import { get_file_type, get_type_info, get_type_by_mime } from './../libs/file-access.js';
import { copy_to_layer_canvas, is_canvas_source, is_image_element } from './../libs/layer-image.js';

const LAYERED_NAME = { JSON: /\.json$/i, PSD: /\.(psd|psb)$/i };
//types that can be opened, but not saved
const OTHER_IMAGE_NAME = /\.(gif|bmp|svg|ico)$/i;

/**
 * API for pages that show miniPaint in iframe: iframe.contentWindow.miniPaint. Page must be on the same origin
 * (domain). See examples/open-edit-save.html
 *
 * - ready (Promise): resolved when app is loaded, other methods wait for it
 * - open(source, options): replaces document
 * - export(options): returns file as Blob
 * - save(): same as File > Save
 * - on_save (function|null): called with { blob, name } on File > Save (Ctrl+S) instead of saving to disk. Document is
 *   saved when returned promise is resolved, if it is rejected, user sees error message. blob is always an image: of the
 *   same type as opened one, or PNG. For other formats use export().
 *
 * Arguments come from other window, so "instanceof" does not work with them.
 */
//errors are for developer of the page
//no-translate BEGIN
class Base_embed_class {

	constructor() {
		this.on_save = null;
		this.ready = new Promise((resolve) => {
			this.set_ready = resolve;
		});
		this.last_open = Promise.resolve();
	}

	/**
	 * replaces current document
	 *
	 * @param {string|Blob|HTMLImageElement|HTMLCanvasElement|ImageBitmap|object} source address (relative to miniPaint),
	 *     file (image, JSON or PSD), image, or parsed JSON file
	 * @param {object} options name: file name, its extension is also the type of image that on_save() receives
	 * @returns {Promise} rejected if source can not be opened
	 */
	open(source, options = {}) {
		//one by one, each of them replaces the whole document
		var result = this.last_open.then(() => this.open_source(source, options));
		this.last_open = result.catch(() => {});
		return result;
	}

	async open_source(source, options) {
		await this.ready;
		var { content, name } = await this.read_source(source);
		name = String(options.name || name || 'image');

		var mime = content.type || '';
		var is_blob = this.is_blob(content);
		var is_image = is_canvas_source(content) || (is_blob && mime.startsWith('image/') && !mime.includes('photoshop'));
		var document_file = this.create_document_file(name, is_blob ? mime : '');

		if (!is_image && is_blob && (mime.includes('photoshop') || LAYERED_NAME.PSD.test(name))) {
			var buffer = await content.arrayBuffer();
			await app.GUI.finish_tool_changes();
			if (!await app.FileOpen.open_psd(buffer, document_file)) {
				throw this.create_error('PSD file could not be opened.');
			}
			return;
		}
		if (!is_image && (!is_blob || mime.includes('json') || LAYERED_NAME.JSON.test(name))) {
			//copy, because layers are changed while opening
			var json = JSON.parse(is_blob ? await content.text() : JSON.stringify(content));
			if (json == null || json.info == null || !Array.isArray(json.layers)) {
				throw this.create_error('Wrong source: it is not an image, and not a JSON file of miniPaint.');
			}
			await app.GUI.finish_tool_changes();
			await app.FileOpen.load_json(json, document_file);
			return;
		}

		var { data, width, height } = is_blob ? await this.read_image(content) : {
			data: content,
			width: content.width,
			height: content.height,
		};
		await app.GUI.finish_tool_changes();
		await app.FileOpen.load_document({
			info: { width, height },
			layers: [{
				id: 1,
				name: name,
				type: 'image',
				width: width,
				height: height,
				width_original: width,
				height_original: height,
			}],
			data: [{ id: 1, data: data }],
		}, 'open_image', 'Open Image', document_file);
	}

	/**
	 * @param {object} options
	 *     type: PNG (default), JPG, WEBP, AVIF, TIFF, JSON (all layers), PSD
	 *     quality: 1-100, for JPG, WEBP and AVIF
	 * @returns {Promise<Blob>}
	 */
	async export(options = {}) {
		await this.ready;
		var type = String(options.type || 'PNG').toUpperCase();
		if (type == 'JPEG') {
			type = 'JPG';
		}
		if (get_type_info(type) == undefined) {
			throw this.create_error('Unsupported type: ' + type);
		}
		var file = app.DocumentFile.create_file('image' + get_type_info(type).extensions[0]);
		if (options.quality != undefined) {
			if (!(options.quality >= 1 && options.quality <= 100)) {
				throw this.create_error('Quality must be from 1 to 100.');
			}
			file.quality = Number(options.quality);
		}

		await app.GUI.finish_tool_changes();
		return (await app.DocumentFile.encode(file)).blob;
	}

	/**
	 * same as File > Save, for button that is outside of miniPaint
	 */
	async save() {
		await this.ready;
		await app.GUI.finish_tool_changes();
		await app.DocumentFile.save();
	}

	/**
	 * @param {*} source see open()
	 * @returns {Promise<{content: Blob|HTMLCanvasElement|object, name: string|null}>}
	 */
	async read_source(source) {
		if (typeof source == 'string') {
			var response = await window.fetch(source);
			if (!response.ok) {
				throw this.create_error('File could not be loaded, status: ' + response.status);
			}
			return { content: await response.blob(), name: this.get_address_name(source) };
		}
		if (is_image_element(source)) {
			await source.decode();
			return { content: this.copy_pixels(source), name: this.get_address_name(source.src) };
		}
		if (is_canvas_source(source)) {
			return { content: this.copy_pixels(source), name: null };
		}
		if (source == null || typeof source != 'object') {
			throw this.create_error('Wrong source.');
		}
		return { content: source, name: this.is_blob(source) ? source.name : null };
	}

	/**
	 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} source
	 * @returns {HTMLCanvasElement}
	 */
	copy_pixels(source) {
		var canvas = copy_to_layer_canvas(source);
		//throws error for image of other website, otherwise document could be opened, but never saved
		canvas.getContext('2d').getImageData(0, 0, 1, 1);
		return canvas;
	}

	/**
	 * @param {Blob} blob
	 * @returns {Promise<{data: string, width: int, height: int}>} data: data URL
	 */
	async read_image(blob) {
		var data = await new Promise((resolve, reject) => {
			var reader = new FileReader();
			reader.onload = () => resolve(reader.result);
			reader.onerror = () => reject(reader.error);
			reader.readAsDataURL(blob);
		});
		return new Promise((resolve, reject) => {
			var image = new Image();
			image.onload = () => resolve({ data: data, width: image.width, height: image.height });
			image.onerror = () => reject(this.create_error('Image could not be loaded.'));
			image.src = data;
		});
	}

	/**
	 * @param {string} name
	 * @param {string} mime
	 * @returns {object} see app.DocumentFile
	 */
	create_document_file(name, mime) {
		if (get_file_type(name) == null && !LAYERED_NAME.PSD.test(name)) {
			var type = get_type_by_mime(mime) || 'PNG';
			name = name.replace(OTHER_IMAGE_NAME, '') + get_type_info(type).extensions[0];
		}
		return app.DocumentFile.create_file(name);
	}

	/**
	 * @param {string} url
	 * @returns {string|null}
	 */
	get_address_name(url) {
		return /^(data|blob):/i.test(url) ? null : app.FileOpen.get_url_file_name(url);
	}

	is_blob(value) {
		return ['[object Blob]', '[object File]'].includes(Object.prototype.toString.call(value));
	}

	/**
	 * @param {string} message for developer of the page
	 * @returns {Error}
	 */
	create_error(message) {
		return new Error('miniPaint: ' + message);
	}

}
//no-translate END

export default Base_embed_class;
