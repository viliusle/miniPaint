/*
 * LUT files (.cube) of color_lookup adjustment, see adjustments.js. Without app state and without DOM.
 *
 * File has table of 3D_SIZE ^ 3 colors, or 3 curves of 1D_SIZE values, or both: then curves are applied first.
 * Values become 8 bit, big tables are reduced to MAX_TABLE_SIZE.
 */

import { MAX_TABLE_SIZE, decode_bytes, get_lookup_table, sample_table } from './adjustments.js';

const MAX_CURVE_SIZE = 65536;
const MAX_FILE_TABLE_SIZE = 129;

function clamp(value) {
	return value < 0 ? 0 : (value > 1 ? 1 : value);
}

function encode_bytes(bytes) {
	var text = '';
	for (var i = 0; i < bytes.length; i += 8192) {
		text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
	}
	return btoa(text);
}

/**
 * color from table of file, linear interpolation
 *
 * @param {number[][]} colors red changes first
 * @param {int} size
 * @param {number[]} position 0 - (size - 1) for each channel
 */
function interpolate(colors, size, position) {
	var result = [0, 0, 0];
	var cell = position.map((v) => Math.min(Math.floor(v), size - 2));
	for (var corner = 0; corner < 8; corner++) {
		var index = 0;
		var weight = 1;
		for (var c = 2; c >= 0; c--) {
			var next = corner >> c & 1;
			var part = position[c] - cell[c];
			weight *= next ? part : 1 - part;
			index = index * size + cell[c] + next;
		}
		if (weight > 0) {
			for (var c = 0; c < 3; c++) {
				result[c] += colors[index][c] * weight;
			}
		}
	}
	return result;
}

/**
 * @param {string} text content of .cube file
 * @returns {{name: string, size: int, table: string|null, curve: string|null}} values of color_lookup data
 * @throws {Error} file is not valid
 */
export function parse_cube(text) {
	var name = '';
	var curve_size = 0;
	var table_size = 0;
	var domain = [[0, 0, 0], [1, 1, 1]];
	var curve_range = null;
	var table_range = null;
	var colors = [];

	for (var line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
		line = line.trim();
		if (line == '' || line[0] == '#') {
			continue;
		}
		var parts = line.split(/\s+/);
		if (/^[-+.\d]/.test(line)) {
			var color = parts.slice(0, 3).map(Number);
			if (color.length != 3 || !color.every(Number.isFinite)) {
				throw new Error('Wrong color in LUT file');
			}
			colors.push(color);
			continue;
		}
		var values = parts.slice(1).map(Number);
		switch (parts[0]) {
			case 'TITLE': name = line.substring(5).trim().replace(/^"|"$/g, ''); break;
			case 'LUT_1D_SIZE': curve_size = values[0]; break;
			case 'LUT_3D_SIZE': table_size = values[0]; break;
			case 'DOMAIN_MIN': domain[0] = values; break;
			case 'DOMAIN_MAX': domain[1] = values; break;
			case 'LUT_1D_INPUT_RANGE': curve_range = values; break;
			case 'LUT_3D_INPUT_RANGE': table_range = values; break;
		}
	}

	var is_size = (size, max) => size === 0 || (Number.isInteger(size) && size >= 2 && size <= max);
	if (!is_size(curve_size, MAX_CURVE_SIZE) || !is_size(table_size, MAX_FILE_TABLE_SIZE) || curve_size + table_size == 0
		|| colors.length != curve_size + table_size ** 3) {
		throw new Error('Wrong size of LUT');
	}

	//domain belongs to first table of file
	var get_limits = (range, is_first) => {
		var limits = range != null ? range.slice(0, 2).map((value) => [value, value, value])
			: (is_first ? domain : [[0, 0, 0], [1, 1, 1]]);
		if (limits.length != 2 || [0, 1, 2].some((c) => !(limits[1][c] > limits[0][c]) || !Number.isFinite(limits[1][c] - limits[0][c]))) {
			throw new Error('Wrong domain of LUT');
		}
		return limits;
	};
	var to_position = (value, limits, c) => clamp((value - limits[0][c]) / (limits[1][c] - limits[0][c]));

	var curve_limits = curve_size > 0 ? get_limits(curve_range, true) : null;
	var table_limits = table_size > 0 ? get_limits(table_range, curve_size == 0) : null;
	var curve = new Uint8Array(256 * 3);
	for (var i = 0; i < curve.length; i++) {
		var c = i % 3;
		var value = Math.floor(i / 3) / 255;
		if (curve_size > 0) {
			var position = to_position(value, curve_limits, c) * (curve_size - 1);
			var index = Math.min(Math.floor(position), curve_size - 2);
			value = colors[index][c] + (colors[index + 1][c] - colors[index][c]) * (position - index);
		}
		if (table_size > 0) {
			value = to_position(value, table_limits, c);
		}
		curve[i] = Math.round(clamp(value) * 255);
	}
	var is_identity = curve.every((value, i) => value == Math.floor(i / 3));

	var size = Math.min(table_size, MAX_TABLE_SIZE);
	var table = null;
	if (size > 0) {
		colors = colors.slice(curve_size);
		table = new Uint8Array(size * size * size * 3);
		for (var i = 0; i < table.length / 3; i++) {
			var color = colors[i];
			if (size != table_size) {
				var cell = [i % size, Math.floor(i / size) % size, Math.floor(i / (size * size))];
				color = interpolate(colors, table_size, cell.map((v) => v * (table_size - 1) / (size - 1)));
			}
			table.set(color.map((v) => Math.round(clamp(v) * 255)), i * 3);
		}
	}
	return {
		name: name,
		size: size,
		table: table != null ? encode_bytes(table) : null,
		curve: is_identity ? null : encode_bytes(curve),
	};
}

/**
 * @param {object} data color_lookup data
 * @returns {string} content of .cube file. If data has both curve and table, they are joined into one table.
 */
export function create_cube(data) {
	var table = get_lookup_table(data);
	var curve = decode_bytes(data.curve, 256 * 3);
	var lines = ['TITLE "' + String(data.name || '').replace(/["\r\n]/g, ' ') + '"'];
	var add = (color) => lines.push(color.map((value) => value.toFixed(6)).join(' '));

	if (table == null && curve != null) {
		lines.push('LUT_1D_SIZE 256');
		for (var i = 0; i < 256; i++) {
			add([0, 1, 2].map((c) => curve[i * 3 + c] / 255));
		}
		return lines.join('\n') + '\n';
	}
	var size = table != null ? table.size : 2;
	lines.push('LUT_3D_SIZE ' + size);
	for (var i = 0; i < size ** 3; i++) {
		var color = [i % size, Math.floor(i / size) % size, Math.floor(i / (size * size))].map((value) => value / (size - 1));
		if (curve != null) {
			color = color.map((value, c) => curve[Math.round(value * 255) * 3 + c] / 255);
		}
		add(table != null ? sample_table(table, color) : color);
	}
	return lines.join('\n') + '\n';
}
