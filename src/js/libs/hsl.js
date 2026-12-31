/*
 * Conversion between RGB, HSL and HSV, all values are 0-1. Shader version of HSL is in adjustments-gl.js, keep both in sync.
 *
 * Chroma is difference between the strongest and the weakest channel. Saturation is chroma, compared to the largest one
 * that is possible with this lightness (HSL) or value (HSV). Hue is the same in both.
 */

/**
 * @returns {number} hue, 0 if color is gray
 */
function get_hue(r, g, b, max, chroma) {
	if (chroma == 0) {
		return 0;
	}
	//in sixths of circle: red is 0, green is 2, blue is 4
	var hue;
	if (r == max) {
		hue = (g - b) / chroma;
	}
	else if (g == max) {
		hue = 2 + (b - r) / chroma;
	}
	else {
		hue = 4 + (r - g) / chroma;
	}
	return (hue < 0 ? hue + 6 : hue) / 6;
}

/**
 * strength of one channel in pure color of this hue. It is 1 for a third of circle, 0 for other third, between them it
 * changes evenly.
 *
 * @param {number} h hue, any number, full circle is 1
 * @param {number} middle where channel is the weakest, in sixths of circle: red 3, green 5, blue 1
 * @returns {number} 0-1
 */
function get_strength(h, middle) {
	var distance = h * 6 - middle;
	distance = Math.abs(distance - 6 * Math.round(distance / 6));
	return Math.min(1, Math.max(0, distance - 1));
}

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
	var sum = max + min;
	var saturation = chroma == 0 ? 0 : chroma / Math.min(sum, 2 - sum);
	return [get_hue(r, g, b, max, chroma), saturation, sum / 2];
}

/**
 * @param {number} h any number, full circle is 1
 * @param {number} s
 * @param {number} l
 * @returns {number[]} [r, g, b]
 */
export function hsl_to_rgb(h, s, l) {
	//lightness is in the middle between the weakest and the strongest channel
	var half = s * Math.min(l, 1 - l);
	return [
		l + half * (2 * get_strength(h, 3) - 1),
		l + half * (2 * get_strength(h, 5) - 1),
		l + half * (2 * get_strength(h, 1) - 1),
	];
}

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {number[]} [hue, saturation, value]
 */
export function rgb_to_hsv(r, g, b) {
	var max = Math.max(r, g, b);
	var chroma = max - Math.min(r, g, b);
	return [get_hue(r, g, b, max, chroma), max == 0 ? 0 : chroma / max, max];
}

/**
 * @param {number} h any number, full circle is 1
 * @param {number} s
 * @param {number} v
 * @returns {number[]} [r, g, b]
 */
export function hsv_to_rgb(h, s, v) {
	//value is the strongest channel, others are below it
	var chroma = v * s;
	return [
		v - chroma * (1 - get_strength(h, 3)),
		v - chroma * (1 - get_strength(h, 5)),
		v - chroma * (1 - get_strength(h, 1)),
	];
}

/**
 * hue is the same
 *
 * @param {number} s
 * @param {number} v
 * @returns {number[]} [saturation, lightness] of HSL
 */
export function hsv_to_hsl(s, v) {
	var lightness = v - v * s / 2;
	var room = Math.min(lightness, 1 - lightness);
	return [room > 0 ? (v - lightness) / room : 0, lightness];
}

/**
 * hue is the same
 *
 * @param {number} s
 * @param {number} l
 * @returns {number[]} [saturation, value] of HSV
 */
export function hsl_to_hsv(s, l) {
	var half = s * Math.min(l, 1 - l);
	var value = l + half;
	return [value > 0 ? 2 * half / value : 0, value];
}
