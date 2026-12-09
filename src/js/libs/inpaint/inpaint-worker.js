/**
 * Inpainting worker, runs object removal off the main thread.
 *
 * Message in:  {id, data: Uint8ClampedArray, mask: Uint8Array, width, height}
 * Message out: {id, progress: 0..1} while working, then {id, data: Uint8ClampedArray} or {id, error: string}
 */
import {inpaint} from './inpaint-core.js';

self.onmessage = function (event) {
	var msg = event.data;
	var last_progress = 0;
	try {
		var result = inpaint(msg.data, msg.mask, msg.width, msg.height, function (value) {
			//limit message count
			if (value - last_progress >= 0.02 || value >= 1) {
				last_progress = value;
				self.postMessage({id: msg.id, progress: value});
			}
		});
		self.postMessage({id: msg.id, data: result}, [result.buffer]);
	}
	catch (error) {
		self.postMessage({id: msg.id, error: error.message || String(error)});
	}
};
