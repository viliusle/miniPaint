/**
 * Web Worker that runs ImageFilters functions (libs/imagefilters.js) on pixel data.
 *
 * Message: {id, name, args, width, height, buffer, keep_top, keep_rows}
 *   buffer - RGBA pixels of strip (width x height), transferred
 *   keep_top, keep_rows - rows of result to send back (strip may contain overlap rows for neighbour pixels)
 * Reply: {id, buffer, rect} with only kept rows and bounding box of changed pixels in them (or null),
 *   or {id, error}
 */
import ImageFilters from './../imagefilters.js';

/**
 * returns bounding box of pixels that differ in rows [top, top + rows), y relative to top, or null
 */
function get_changed_rect(before, after, width, top, rows) {
	var a = new Uint32Array(before.buffer, before.byteOffset, before.length >> 2);
	var b = new Uint32Array(after.buffer, after.byteOffset, after.length >> 2);
	var left = width, right = -1, first_row = -1, last_row = -1;
	for (var y = 0; y < rows; y++) {
		var row = (top + y) * width;
		var x = 0;
		while (x < width && a[row + x] === b[row + x]) x++;
		if (x == width)
			continue;
		if (first_row == -1) first_row = y;
		last_row = y;
		if (x < left) left = x;
		for (var x2 = width - 1; x2 > right && x2 >= x; x2--) {
			if (a[row + x2] !== b[row + x2]) {
				right = x2;
				break;
			}
		}
	}
	if (first_row == -1)
		return null;
	return { x: left, y: first_row, width: right - left + 1, height: last_row - first_row + 1 };
}

self.onmessage = function (event) {
	var message = event.data;
	try {
		var filter = ImageFilters[message.name];
		if (typeof filter != 'function') {
			throw new Error('Unknown filter: ' + message.name);
		}
		var source = new ImageData(new Uint8ClampedArray(message.buffer), message.width, message.height);
		var result = filter.apply(ImageFilters, [source].concat(message.args || []));
		var pixels = result.data;
		var rect = pixels === source.data
			//filter changed pixels in place, source is lost: assume all changed
			? { x: 0, y: 0, width: message.width, height: message.keep_rows }
			: get_changed_rect(source.data, pixels, message.width, message.keep_top, message.keep_rows);

		var buffer;
		if (message.keep_top == 0 && message.keep_rows == message.height && pixels !== source.data) {
			buffer = pixels.buffer;
		}
		else {
			var row_bytes = message.width * 4;
			var start = message.keep_top * row_bytes;
			buffer = pixels.slice(start, start + message.keep_rows * row_bytes).buffer;
		}
		self.postMessage({ id: message.id, buffer: buffer, rect: rect }, [buffer]);
	}
	catch (error) {
		self.postMessage({ id: message.id, error: String(error && error.message || error) });
	}
};
