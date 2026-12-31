/*
 * Worker that reads and writes PSD files with ag-psd (MIT). One worker is used for one file, see psd-file.js.
 * Images are sent one by one as {width, height, data: Uint8ClampedArray RGBA}, so only few of them are in memory here.
 *
 * Read:  in  {type: 'read', buffer}
 *        out {type: 'document', psd}, then for each image {type: 'image', id, target, image}, then {type: 'done'}
 *        target is 'layer', 'mask' (alpha = mask value), 'document' or 'pattern' (id is index in psd.patterns + 1). Layers in psd have "id" in this list.
 * Write: in  {type: 'image', id, target, image} for each image, then {type: 'write', psd}, layers have "image_id"
 *        out {type: 'done', buffer}
 * Both:  out {type: 'error', message}
 */

import {
	initializeCanvas, readPsd, writePsdUint8Array, getLayerImageData, getLayerMaskImageData, getCompositeImageData,
} from 'ag-psd';

//limits of canvas in browsers
const MAX_SIZE = 32767;
const MAX_PIXELS = 16384 * 16384;
//all images of file together, 4 bytes each
const MAX_TOTAL_PIXELS = 1000 * 1000 * 1000;

//no canvas is used, only image data
initializeCanvas(
	(width, height) => new OffscreenCanvas(width, height),
	(width, height) => new ImageData(width, height)
);

var images = new Map(); //images for writing
var total_pixels = 0;

self.onmessage = function (event) {
	try {
		if (event.data.type == 'read') {
			read(event.data.buffer);
		}
		else if (event.data.type == 'image') {
			images.set(event.data.id + event.data.target, event.data.image);
		}
		else if (event.data.type == 'write') {
			write(event.data.psd);
		}
	}
	catch (error) {
		self.postMessage({ type: 'error', message: String(error && error.message ? error.message : error) });
	}
};

function read(buffer) {
	var options = {
		useRawData: true, //images are decoded later, after checking their size
		useRawThumbnail: true,
		skipThumbnail: true,
		skipCompositeImageData: true, //ignored if there are no layers
		skipLinkedFilesData: true,
		imageResourcesWhitelist: ['gridAndGuidesInformation', 'globalAngle', 'globalAltitude'],
	};
	var psd = readPsd(buffer, options);
	check_size(psd.width, psd.height, false);

	var layers = [];
	var copy_layer = (layer) => {
		var id = layers.push(layer);
		var copy = { id: id };
		for (var name of ['name', 'left', 'top', 'right', 'bottom', 'blendMode', 'opacity', 'fillOpacity', 'hidden',
			'clipping', 'opened', 'effects', 'text', 'adjustment', 'vectorFill', 'protected']) {
			copy[name] = layer[name];
		}
		if (layer.mask) {
			copy.mask = Object.assign({}, layer.mask);
		}
		copy.has_vector_mask = layer.vectorMask != null && !layer.vectorMask.disable;
		copy.is_smart_object = layer.placedLayer != null;
		copy.has_blend_ranges = has_blend_ranges(layer.blendingRanges);
		if (layer.artboard) {
			copy.artboard = { rect: layer.artboard.rect, color: layer.artboard.color, type: layer.artboard.backgroundType };
		}
		if (layer.children) {
			copy.children = layer.children.map(copy_layer);
		}
		return copy;
	};
	//ag-psd adds empty layer without name to files that have no layers
	var children = psd.children || [];
	var is_flat = children.length == 0 || (children.length == 1 && !children[0].name && !children[0].children
		&& !children[0].adjustment && !children[0].vectorFill && !(children[0].right > children[0].left));
	var resources = psd.imageResources || {};
	//only patterns of fill layers are needed
	var used_patterns = new Set();
	var find_patterns = (layer) => {
		if (layer.vectorFill && layer.vectorFill.type == 'pattern') {
			used_patterns.add(layer.vectorFill.id);
		}
		(layer.children || []).forEach(find_patterns);
	};
	children.forEach(find_patterns);
	var patterns = (psd.patterns || []).filter((pattern) => used_patterns.has(pattern.id));
	self.postMessage({
		type: 'document',
		psd: {
			width: psd.width,
			height: psd.height,
			children: is_flat ? [] : psd.children.map(copy_layer),
			guides: (resources.gridAndGuidesInformation && resources.gridAndGuidesInformation.guides) || [],
			patterns: patterns.map((pattern) => pattern.id),
			global_angle: resources.globalAngle,
			global_altitude: resources.globalAltitude,
			//only 8 bit RGB can be saved
			is_rgb8: (psd.bitsPerChannel || 8) == 8 && (psd.colorMode == null || psd.colorMode == 3),
		},
	});

	patterns.forEach((pattern, index) => {
		var { w, h } = pattern.bounds;
		if (check_size(w, h)) {
			send_image(index + 1, 'pattern', { width: w, height: h, data: new Uint8ClampedArray(pattern.data) });
		}
	});
	if (is_flat) {
		check_size(psd.width, psd.height);
		if (children.length > 0) {
			//composite image was skipped
			psd = readPsd(buffer, { ...options, skipCompositeImageData: false });
		}
		send_image(0, 'document', getCompositeImageData(psd));
	}
	layers.forEach((layer, index) => {
		if (!layer.children && check_size(layer.right - layer.left, layer.bottom - layer.top)) {
			send_image(index + 1, 'layer', getLayerImageData(layer));
		}
		if (layer.mask && check_size(layer.mask.right - layer.mask.left, layer.mask.bottom - layer.mask.top)) {
			var mask = getLayerMaskImageData(layer);
			if (mask) {
				send_image(index + 1, 'mask', mask);
			}
		}
		layer.rawData = null;
	});
	self.postMessage({ type: 'done' });
}

/**
 * @returns {boolean} true if visibility of pixels depends on their brightness ("Blend If" in Photoshop)
 */
function has_blend_ranges(settings) {
	if (!settings) {
		return false;
	}
	var ranges = [settings.compositeGrayBlendSource, settings.compositeGraphBlendDestinationRange];
	for (var range of settings.ranges) {
		ranges.push(range.sourceRange, range.destRange);
	}
	return ranges.some((range) => range[0] > 0 || range[1] > 0 || range[2] < 255 || range[3] < 255);
}

/**
 * files can have wrong or very big sizes, so they are checked before memory is used
 *
 * @returns {boolean} false if image is empty
 */
function check_size(width, height, is_image = true) {
	if (!(width > 0 && height > 0)) {
		return false;
	}
	if (is_image) {
		total_pixels += width * height;
	}
	if (width > MAX_SIZE || height > MAX_SIZE || width * height > MAX_PIXELS || total_pixels > MAX_TOTAL_PIXELS) {
		throw new Error('Image is too big.');
	}
	return true;
}

function send_image(id, target, image) {
	if (!image) {
		return;
	}
	var { width, height, data } = image;
	if (data.BYTES_PER_ELEMENT != 1) {
		data = to_8_bit(data);
	}
	if (target == 'mask') {
		for (var i = 0; i < data.length; i += 4) {
			data[i + 3] = data[i];
			data[i] = data[i + 1] = data[i + 2] = 0;
		}
	}
	self.postMessage({
		type: 'image',
		id: id,
		target: target,
		image: { width: width, height: height, data: data },
	}, [data.buffer]);
}

/**
 * @param {Uint16Array|Float32Array} data RGBA, colors of 32 bit images are linear
 * @returns {Uint8ClampedArray}
 */
function to_8_bit(data) {
	var result = new Uint8ClampedArray(data.length);
	var is_float = data instanceof Float32Array;
	for (var i = 0; i < data.length; i++) {
		if (!is_float) {
			result[i] = data[i] / 257;
		}
		else {
			result[i] = (i % 4 == 3 ? data[i] : Math.pow(Math.max(0, data[i]), 1 / 2.2)) * 255;
		}
	}
	return result;
}

function write(psd) {
	var add_images = (layer) => {
		if (layer.image_id != null) {
			layer.imageData = images.get(layer.image_id + 'layer');
			if (layer.mask) {
				layer.mask.imageData = images.get(layer.image_id + 'mask');
			}
			delete layer.image_id;
		}
		(layer.children || []).forEach(add_images);
	};
	psd.children.forEach(add_images);
	psd.imageData = images.get('0document');
	images.clear();

	//without "noBackground" opaque bottom layer would be opened as locked Background layer, without its name and mask
	var bytes = writePsdUint8Array(psd, { noBackground: true });
	//buffer of writer is bigger than file
	var buffer = bytes.slice().buffer;
	self.postMessage({ type: 'done', buffer: buffer }, [buffer]);
}
