/*
 * AI features: background removal and upscaling. Models run in a worker on this computer (ai-worker.js), images are
 * never sent anywhere. Worker, its runtime and models are loaded on first use.
 */

import models from './models.js';
import config from './../../config.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Helper_class from './../helpers.js';
import { create_canvas, get_source_size } from './../layer-image.js';

//worker with loaded model is kept for next use this long, then memory is freed
const KEEP_WORKER_TIME = 2 * 60 * 1000;
//subject is not found, if nothing is more probable (0-255)
const MIN_SUBJECT = 128;

var Helper = new Helper_class();
var worker = null;
var close_timer = null;
var running = false;

/**
 * error of task stopped by user, see run_with_progress()
 */
export class Canceled_error extends Error {}

/**
 * returns model from models.js, with changes from config.ai_models
 *
 * @param {string} name
 * @returns {object}
 */
export function get_model(name) {
	var model = Object.assign({}, models[name], (config.ai_models || {})[name]);
	model.url = new URL(model.url, document.baseURI).href;
	return model;
}

/**
 * true if user must be asked before model is downloaded from other website
 *
 * @param {string} name
 * @returns {Promise<boolean>}
 */
export async function needs_download(name) {
	var model = get_model(name);
	if (model.host == null) {
		return false;
	}
	try {
		return await window.caches.match(model.url) == null;
	}
	catch (error) {
		//no cache on pages without https
		return true;
	}
}

function close_worker() {
	clearTimeout(close_timer);
	if (worker != null) {
		worker.terminate();
		worker = null;
	}
}

/**
 * runs one task in worker
 *
 * @param {object} message see ai-worker.js
 * @param {object} options
 * @param {function} [options.on_progress] function({stage, value, cpu})
 * @param {function} [options.on_tile]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<object>} last message of worker
 */
function run_task(message, options) {
	if (running) {
		return Promise.reject(new Error('Please wait, previous task is still running.'));
	}
	running = true;
	clearTimeout(close_timer);
	return new Promise(function (resolve, reject) {
		if (worker == null) {
			worker = new Worker(new URL('./ai-worker.js', import.meta.url));
		}
		var finish = function (callback, value, keep_worker) {
			running = false;
			if (options.signal) {
				options.signal.removeEventListener('abort', on_abort);
			}
			if (keep_worker) {
				close_timer = setTimeout(close_worker, KEEP_WORKER_TIME);
			}
			else {
				close_worker();
			}
			callback(value);
		};
		var on_abort = function () {
			finish(reject, new Canceled_error('Canceled'), false);
		};
		if (options.signal) {
			if (options.signal.aborted) {
				return on_abort();
			}
			options.signal.addEventListener('abort', on_abort);
		}
		worker.onmessage = function (event) {
			var type = event.data.type;
			if (type == 'progress' && options.on_progress) {
				options.on_progress(event.data);
			}
			else if (type == 'tile') {
				options.on_tile(event.data);
			}
			else if (type == 'done') {
				finish(resolve, event.data, true);
			}
			else if (type == 'error') {
				finish(reject, new Error(event.data.message), false);
			}
		};
		worker.onerror = function (event) {
			event.preventDefault();
			finish(reject, new Error('AI worker error: ' + (event.message || 'unknown')), false);
		};
		worker.postMessage(message, [message.image.data.buffer]);
	});
}

/**
 * finds main subject of image
 *
 * @param {CanvasImageSource} source
 * @param {object} [options] on_progress, signal, see run_task()
 * @returns {Promise<HTMLCanvasElement|null>} layer mask (see layer-mask.js) of image size that shows only the subject,
 *     null if there is no clear subject
 */
export async function get_subject_mask(source, options) {
	var model = get_model('background');
	var size = get_source_size(source);

	//model always gets image of same size, proportions do not matter
	var input = create_canvas(model.input_size, model.input_size);
	var ctx = input.getContext('2d', { willReadFrequently: true });
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(0, 0, input.width, input.height);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, input.width, input.height);

	var result = await run_task({
		type: 'matte',
		model: model,
		image: ctx.getImageData(0, 0, input.width, input.height),
	}, options || {});
	if (result.max < MIN_SUBJECT) {
		return null;
	}

	var small = create_canvas(result.image.width, result.image.height);
	small.getContext('2d').putImageData(result.image, 0, 0);
	var mask = create_canvas(size.width, size.height);
	var mask_ctx = mask.getContext('2d');
	mask_ctx.imageSmoothingQuality = 'high';
	mask_ctx.drawImage(small, 0, 0, size.width, size.height);
	return mask;
}

/**
 * enlarges image and restores its details
 *
 * @param {CanvasImageSource} source
 * @param {int} scale 2 or 4
 * @param {object} [options] on_progress, signal, see run_task()
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function upscale_canvas(source, scale, options) {
	var size = get_source_size(source);
	var input = create_canvas(size.width, size.height);
	var ctx = input.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(source, 0, 0);

	var canvas = create_canvas(size.width * scale, size.height * scale);
	var canvas_ctx = canvas.getContext('2d', { willReadFrequently: true });
	await run_task({
		type: 'upscale',
		model: get_model('upscale'),
		image: ctx.getImageData(0, 0, size.width, size.height),
		scale: scale,
	}, Object.assign({}, options, {
		on_tile: (tile) => canvas_ctx.putImageData(tile.image, tile.x, tile.y),
	}));
	return canvas;
}

/**
 * Runs AI task and shows its progress with cancel button. Errors are shown to user.
 *
 * @param {string} title what is done, e.g. 'Upscaling'
 * @param {function} task async function({on_progress, signal})
 * @returns {Promise<*>} result of task, undefined if it failed or was canceled
 */
export async function run_with_progress(title, task) {
	if (running) {
		alertify.error('Please wait, previous task is still running.');
		return;
	}
	var controller = new AbortController();
	var content = document.createElement('div');
	content.className = 'ai_progress';
	var text = document.createElement('span');
	text.textContent = title + '...';
	var button = document.createElement('button');
	button.type = 'button';
	button.className = 'trn';
	button.textContent = 'Cancel';
	button.addEventListener('click', () => controller.abort());
	content.append(text, button);

	config.background_tasks++;
	var finished = false;
	var notification = alertify.message(content, 0);
	//click closes other messages, but this one is needed until the end
	notification.ondismiss = () => finished;
	try {
		return await task({
			signal: controller.signal,
			on_progress: function (progress) {
				var percent = Math.round(progress.value * 100) + '%';
				if (progress.stage == 'download') {
					text.textContent = 'Downloading AI model... ' + percent;
				}
				else if (progress.stage == 'run' && progress.value > 0) {
					text.textContent = title + '... ' + percent;
				}
				else {
					text.textContent = title + '...';
				}
				if (progress.cpu) {
					text.textContent += ' (without GPU, can take a few minutes)';
				}
			},
		});
	}
	catch (error) {
		if (!(error instanceof Canceled_error)) {
			console.warn(error);
			alertify.error(Helper.escapeHtml(error.message));
		}
	}
	finally {
		finished = true;
		config.background_tasks--;
		notification.dismiss();
	}
}
