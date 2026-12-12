/*
 * Conversion between RGB and HSL, all values are 0-1. Shader version is in adjustments-gl.js, keep both in sync.
 */

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {number[]} [hue, saturation, lightness]
 */
export function rgb_to_hsl(r, g, b) {
	var max = Math.max(r, g, b);
	var min = Math.min(r, g, b);
	var chroma = max - min;
	var lightness = (max + min) / 2;
	if (chroma == 0) {
		return [0, 0, lightness];
	}

	var hue;
	if (max == r) {
		hue = (g - b) / chroma + (g < b ? 6 : 0);
	}
	else if (max == g) {
		hue = (b - r) / chroma + 2;
	}
	else {
		hue = (r - g) / chroma + 4;
	}
	var saturation = lightness > 0.5 ? chroma / (2 - max - min) : chroma / (max + min);
	return [hue / 6, saturation, lightness];
}

/**
 * @param {number} h any number, full circle is 1
 * @param {number} s
 * @param {number} l
 * @returns {number[]} [r, g, b]
 */
export function hsl_to_rgb(h, s, l) {
	if (s == 0) {
		return [l, l, l];
	}
	var high = l < 0.5 ? l * (1 + s) : l + s - l * s;
	var low = 2 * l - high;
	return [
		get_channel(low, high, h + 1 / 3),
		get_channel(low, high, h),
		get_channel(low, high, h - 1 / 3),
	];
}

function get_channel(low, high, hue) {
	hue -= Math.floor(hue);
	if (hue < 1 / 6) {
		return low + (high - low) * 6 * hue;
	}
	if (hue < 1 / 2) {
		return high;
	}
	if (hue < 2 / 3) {
		return low + (high - low) * (2 / 3 - hue) * 6;
	}
	return low;
}
