/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 *
 * Documents saved in browser (IndexedDB): Quick Save and autosave.
 *
 * - "documents": {id, type, time, name, preview (Blob|null), json, images}
 *       json: same as JSON file, but without "data"
 *       images: [{id: layer id, data: image id|null, mask: image id|null}]
 * - "images": image id => Blob (PNG) of layer pixels or mask. Each image belongs to one document.
 *
 * Layer pixels and masks are never changed in place (see layer-image.js), so image that is already stored is not
 * encoded again.
 */

const DB_NAME = 'minipaint';
const DB_VERSION = 1;

var db_promise = null;

function open_db() {
	if (db_promise == null) {
		db_promise = new Promise((resolve, reject) => {
			//can throw, if storage is blocked
			var request = window.indexedDB.open(DB_NAME, DB_VERSION);
			request.onupgradeneeded = () => {
				request.result.createObjectStore('documents', { keyPath: 'id' });
				request.result.createObjectStore('images');
			};
			request.onsuccess = () => {
				var db = request.result;
				db.onclose = () => {
					db_promise = null;
				};
				db.onversionchange = () => {
					db.close();
					db_promise = null;
				};
				resolve(db);
			};
			request.onerror = () => reject(request.error);
		});
		db_promise.catch(() => {
			db_promise = null;
		});
	}
	return db_promise;
}

function get_result(request) {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/**
 * runs callback in one transaction: everything is saved, or nothing
 *
 * @param {string} mode readonly or readwrite
 * @param {function} callback async function(documents, images), can wait only for requests of these stores
 * @returns {Promise<*>} result of callback
 */
async function run_transaction(mode, callback) {
	var db = await open_db();
	var transaction = db.transaction(['documents', 'images'], mode);
	var finished = new Promise((resolve, reject) => {
		transaction.oncomplete = resolve;
		transaction.onabort = () => reject(transaction.error || new Error('Transaction was aborted'));
	});
	//error of callback is more exact
	finished.catch(() => {});
	try {
		var result = await callback(transaction.objectStore('documents'), transaction.objectStore('images'));
	}
	catch (error) {
		try {
			transaction.abort();
		}
		catch (abort_error) {
			//already aborted
		}
		throw error;
	}
	await finished;
	return result;
}

function get_image_ids(record) {
	return record.images.flatMap((item) => [item.data, item.mask]).filter((id) => id != null);
}

/**
 * @returns {string} unique id
 */
export function create_id() {
	//crypto.randomUUID() is only for secure pages
	return Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {string} type
 * @returns {Promise<object[]>} documents without images, newest first
 */
export async function list_documents(type) {
	var records = await run_transaction('readonly', (documents) => get_result(documents.getAll()));
	return records.filter((record) => record.type == type).sort((a, b) => b.time - a.time);
}

/**
 * @param {string} id
 * @returns {Promise<{record: object, blobs: Map<string, Blob>}|null>} null if there is no such document
 */
export async function read_document(id) {
	return run_transaction('readonly', async (documents, images) => {
		var record = await get_result(documents.get(id));
		if (record == null) {
			return null;
		}
		var ids = get_image_ids(record);
		var values = await Promise.all(ids.map((image_id) => get_result(images.get(image_id))));
		return { record: record, blobs: new Map(ids.map((image_id, i) => [image_id, values[i]])) };
	});
}

export async function delete_document(id) {
	await run_transaction('readwrite', async (documents, images) => {
		var record = await get_result(documents.get(id));
		if (record != null) {
			get_image_ids(record).forEach((image_id) => images.delete(image_id));
			documents.delete(id);
		}
	});
}

/**
 * @param {object} record
 * @param {Map<string, Blob>} blobs new images, other ones must be already stored
 * @returns {Promise<boolean>} false if other images are not there anymore (document was replaced by other tab)
 */
async function put_document(record, blobs) {
	return run_transaction('readwrite', async (documents, images) => {
		var old_record = await get_result(documents.get(record.id));
		var old_ids = old_record == null ? [] : get_image_ids(old_record);
		var ids = get_image_ids(record);
		if (ids.some((id) => !blobs.has(id) && !old_ids.includes(id))) {
			return false;
		}
		old_ids.filter((id) => !ids.includes(id)).forEach((id) => images.delete(id));
		blobs.forEach((blob, id) => images.put(blob, id));
		documents.put(record);
		return true;
	});
}

/**
 * @param {HTMLImageElement|HTMLCanvasElement} source
 * @param {int} width
 * @param {int} height
 * @returns {Promise<Blob>}
 */
async function encode_image(source, width, height) {
	var canvas = source;
	if (!(source instanceof HTMLCanvasElement) || source.width != width || source.height != height) {
		canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		canvas.getContext('2d').drawImage(source, 0, 0);
	}
	var blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
	if (blob == null) {
		throw new Error('Image could not be encoded');
	}
	return blob;
}

/**
 * Saves current state of document many times under same id, only changed images are encoded and written.
 */
export class Document_writer {
	/**
	 * @param {string} id
	 * @param {string} type used by list_documents()
	 */
	constructor(id, type) {
		this.id = id;
		this.type = type;
		this.known = new WeakMap(); //layer.link or mask => {id, width, height}
		this.stored = new Set(); //ids of images in last saved document
		this.has_document = false;
		this.queue = Promise.resolve(); //writes run one by one
	}

	/**
	 * @param {object} data result of FileSave.get_document_data(), can not be changed later
	 * @param {object} values other values of document: name, preview
	 * @returns {Promise}
	 */
	write(data, values = {}) {
		//now, because params of layers can be changed while images are encoded
		var json = JSON.stringify({ info: data.info, user_fonts: data.user_fonts, layers: data.layers });
		return this.run_queued(async () => {
			if (!await this.write_images(data.images, json, values)) {
				this.stored.clear();
				if (!await this.write_images(data.images, json, values)) {
					throw new Error('Document could not be stored');
				}
			}
		});
	}

	run_queued(callback) {
		var result = this.queue.then(callback);
		this.queue = result.catch(() => {});
		return result;
	}

	async write_images(images, json, values) {
		var blobs = new Map();
		var entries = new Map(); //source => {id, width, height}
		var add = async (source, width, height) => {
			if (source == null) {
				return null;
			}
			var entry = entries.get(source) || this.known.get(source);
			if (entry == undefined || entry.width != width || entry.height != height
				|| !(this.stored.has(entry.id) || blobs.has(entry.id))) {
				entry = { id: create_id(), width: width, height: height };
				blobs.set(entry.id, await encode_image(source, width, height));
			}
			entries.set(source, entry);
			return entry.id;
		};

		var record = Object.assign({ name: null, preview: null }, values, {
			id: this.id,
			type: this.type,
			time: Date.now(),
			json: json,
			images: [],
		});
		for (var item of images) {
			record.images.push({
				id: item.id,
				data: await add(item.link, item.width, item.height),
				mask: await add(item.mask, item.mask?.width, item.mask?.height),
			});
		}
		if (!await put_document(record, blobs)) {
			return false;
		}
		entries.forEach((entry, source) => this.known.set(source, entry));
		this.stored = new Set(get_image_ids(record));
		this.has_document = true;
		return true;
	}

	/**
	 * document was just loaded from the store: its images do not need to be saved again
	 *
	 * @param {object} record
	 * @param {object[]} images images of loaded document, see FileSave.get_document_data()
	 */
	adopt(record, images) {
		for (var item of images) {
			var saved = record.images.find((image) => image.id == item.id);
			if (saved?.data != null && item.link != null) {
				this.known.set(item.link, { id: saved.data, width: item.width, height: item.height });
			}
			if (saved?.mask != null && item.mask != null) {
				this.known.set(item.mask, { id: saved.mask, width: item.mask.width, height: item.mask.height });
			}
		}
		this.stored = new Set(get_image_ids(record));
		this.has_document = true;
	}

	/**
	 * deletes saved document
	 */
	clear() {
		return this.run_queued(async () => {
			if (this.has_document) {
				await delete_document(this.id);
				this.has_document = false;
				this.stored.clear();
			}
		});
	}
}

//File > Quick Save, Quick Load
export const quicksave_writer = new Document_writer('quicksave', 'quicksave');
