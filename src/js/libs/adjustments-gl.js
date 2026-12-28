/*
 * Applies adjustment layers to canvas, with WebGL, or on CPU (adjustments.js) if WebGL is not available.
 * Called for every rendered frame, so pixels should stay on GPU. Formulas must match adjustments.js.
 */

import { compile_adjustment, apply_adjustment, BLEND_MODES, COLOR_CHANGES } from './adjustments.js';
import { create_canvas } from './layer-image.js';

//bigger images are processed in tiles
const TILE_SIZE = 4096;

//3D table of colors is stored in 2D texture as squares, one for each blue value, 8 in a row
const TABLE_COLUMNS = 8;

const VERTEX_SHADER = `
attribute vec2 position;
varying vec2 uv;
void main() {
	uv = vec2(position.x, 1.0 - position.y);
	gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `
precision highp float;
varying vec2 uv;
uniform sampler2D image;
uniform sampler2D lut;
uniform sampler2D mask;
uniform bool use_mask;
uniform bool mask_color; //color is from mask image, not from lut
uniform float opacity;
uniform int mode;
uniform int hsl_mode; //0 - none, 1 - change, 2 - colorize
uniform vec3 hsl;
uniform bool use_ranges;
uniform vec3 ranges[6]; //hue, saturation multiplier, lightness of color ranges
uniform bool preserve_luminosity;
uniform int color_change; //0 - none, others: COLOR_CHANGES in adjustments.js
uniform vec4 color_values[9];
uniform bool use_tint;
uniform vec3 tint;
uniform bool absolute;
uniform sampler2D table;
uniform float table_size;
uniform vec2 table_pixels; //size of texture

float luminosity(vec3 c) {
	return dot(c, vec3(0.3, 0.59, 0.11));
}
float min3(vec3 c) {
	return min(min(c.r, c.g), c.b);
}
float max3(vec3 c) {
	return max(max(c.r, c.g), c.b);
}
vec3 set_luminosity(vec3 c, float target) {
	c += target - luminosity(c);
	float l = luminosity(c);
	float n = min3(c);
	float x = max3(c);
	if (n < 0.0) c = l + (c - l) * l / max(l - n, 1e-6);
	if (x > 1.0) c = l + (c - l) * (1.0 - l) / max(x - l, 1e-6);
	return c;
}
float color_saturation(vec3 c) {
	return max3(c) - min3(c);
}
vec3 set_saturation(vec3 c, float s) {
	float n = min3(c);
	float d = max3(c) - n;
	return d > 0.0 ? (c - n) * s / d : vec3(0.0);
}
float hue_range_weight(float hue, int index) {
	float distance = abs(fract(hue - float(index) / 6.0 + 0.5) - 0.5);
	return clamp((0.125 - distance) * 12.0, 0.0, 1.0);
}
vec3 change_lightness(vec3 c, float lightness) {
	return lightness > 0.0 ? c + (1.0 - c) * lightness : c * (1.0 + lightness);
}
vec3 rgb_to_hsl(vec3 c) {
	float x = max3(c);
	float n = min3(c);
	float l = (x + n) / 2.0;
	float d = x - n;
	if (d <= 0.0) return vec3(0.0, 0.0, l);
	float s = d / (1.0 - abs(2.0 * l - 1.0));
	float h;
	if (x == c.r) h = (c.g - c.b) / d;
	else if (x == c.g) h = (c.b - c.r) / d + 2.0;
	else h = (c.r - c.g) / d + 4.0;
	return vec3(h / 6.0, s, l);
}
vec3 hsl_to_rgb(float h, float s, float l) {
	float chroma = (1.0 - abs(2.0 * l - 1.0)) * s;
	vec3 k = mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0);
	return l + chroma * (clamp(abs(k - 3.0) - 1.0, 0.0, 1.0) - 0.5);
}
vec3 table_color(vec3 cell) {
	float row = floor(cell.b / 8.0);
	vec2 square = vec2(cell.b - row * 8.0, row);
	return texture2D(table, (square * table_size + cell.rg + 0.5) / table_pixels).rgb;
}
vec3 sample_table(vec3 c) {
	vec3 position = clamp(c, 0.0, 1.0) * (table_size - 1.0);
	vec3 cell = min(floor(position), table_size - 2.0);
	vec3 part = position - cell;
	float x = max3(part);
	float n = min3(part);
	float middle = max(min(part.r, part.g), min(max(part.r, part.g), part.b));
	vec3 corner_1 = vec3(equal(part, vec3(x)));
	vec3 corner_2 = vec3(notEqual(part, vec3(n)));
	return table_color(cell) * (1.0 - x) + table_color(cell + corner_1) * (x - middle)
		+ table_color(cell + corner_2) * (middle - n) + table_color(cell + 1.0) * n;
}
vec3 change_color(vec3 c) {
	if (color_change == 2) { //vibrance
		float strength = color_values[0].x * (1.0 - color_saturation(c));
		float multiplier = (1.0 + (strength > 0.0 ? strength * 1.5 : strength)) * (1.0 + color_values[0].y);
		float l = luminosity(c);
		return set_luminosity(l + (c - l) * multiplier, l);
	}
	if (color_change == 4) { //channel_mixer
		vec4 v = vec4(c, 1.0);
		return clamp(vec3(dot(v, color_values[0]), dot(v, color_values[1]), dot(v, color_values[2])), 0.0, 1.0);
	}
	if (color_change == 5) { //gradient_map
		float position = clamp(luminosity(c), 0.0, 1.0) * 255.0;
		float index = min(floor(position), 254.0);
		return mix(texture2D(table, vec2((index + 0.5) / 256.0, 0.5)).rgb, texture2D(table, vec2((index + 1.5) / 256.0, 0.5)).rgb,
			position - index);
	}
	if (color_change == 6) { //color_lookup
		return sample_table(c);
	}
	float x = max3(c);
	float n = min3(c);
	float middle = max(min(c.r, c.g), min(max(c.r, c.g), c.b));
	float high = x - middle;
	float low = middle - n;
	float weights[9];
	weights[0] = c.r == x ? high : 0.0;
	weights[1] = c.b == n ? low : 0.0;
	weights[2] = c.g == x ? high : 0.0;
	weights[3] = c.r == n ? low : 0.0;
	weights[4] = c.b == x ? high : 0.0;
	weights[5] = c.g == n ? low : 0.0;
	weights[6] = clamp(n * 2.0 - 1.0, 0.0, 1.0);
	weights[7] = clamp(1.0 - abs(x - 0.5) - abs(n - 0.5), 0.0, 1.0);
	weights[8] = clamp(1.0 - x * 2.0, 0.0, 1.0);
	if (color_change == 1) { //black_white
		float gray = n;
		for (int i = 0; i < 6; i++) {
			gray += weights[i] * color_values[i].x;
		}
		gray = clamp(gray, 0.0, 1.0);
		return use_tint ? set_luminosity(tint, gray) : vec3(gray);
	}
	//selective_color
	vec3 sum = c;
	for (int i = 0; i < 9; i++) {
		vec3 ink = color_values[i].rgb;
		vec3 change = (-1.0 - ink) * color_values[i].a - ink;
		if (!absolute) change *= 1.0 - c;
		sum += clamp(change, -c, 1.0 - c) * weights[i];
	}
	return clamp(sum, 0.0, 1.0);
}
float hard_light(float b, float s) {
	return s <= 0.5 ? b * 2.0 * s : b + (2.0 * s - 1.0) - b * (2.0 * s - 1.0);
}
float soft_light(float b, float s) {
	if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
	return b + (2.0 * s - 1.0) * ((b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b)) - b);
}
float color_dodge(float b, float s) {
	return b <= 0.0 ? 0.0 : (s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s)));
}
float color_burn(float b, float s) {
	return b >= 1.0 ? 1.0 : (s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s));
}
float blend_channel(float b, float s) {
	if (mode == 1) return b * s;
	if (mode == 2) return b + s - b * s;
	if (mode == 3) return hard_light(s, b);
	if (mode == 4) return min(b, s);
	if (mode == 5) return max(b, s);
	if (mode == 6) return color_dodge(b, s);
	if (mode == 7) return color_burn(b, s);
	if (mode == 8) return hard_light(b, s);
	if (mode == 9) return soft_light(b, s);
	if (mode == 10) return abs(b - s);
	if (mode == 11) return b + s - 2.0 * b * s;
	if (mode == 16) return min(1.0, b + s);
	if (mode == 17) return max(0.0, b + s - 1.0);
	if (mode == 18) return s <= 0.5 ? color_burn(b, 2.0 * s) : color_dodge(b, 2.0 * s - 1.0);
	if (mode == 19) return clamp(b + 2.0 * s - 1.0, 0.0, 1.0);
	if (mode == 20) return s <= 0.5 ? min(b, 2.0 * s) : max(b, 2.0 * s - 1.0);
	if (mode == 21) return b + s > 0.998 ? 1.0 : 0.0;
	if (mode == 22) return max(0.0, b - s);
	if (mode == 23) return s <= 0.0 ? 1.0 : min(1.0, b / s);
	return s;
}
vec3 blend(vec3 b, vec3 s) {
	if (mode == 12) return set_luminosity(set_saturation(s, color_saturation(b)), luminosity(b));
	if (mode == 13) return set_luminosity(set_saturation(b, color_saturation(s)), luminosity(b));
	if (mode == 14) return set_luminosity(s, luminosity(b));
	if (mode == 15) return set_luminosity(b, luminosity(s));
	return vec3(blend_channel(b.r, s.r), blend_channel(b.g, s.g), blend_channel(b.b, s.b));
}

void main() {
	vec4 pixel = texture2D(image, uv);
	if (pixel.a == 0.0) {
		gl_FragColor = vec4(0.0);
		return;
	}
	//canvas colors are multiplied by alpha. Rounded to 8 bits, like getImageData()
	vec3 old = floor(min(pixel.rgb / pixel.a, 1.0) * 255.0 + 0.5) / 255.0;
	vec3 index = (old * 255.0 + 0.5) / 256.0;
	vec3 color = vec3(
		texture2D(lut, vec2(index.r, 0.5)).r,
		texture2D(lut, vec2(index.g, 0.5)).g,
		texture2D(lut, vec2(index.b, 0.5)).b
	);
	if (hsl_mode != 0) {
		if (hsl_mode == 2) {
			color = hsl_to_rgb(hsl.x, hsl.y, luminosity(color));
		}
		else {
			vec3 values = rgb_to_hsl(color);
			//hue, saturation multiplier, lightness of color ranges, mixed by weight of this hue
			vec3 range = vec3(0.0, 1.0, 0.0);
			if (use_ranges) {
				for (int i = 0; i < 6; i++) {
					range += hue_range_weight(values.x, i) * (ranges[i] - vec3(0.0, 1.0, 0.0));
				}
				range.z *= values.y; //grays have no hue
			}
			color = hsl_to_rgb(values.x + range.x + hsl.x, clamp(values.y * range.y * hsl.y, 0.0, 1.0), values.z);
			color = change_lightness(color, range.z);
		}
		color = change_lightness(color, hsl.z);
	}
	if (color_change != 0) {
		color = change_color(color);
	}
	if (preserve_luminosity) {
		color = set_luminosity(color, luminosity(old));
	}
	if (mask_color) {
		vec4 image_color = texture2D(mask, uv);
		color = image_color.a > 0.0 ? floor(min(image_color.rgb / image_color.a, 1.0) * 255.0 + 0.5) / 255.0 : old;
	}
	if (mode != 0) {
		color = blend(old, color);
	}
	float strength = opacity;
	if (use_mask) {
		strength *= texture2D(mask, uv).a;
	}
	gl_FragColor = vec4(clamp(mix(old, color, strength), 0.0, 1.0) * pixel.a, pixel.a);
}`;

var renderer = null;
var failed = false; //WebGL does not work here, CPU is used
var programs = new WeakMap(); //layer.data -> compiled adjustment
var identity = null; //program that does not change colors
var fill_program = null; //last color of fill_color()
var use_gl = true;

class Renderer {

	constructor() {
		this.canvas = document.createElement('canvas');
		this.canvas.width = 1;
		this.canvas.height = 1;
		var gl = this.gl = this.canvas.getContext('webgl', {
			alpha: true, premultipliedAlpha: true, depth: false, stencil: false, antialias: false,
		});
		if (gl == null) {
			throw new Error('WebGL is not supported');
		}
		this.max_size = Math.min(TILE_SIZE, gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));

		var program = gl.createProgram();
		for (var [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]]) {
			var shader = gl.createShader(type);
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error('Can not create adjustment shader: ' + gl.getProgramInfoLog(program));
		}
		gl.useProgram(program);

		this.uniforms = {};
		for (var name of ['image', 'lut', 'mask', 'use_mask', 'mask_color', 'opacity', 'mode', 'hsl_mode', 'hsl', 'use_ranges', 'ranges',
			'preserve_luminosity', 'color_change', 'color_values', 'use_tint', 'tint', 'absolute', 'table', 'table_size',
			'table_pixels']) {
			this.uniforms[name] = gl.getUniformLocation(program, name);
		}
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
		var position = gl.getAttribLocation(program, 'position');
		gl.enableVertexAttribArray(position);
		gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

		gl.disable(gl.BLEND);
		['image', 'lut', 'mask', 'table'].forEach((name, unit) => {
			gl.activeTexture(gl.TEXTURE0 + unit);
			gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			//all textures must be complete, also when mask is not used
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
			gl.uniform1i(this.uniforms[name], unit);
		});
		this.lut = null;
		this.table = null;
	}

	/**
	 * uploads table of gradient_map (256 colors) or color_lookup (3D table)
	 */
	set_table(type, table) {
		if (this.table === table) {
			return;
		}
		var { size, data } = table;
		var is_3d = type == 'color_lookup';
		var width = is_3d ? size * TABLE_COLUMNS : size;
		var height = is_3d ? size * Math.ceil(size / TABLE_COLUMNS) : 1;
		var pixels = new Uint8Array(width * height * 4);
		for (var i = 0; i < data.length / 3; i++) {
			var target = i;
			if (is_3d) {
				var blue = Math.floor(i / (size * size));
				var x = i % size + (blue % TABLE_COLUMNS) * size;
				var y = Math.floor(i / size) % size + Math.floor(blue / TABLE_COLUMNS) * size;
				target = x + y * width;
			}
			pixels[target * 4] = data[i * 3];
			pixels[target * 4 + 1] = data[i * 3 + 1];
			pixels[target * 4 + 2] = data[i * 3 + 2];
			pixels[target * 4 + 3] = 255;
		}
		var gl = this.gl;
		gl.activeTexture(gl.TEXTURE3);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		gl.uniform1f(this.uniforms.table_size, size);
		gl.uniform2f(this.uniforms.table_pixels, width, height);
		this.table = table;
	}

	set_program(program, options) {
		var gl = this.gl;
		var uniforms = this.uniforms;
		if (this.lut !== program.lut) {
			gl.activeTexture(gl.TEXTURE1);
			gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, program.lut);
			this.lut = program.lut;
		}
		var hsl = program.hsl;
		gl.uniform1i(uniforms.hsl_mode, hsl == null ? 0 : (hsl.colorize ? 2 : 1));
		if (hsl != null) {
			gl.uniform3f(uniforms.hsl, hsl.hue, hsl.saturation, hsl.lightness);
			gl.uniform1i(uniforms.use_ranges, hsl.ranges != null ? 1 : 0);
			if (hsl.ranges != null) {
				gl.uniform3fv(uniforms.ranges, hsl.ranges);
			}
		}
		var color = program.color;
		gl.uniform1i(uniforms.color_change, color == null ? 0 : COLOR_CHANGES.indexOf(color.type) + 1);
		if (color != null) {
			gl.uniform4fv(uniforms.color_values, color.values);
			gl.uniform1i(uniforms.use_tint, color.tint != null ? 1 : 0);
			if (color.tint != null) {
				gl.uniform3fv(uniforms.tint, color.tint);
			}
			gl.uniform1i(uniforms.absolute, color.absolute ? 1 : 0);
			if (color.table != null) {
				this.set_table(color.type, color.table);
			}
		}
		gl.uniform1i(uniforms.preserve_luminosity, program.preserve_luminosity ? 1 : 0);
		gl.uniform1f(uniforms.opacity, options.opacity);
		gl.uniform1i(uniforms.mode, Math.max(0, BLEND_MODES.indexOf(options.mode)));
		gl.uniform1i(uniforms.use_mask, options.mask != null ? 1 : 0);
		gl.uniform1i(uniforms.mask_color, options.mask_color ? 1 : 0);
	}

	/**
	 * draws adjusted source in top left corner of this.canvas
	 */
	render(source, mask, width, height) {
		var gl = this.gl;
		if (this.canvas.width < width || this.canvas.height < height) {
			//only grows: main canvas and small previews are rendered one after another
			this.canvas.width = Math.max(this.canvas.width, width);
			this.canvas.height = Math.max(this.canvas.height, height);
		}
		gl.viewport(0, this.canvas.height - height, width, height);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
		gl.activeTexture(gl.TEXTURE0);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
		if (mask != null) {
			gl.activeTexture(gl.TEXTURE2);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
		}
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}
}

/**
 * returns WebGL renderer or null
 */
function get_renderer() {
	if (failed || !use_gl) {
		return null;
	}
	if (renderer != null && renderer.gl.isContextLost()) {
		//e.g. too many contexts created by effects
		renderer = null;
	}
	if (renderer == null) {
		try {
			renderer = new Renderer();
		}
		catch (error) {
			console.warn(error.message);
			failed = true;
		}
	}
	return renderer;
}

function copy_area(source, x, y, width, height) {
	var canvas = create_canvas(width, height);
	canvas.getContext('2d').drawImage(source, x, y, width, height, 0, 0, width, height);
	return canvas;
}

/**
 * turns WebGL on or off, for tests
 */
export function set_use_gl(enabled) {
	use_gl = enabled;
}

/**
 * Applies adjustment to pixels that are already in canvas. Transform of context is ignored.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} data layer.data, immutable
 * @param {object} options
 * @param {number} options.opacity 0-1
 * @param {string} options.mode blend mode, see BLEND_MODES
 * @param {{canvas: HTMLCanvasElement, x: int, y: int, width: int, height: int}} [options.mask] alpha = strength,
 *     area of ctx canvas covered by top left part of mask canvas. Nothing changes outside of it.
 */
export function adjust_canvas(ctx, data, options) {
	if (data == null || options.opacity <= 0) {
		return;
	}
	var program = programs.get(data);
	if (program === undefined) {
		program = compile_adjustment(data);
		programs.set(data, program);
	}
	var mode = BLEND_MODES.includes(options.mode) ? options.mode : 'source-over';
	if (program == null) {
		if (mode == 'source-over') {
			return;
		}
		//nothing is adjusted, but blending with itself changes colors
		program = identity = identity || get_identity();
	}
	run_program(ctx, program, mode, options);
}

/**
 * Blends pixels that are already in canvas with color, alpha does not change. Transform of context is ignored.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {int[]} color [r, g, b]
 * @param {object} options opacity and mode, same as in adjust_canvas()
 */
export function fill_color(ctx, color, options) {
	var key = color.join(',');
	if (fill_program == null || fill_program.key !== key) {
		//every value is replaced with the same one
		var lut = new Uint8Array(256 * 4);
		for (var i = 0; i < 256; i++) {
			lut.set([color[0], color[1], color[2], 255], i * 4);
		}
		fill_program = { key: key, lut: lut, hsl: null, color: null, preserve_luminosity: false };
	}
	run_program(ctx, fill_program, options.mode, options);
}

/**
 * Blends pixels that are already in canvas with image of same size, alpha of canvas does not change. Alpha of image is
 * strength. Transform of context is ignored.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement} image
 * @param {object} options opacity and mode, same as in adjust_canvas()
 */
export function blend_image(ctx, image, options) {
	if (options.opacity <= 0) {
		return;
	}
	identity = identity || get_identity();
	run_program(ctx, identity, BLEND_MODES.includes(options.mode) ? options.mode : 'source-over', {
		opacity: options.opacity,
		mask: { canvas: image, x: 0, y: 0, width: ctx.canvas.width, height: ctx.canvas.height },
		mask_color: true,
	});
}

/**
 * changes canvas with compiled adjustment
 */
function run_program(ctx, program, mode, options) {
	var mask = options.mask || null;
	var area = mask || { x: 0, y: 0, width: ctx.canvas.width, height: ctx.canvas.height };
	if (area.width <= 0 || area.height <= 0) {
		return;
	}
	var gl_renderer = get_renderer();
	var tile = gl_renderer ? gl_renderer.max_size : TILE_SIZE;
	if (gl_renderer) {
		gl_renderer.set_program(program, { opacity: options.opacity, mode: mode, mask: mask, mask_color: options.mask_color });
	}

	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = 'source-over';
	ctx.filter = 'none';
	ctx.shadowColor = 'transparent';
	for (var top = 0; top < area.height; top += tile) {
		for (var left = 0; left < area.width; left += tile) {
			var x = area.x + left;
			var y = area.y + top;
			var width = Math.min(tile, area.width - left);
			var height = Math.min(tile, area.height - top);
			if (gl_renderer) {
				var whole = width == ctx.canvas.width && height == ctx.canvas.height;
				var source = whole ? ctx.canvas : copy_area(ctx.canvas, x, y, width, height);
				var mask_source = null;
				if (mask != null) {
					mask_source = width == mask.canvas.width && height == mask.canvas.height
						? mask.canvas : copy_area(mask.canvas, left, top, width, height);
				}
				gl_renderer.render(source, mask_source, width, height);
				ctx.clearRect(x, y, width, height);
				ctx.drawImage(gl_renderer.canvas, 0, 0, width, height, x, y, width, height);
			}
			else {
				var image_data = ctx.getImageData(x, y, width, height);
				apply_adjustment(image_data.data, program, {
					opacity: options.opacity,
					mode: mode,
					mask: mask ? mask.canvas.getContext('2d').getImageData(left, top, width, height).data : null,
					mask_color: options.mask_color,
				});
				ctx.putImageData(image_data, x, y);
			}
		}
	}
	ctx.restore();
}

function get_identity() {
	var lut = new Uint8Array(256 * 4);
	for (var i = 0; i < lut.length; i++) {
		lut[i] = i % 4 == 3 ? 255 : i >> 2;
	}
	return { lut: lut, hsl: null, color: null, preserve_luminosity: false };
}
