/**
 * Inpainting worker, runs object removal and healing off the main thread.
 *
 * Message in:  {id, data: Uint8ClampedArray, mask: Uint8Array, width, height}, for removal optionally
 *              guess: Uint8ClampedArray, guess_scale (see inpaint-core.js), for healing also
 *              heal: true, source: Uint8ClampedArray|null (see heal-core.js)
 * Message out: {id, progress: 0..1} while working, then {id, data: Uint8ClampedArray} or {id, error: string}
 */
import {inpaint} from './inpaint-core.js';
import {heal} from './heal-core.js';

self.onmessage = function (event) {
	var msg = event.data;
	var last_progress = 0;
	var on_progress = function (value) {
		//limit message count
		if (value - last_progress >= 0.02 || value >= 1) {
			last_progress = value;
			self.postMessage({id: msg.id, progress: value});
		}
	};
	try {
		var result = msg.heal
			? heal(msg.data, msg.mask, msg.width, msg.height, msg.source, on_progress)
			: inpaint(msg.data, msg.mask, msg.width, msg.height, on_progress,
				msg.guess ? {data: msg.guess, scale: msg.guess_scale} : null);
		self.postMessage({id: msg.id, data: result}, [result.buffer]);
	}
	catch (error) {
		self.postMessage({id: msg.id, error: error.message || String(error)});
	}
};
