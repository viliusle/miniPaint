/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 *
 * Sizes, types and names of files for File > Batch Process. No app state here.
 */

import { get_file_type, get_type_by_mime, get_type_info, remove_extension } from './file-access.js';

/**
 * @param {number} width
 * @param {number} height
 * @param {object} options
 *     resize: 'percent', 'fit' or anything else to keep the size
 *     percent
 *     width, height: box for 'fit', one of them can be empty (NaN)
 *     no_enlarge: smaller images keep their size, only for 'fit'
 * @returns {{width: int, height: int}}
 */
export function get_output_size(width, height, options) {
	var scale = 1;
	if (options.resize == 'percent') {
		scale = options.percent / 100;
	}
	else if (options.resize == 'fit') {
		scale = Math.min(options.width > 0 ? options.width / width : Infinity,
			options.height > 0 ? options.height / height : Infinity);
		if (options.no_enlarge) {
			scale = Math.min(1, scale);
		}
	}
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
}

/**
 * @param {File} file
 * @param {string|null} type PNG, JPG, ... null: same as file. Types that can not be saved become PNG.
 * @returns {string}
 */
export function get_output_type(file, type) {
	if (type != null) {
		return type;
	}
	type = get_file_type(file.name) || get_type_by_mime(file.type);
	return type != null && !get_type_info(type).layers ? type : 'PNG';
}

/**
 * @param {string} file_name of original file
 * @param {string} type PNG, JPG, ...
 * @param {string} prefix
 * @param {string} suffix
 * @returns {string}
 */
export function get_output_name(file_name, type, prefix = '', suffix = '') {
	var extension = get_type_info(type).extensions[0];
	if (get_file_type(file_name) == type) {
		//.jpeg stays .jpeg
		extension = file_name.slice(file_name.lastIndexOf('.'));
	}
	return (prefix + remove_extension(file_name) + suffix).replace(/[\\/:*?"<>|\x00-\x1F]/g, '_') + extension;
}

/**
 * adds number to name if it is already used: photo.jpg, photo-2.jpg, photo-3.jpg
 *
 * @param {string} name
 * @param {function(string): boolean|Promise<boolean>} is_used
 * @returns {Promise<string>}
 */
export async function get_free_name(name, is_used) {
	var result = name;
	var dot = name.lastIndexOf('.');
	for (var i = 2; await is_used(result); i++) {
		result = name.slice(0, dot) + '-' + i + name.slice(dot);
	}
	return result;
}
