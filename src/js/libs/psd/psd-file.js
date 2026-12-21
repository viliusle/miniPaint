/*
 * Reads and writes PSD files in worker (psd-worker.js), so page does not freeze. Worker ends after each file, this also
 * frees its memory.
 */

import { create_canvas } from './../layer-image.js';

/**
 * starts worker for one file
 *
 * @param {function} on_message function(message) for messages before the last one
 * @returns {{worker: Worker, result: Promise<object>}} result is the last message
 */
function start_worker(on_message) {
	var worker = new Worker(new URL('./psd-worker.js', import.meta.url));
	var result = new Promise((resolve, reject) => {
		worker.onmessage = (event) => {
			if (event.data.type == 'error') {
				reject(new Error(event.data.message));
			}
			else if (event.data.type == 'done') {
				resolve(event.data);
			}
			else {
				try {
					on_message(event.data);
				}
				catch (error) {
					reject(error);
				}
			}
		};
		worker.onerror = (event) => {
			reject(new Error(event.message || 'PSD worker could not be loaded.'));
		};
	});
	return { worker: worker, result: result.finally(() => worker.terminate()) };
}

/**
 * @param {ArrayBuffer} buffer PSD or PSB file, can not be used after this
 * @returns {Promise<{psd: object, images: Map<string, HTMLCanvasElement>}>} keys of images are id + target, see worker
 */
export async function read_psd_file(buffer) {
	var psd = null;
	var images = new Map();
	var { worker, result } = start_worker((message) => {
		if (message.type == 'document') {
			psd = message.psd;
		}
		else {
			var { width, height, data } = message.image;
			var canvas = create_canvas(width, height);
			canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
			images.set(message.id + message.target, canvas);
		}
	});
	worker.postMessage({ type: 'read', buffer: buffer }, [buffer]);
	await result;
	return { psd: psd, images: images };
}

/**
 * Writer of one file: add images with add_image(), then call write().
 */
export class Psd_writer_class {

	constructor() {
		Object.assign(this, start_worker(() => {}));
		//error is handled in write()
		this.result.catch(() => {});
	}

	/**
	 * @param {int} id layer.image_id, 0 for image of whole document
	 * @param {string} target 'layer', 'mask' (gray, value is red channel) or 'document'
	 * @param {ImageData} image can not be used after this
	 */
	add_image(id, target, image) {
		this.worker.postMessage({
			type: 'image',
			id: id,
			target: target,
			image: { width: image.width, height: image.height, data: image.data },
		}, [image.data.buffer]);
	}

	/**
	 * @param {object} psd without images
	 * @returns {Promise<Blob>}
	 */
	async write(psd) {
		this.worker.postMessage({ type: 'write', psd: psd });
		var { buffer } = await this.result;
		return new Blob([buffer], { type: 'image/vnd.adobe.photoshop' });
	}

	cancel() {
		this.worker.terminate();
	}
}
