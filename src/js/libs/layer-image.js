/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 *
 * Pixel storage for image layers.
 *
 * Image layers keep pixels in layer.link as a canvas (an <img> only until the first edit: browser can discard and
 * decode again pixels of <img>, while canvas stays in GPU memory, and many large canvases made dragging of layers
 * very slow on GPU with 2 GB of memory). The canvas in
 * layer.link is never drawn on after it is assigned: every change assigns a new canvas. So any code may keep
 * a reference to layer.link and compare it later to detect changes, and undo history can reference old
 * canvases without copying them.
 *
 * Undo history stores only the changed area as an Image_patch. Patches stay as raw canvases while they fit
 * in a memory budget; older ones are compressed to PNG blobs in the background and decoded again on demand.
 */

import config from './../config.js';

//patches smaller than this are never compressed
const MIN_COMPRESS_SIZE = 64 * 1024;
//default raw (not compressed) patches kept in memory, in bytes, see config.history_raw_budget
const DEFAULT_RAW_BUDGET = 256 * 1024 * 1024;

var deprecation_warned = false;

function get_raw_budget() {
	var budget = parseInt(config.history_raw_budget);
	return isNaN(budget) ? DEFAULT_RAW_BUDGET : budget;
}

/**
 * creates new canvas
 *
 * @param {int} width
 * @param {int} height
 * @returns {HTMLCanvasElement}
 */
export function create_canvas(width, height) {
	var canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(width));
	canvas.height = Math.max(1, Math.round(height));
	return canvas;
}

/**
 * checks if value is canvas or ImageBitmap (pixels that can be copied without decoding). It can be created in other
 * window (page that shows miniPaint in iframe), "instanceof" is false for it.
 *
 * @param {*} value
 * @returns {boolean}
 */
export function is_canvas_source(value) {
	return ['[object HTMLCanvasElement]', '[object ImageBitmap]', '[object OffscreenCanvas]']
		.includes(Object.prototype.toString.call(value));
}

/**
 * checks if value is <img>, also from other window
 *
 * @param {*} value
 * @returns {boolean}
 */
export function is_image_element(value) {
	return Object.prototype.toString.call(value) == '[object HTMLImageElement]';
}

/**
 * returns natural pixel size of image source, or null if it has no pixels (not loaded, broken)
 *
 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} source
 * @returns {{width: int, height: int}|null}
 */
export function get_source_size(source) {
	if (source == null) {
		return null;
	}
	var width, height;
	if (is_image_element(source)) {
		if (source.complete === false || source.naturalWidth == 0) {
			return null;
		}
		width = source.naturalWidth;
		height = source.naturalHeight;
	}
	else {
		width = source.width;
		height = source.height;
	}
	if (!width || !height) {
		return null;
	}
	return { width: width, height: height };
}

/**
 * Creates canvas for layer.link. Adds deprecated read only "src" property, for old code that expects <img>.
 *
 * @param {int} width
 * @param {int} height
 * @returns {HTMLCanvasElement}
 */
export function create_layer_canvas(width, height) {
	var canvas = create_canvas(width, height);
	Object.defineProperty(canvas, 'src', {
		configurable: true,
		get: function () {
			if (deprecation_warned == false) {
				deprecation_warned = true;
				console.warn('layer.link.src is deprecated: layer.link is a canvas now. Draw it with drawImage() or use Layers.convert_layer_to_canvas().');
			}
			return this.toDataURL();
		},
	});
	return canvas;
}

/**
 * copies image source to new layer canvas
 *
 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} source
 * @returns {HTMLCanvasElement}
 */
export function copy_to_layer_canvas(source) {
	var size = get_source_size(source) || { width: 1, height: 1 };
	var canvas = create_layer_canvas(size.width, size.height);
	if (get_source_size(source) != null) {
		canvas.getContext('2d').drawImage(source, 0, 0);
	}
	return canvas;
}

/**
 * Waits until image is decoded (off main thread), so its first render does not decode it on main thread.
 *
 * @param {HTMLImageElement|HTMLCanvasElement} image
 * @returns {Promise<void>} resolved also if image is broken or is not <img>
 */
export async function decode_image(image) {
	if (!is_image_element(image)) {
		return;
	}
	try {
		await image.decode();
	}
	catch (error) {
		//broken image is handled by caller
	}
}

/**
 * clones layer.link, for example when layer is duplicated
 *
 * @param {HTMLImageElement|HTMLCanvasElement} link
 * @returns {HTMLImageElement|HTMLCanvasElement}
 */
export function clone_link(link) {
	if (link == null) {
		return null;
	}
	if (is_image_element(link)) {
		return link.cloneNode(true);
	}
	return copy_to_layer_canvas(link);
}

/**
 * returns 2d context that pixels of image source can be read from
 *
 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} source
 * @param {int} width
 * @param {int} height
 * @returns {CanvasRenderingContext2D}
 */
function get_readable_context(source, width, height) {
	if (source instanceof HTMLCanvasElement) {
		return source.getContext('2d');
	}
	var canvas = create_canvas(width, height);
	var ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(source, 0, 0);
	return ctx;
}

/**
 * returns bounding box of pixels that differ between 2 images of same size, or null if they are equal.
 * Pixels are compared in horizontal strips, so big images do not need 2 full copies in memory.
 *
 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} a
 * @param {HTMLImageElement|HTMLCanvasElement|ImageBitmap} b
 * @param {int} width
 * @param {int} height
 * @returns {{x: int, y: int, width: int, height: int}|null}
 */
export function get_diff_rect(a, b, width, height) {
	var ctx_a = get_readable_context(a, width, height);
	var ctx_b = get_readable_context(b, width, height);
	var strip_height = Math.max(1, Math.floor(2 * 1024 * 1024 / width));

	var left = width;
	var right = -1;
	var top = -1;
	var bottom = -1;
	for (var strip_y = 0; strip_y < height; strip_y += strip_height) {
		var rows = Math.min(strip_height, height - strip_y);
		var pixels_a = new Uint32Array(ctx_a.getImageData(0, strip_y, width, rows).data.buffer);
		var pixels_b = new Uint32Array(ctx_b.getImageData(0, strip_y, width, rows).data.buffer);

		for (var y = 0; y < rows; y++) {
			var row = y * width;
			//first changed pixel in row
			var first = -1;
			for (var x = 0; x < width; x++) {
				if (pixels_a[row + x] !== pixels_b[row + x]) {
					first = x;
					break;
				}
			}
			if (first == -1) {
				continue;
			}
			if (top == -1) {
				top = strip_y + y;
			}
			bottom = strip_y + y;
			if (first < left) {
				left = first;
			}
			//last changed pixel in row, only if it can extend right edge
			for (var x = width - 1; x > right && x >= first; x--) {
				if (pixels_a[row + x] !== pixels_b[row + x]) {
					right = x;
					break;
				}
			}
		}
	}

	if (top == -1) {
		return null;
	}
	return {
		x: left,
		y: top,
		width: right - left + 1,
		height: bottom - top + 1,
	};
}

/**
 * keeps track of raw patches and compresses oldest ones when over budget
 */
var raw_patches = [];
var raw_bytes = 0;
var compress_scheduled = false;

function register_raw(patch) {
	raw_patches.push(patch);
	raw_bytes += patch.bytes;
	schedule_compress();
}

function unregister_raw(patch) {
	var index = raw_patches.indexOf(patch);
	if (index > -1) {
		raw_patches.splice(index, 1);
		raw_bytes -= patch.bytes;
	}
}

function schedule_compress() {
	if (compress_scheduled || raw_bytes <= get_raw_budget()) {
		return;
	}
	compress_scheduled = true;
	var run = async function () {
		while (raw_bytes > get_raw_budget()) {
			var patch = raw_patches.find((item) => item.bytes >= MIN_COMPRESS_SIZE && item.compressing == false);
			if (patch == undefined) {
				break;
			}
			await patch.compress();
		}
		compress_scheduled = false;
	};
	if (typeof requestIdleCallback != 'undefined') {
		requestIdleCallback(run, { timeout: 2000 });
	}
	else {
		setTimeout(run, 100);
	}
}

/**
 * returns current memory usage of undo patches, for debugging and benchmarks
 *
 * @returns {{raw_bytes: int, raw_count: int}}
 */
export function get_patch_stats() {
	return {
		raw_bytes: raw_bytes,
		raw_count: raw_patches.length,
	};
}

/**
 * Part of image, stored for undo/redo.
 */
export class Image_patch {
	/**
	 * @param {HTMLImageElement|HTMLCanvasElement} source immutable image (layer.link)
	 * @param {{x: int, y: int, width: int, height: int}} rect area of source to keep
	 */
	constructor(source, rect) {
		this.x = rect.x;
		this.y = rect.y;
		this.width = rect.width;
		this.height = rect.height;
		this.bytes = this.width * this.height * 4;
		this.blob = null;
		this.compressing = false;

		var size = get_source_size(source);
		if (size != null && rect.x == 0 && rect.y == 0 && size.width == rect.width && size.height == rect.height) {
			//whole image: layer.link is never changed, so reference is enough
			this.raw = source;
		}
		else {
			this.raw = create_canvas(rect.width, rect.height);
			if (size != null) {
				this.raw.getContext('2d').drawImage(source, rect.x, rect.y, rect.width, rect.height,
					0, 0, rect.width, rect.height);
			}
		}
		register_raw(this);
	}

	/**
	 * compresses patch to PNG blob and releases raw pixels
	 */
	async compress() {
		if (this.raw == null || this.compressing) {
			return;
		}
		this.compressing = true;
		var raw = this.raw;
		var canvas = raw;
		if ((raw instanceof HTMLCanvasElement) == false) {
			canvas = create_canvas(this.width, this.height);
			canvas.getContext('2d').drawImage(raw, 0, 0);
		}
		var blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
		this.compressing = false;
		if (blob == null || this.raw !== raw) {
			//failed or freed meanwhile
			return;
		}
		this.blob = blob;
		this.raw = null;
		unregister_raw(this);
	}

	/**
	 * returns drawable image of patch. Call release() with result when done.
	 *
	 * @returns {Promise<HTMLImageElement|HTMLCanvasElement|ImageBitmap>}
	 */
	async get_image() {
		if (this.raw != null) {
			return this.raw;
		}
		if (this.blob == null) {
			throw new Error('Image patch was freed');
		}
		return createImageBitmap(this.blob);
	}

	/**
	 * releases image returned by get_image()
	 */
	release(image) {
		if (image !== this.raw && typeof ImageBitmap != 'undefined' && image instanceof ImageBitmap) {
			image.close();
		}
	}

	/**
	 * returns approximate memory used by patch, in bytes
	 */
	get_memory_size() {
		if (this.raw != null) {
			return this.bytes;
		}
		return this.blob ? this.blob.size : 0;
	}

	free() {
		if (this.raw != null) {
			unregister_raw(this);
		}
		this.raw = null;
		this.blob = null;
	}
}
