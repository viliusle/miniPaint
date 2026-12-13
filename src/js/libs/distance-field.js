/*
 * Draws areas at some distance from the edge of image shape (its alpha), used for layer styles: stroke, glow spread.
 * Works in WebGL2 (jump flooding), or on CPU if it is not available. Both use same definitions:
 *
 * - coverage: alpha divided by max alpha of 3x3 pixels around (at least 0.5), so edge of half transparent shape is also
 *   found at its border. Pixel is inside of shape if coverage is at least 0.5.
 * - edge points: places between pixels where coverage is 0.5, so edge of anti-aliased shape is more exact than 1 pixel.
 * - distance: from pixel center to the nearest edge point, negative inside.
 */

import { create_canvas } from './layer-image.js';

//bigger images are processed in tiles
const TILE_SIZE = 2048;
//distance where there is no edge nearby
const FAR = 1e6;

const VERTEX_SHADER = `#version 300 es
void main() {
	gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

const COVERAGE = `
uniform sampler2D image;
uniform ivec2 size;
float alpha(ivec2 p) {
	return texelFetch(image, clamp(p, ivec2(0), size - 1), 0).a;
}
float coverage(ivec2 p) {
	float highest = 0.5;
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			highest = max(highest, alpha(p + ivec2(x, y)));
		}
	}
	return alpha(p) / highest;
}`;

//pixel -> nearest edge point between it and its 4 neighbours
const SEED_SHADER = `#version 300 es
precision highp float;
precision highp int;
out uvec2 result;
${COVERAGE}
float crossing(float here, float before, float after) {
	float position = ${FAR.toFixed(1)};
	if ((here >= 0.5) != (after >= 0.5)) {
		position = (here - 0.5) / (here - after);
	}
	if ((here >= 0.5) != (before >= 0.5)) {
		float other = (here - 0.5) / (here - before);
		if (other < position) position = -other;
	}
	return position;
}
void main() {
	ivec2 p = ivec2(gl_FragCoord.xy);
	float here = coverage(p);
	float x = crossing(here, coverage(p - ivec2(1, 0)), coverage(p + ivec2(1, 0)));
	float y = crossing(here, coverage(p - ivec2(0, 1)), coverage(p + ivec2(0, 1)));
	bool has_x = abs(x) < 2.0;
	bool has_y = abs(y) < 2.0;
	vec2 point = vec2(-${FAR.toFixed(1)});
	if (has_x && has_y) {
		//nearest point of line through both
		float length2 = x * x + y * y;
		point = vec2(p) + (length2 > 0.0 ? vec2(x * y * y, y * x * x) / length2 : vec2(0.0));
	}
	else if (has_x) point = vec2(p) + vec2(x, 0.0);
	else if (has_y) point = vec2(p) + vec2(0.0, y);
	result = floatBitsToUint(point);
}`;

const JUMP_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D points;
uniform ivec2 size;
uniform int jump;
out uvec2 result;
void main() {
	ivec2 p = ivec2(gl_FragCoord.xy);
	float best = 1e30;
	for (int y = -1; y <= 1; y++) {
		for (int x = -1; x <= 1; x++) {
			ivec2 q = p + ivec2(x, y) * jump;
			if (any(lessThan(q, ivec2(0))) || any(greaterThanEqual(q, size))) continue;
			uvec2 value = texelFetch(points, q, 0).rg;
			vec2 delta = uintBitsToFloat(value) - vec2(p);
			float distance2 = dot(delta, delta);
			if (distance2 < best) {
				best = distance2;
				result = value;
			}
		}
	}
}`;

//bevel: height of surface from distance to the edge, lit from direction of light. Same as get_bevel_strength().
//Direction of slope is from smoothed distances: each edge point has small error, and many pixels use the same point.
const BEVEL_PROFILES = ['inner', 'outer', 'emboss', 'pillow'];
const SMOOTH_RADIUS = 7;
const SMOOTH_WEIGHTS = (() => {
	var sigma = 2.5;
	var weights = [];
	for (var i = 0; i <= SMOOTH_RADIUS; i++) {
		weights.push(Math.exp(-i * i / (2 * sigma * sigma)));
	}
	var sum = weights.reduce((total, value, i) => total + (i == 0 ? value : value * 2), 0);
	return weights.map((value) => value / sum);
})();

const BEVEL_GLSL = `
float bevel_slope(float d) {
	float s = bevel_size;
	float t;
	float change = -1.0 / s;
	float height = s;
	if (bevel_profile == 0) t = -d / s;
	else if (bevel_profile == 1) t = 1.0 - d / s;
	else if (bevel_profile == 2) t = 0.5 - d / s;
	else {
		t = abs(d) * 2.0 / s;
		change = (d < 0.0 ? -2.0 : 2.0) / s;
		height = s * 0.5;
	}
	if (t <= 0.0 || t >= 1.0) return 0.0;
	return 2.0 * (1.0 - t) * change * height * bevel_depth;
}
float smooth_distance(ivec2 p) {
	return uintBitsToFloat(texelFetch(smooth_values, clamp(p, ivec2(0), size - 1), 0).r);
}
float bevel(ivec2 p) {
	vec2 gradient = vec2(smooth_distance(p + ivec2(1, 0)) - smooth_distance(p - ivec2(1, 0)),
		smooth_distance(p + ivec2(0, 1)) - smooth_distance(p - ivec2(0, 1)));
	float gradient_length = length(gradient);
	vec2 direction = gradient_length > 1e-4 ? gradient / gradient_length : vec2(0.0);
	vec2 slope = bevel_slope(signed_distance(p)) * direction;
	float shade = dot(normalize(vec3(-slope, 1.0)), light) - light.z;
	return bevel_part > 0.0 ? clamp(shade / max(1.0 - light.z, 0.05), 0.0, 1.0) : clamp(-shade / max(light.z, 0.05), 0.0, 1.0);
}`;

//signed distance, limited, for smoothing
const DISTANCE_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D points;
uniform float limit;
out uint result;
${COVERAGE}
void main() {
	ivec2 p = ivec2(gl_FragCoord.xy);
	float value = min(distance(uintBitsToFloat(texelFetch(points, p, 0).rg), vec2(p)), ${FAR.toFixed(1)});
	if (coverage(p) >= 0.5) value = -value;
	result = floatBitsToUint(clamp(value, -limit, limit));
}`;

//gaussian blur in one direction
const SMOOTH_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D values;
uniform ivec2 size;
uniform ivec2 step;
uniform float weights[${SMOOTH_RADIUS + 1}];
out uint result;
float value(ivec2 p) {
	return uintBitsToFloat(texelFetch(values, clamp(p, ivec2(0), size - 1), 0).r);
}
void main() {
	ivec2 p = ivec2(gl_FragCoord.xy);
	float sum = value(p) * weights[0];
	for (int i = 1; i <= ${SMOOTH_RADIUS}; i++) {
		sum += (value(p + step * i) + value(p - step * i)) * weights[i];
	}
	result = floatBitsToUint(sum);
}`;

/**
 * CPU version of bevel in BEVEL_GLSL
 *
 * @param {number} d signed distance
 * @param {number} direction_x direction of distance growth, unit vector or 0
 * @param {number} direction_y
 * @param {object} bevel see draw_bands()
 * @returns {number} 0-1
 */
function get_bevel_strength(d, direction_x, direction_y, bevel) {
	var profile = BEVEL_PROFILES.indexOf(bevel.profile);
	var s = bevel.size;
	var t;
	var change = -1 / s;
	var height = s;
	if (profile == 0) t = -d / s;
	else if (profile == 1) t = 1 - d / s;
	else if (profile == 2) t = 0.5 - d / s;
	else {
		t = Math.abs(d) * 2 / s;
		change = (d < 0 ? -2 : 2) / s;
		height = s * 0.5;
	}
	var slope = t <= 0 || t >= 1 ? 0 : 2 * (1 - t) * change * height * bevel.depth;
	var dx = slope * direction_x;
	var dy = slope * direction_y;
	var light = bevel.light;
	var shade = (-dx * light[0] - dy * light[1] + light[2]) / Math.hypot(dx, dy, 1) - light[2];
	var strength = bevel.part == 'highlight' ? shade / Math.max(1 - light[2], 0.05) : -shade / Math.max(light[2], 0.05);
	return Math.min(1, Math.max(0, strength));
}

/**
 * CPU version of DISTANCE_SHADER and SMOOTH_SHADER
 *
 * @param {Float32Array} distances
 * @returns {Float32Array}
 */
function smooth_distances(distances, width, height, limit) {
	var source = distances.map((value) => Math.min(limit, Math.max(-limit, value)));
	var target = new Float32Array(source.length);
	for (var [step_x, step_y] of [[1, 0], [0, 1]]) {
		for (var y = 0; y < height; y++) {
			for (var x = 0; x < width; x++) {
				var sum = source[y * width + x] * SMOOTH_WEIGHTS[0];
				for (var i = 1; i <= SMOOTH_RADIUS; i++) {
					var x1 = Math.min(width - 1, x + step_x * i);
					var y1 = Math.min(height - 1, y + step_y * i);
					var x2 = Math.max(0, x - step_x * i);
					var y2 = Math.max(0, y - step_y * i);
					sum += (source[y1 * width + x1] + source[y2 * width + x2]) * SMOOTH_WEIGHTS[i];
				}
				target[y * width + x] = sum;
			}
		}
		[source, target] = [target, source];
	}
	return source;
}

/**
 * returns how far smoothed distances are needed
 */
function get_smooth_limit(bevel) {
	return Math.ceil(bevel.size) + SMOOTH_RADIUS + 2;
}

const BAND_SHADER = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D points;
uniform int canvas_height;
uniform vec2 band;
uniform vec3 color;
uniform bool use_alpha;
uniform int bevel_profile; //-1 - not bevel
uniform float bevel_size;
uniform float bevel_depth;
uniform vec3 light;
uniform float bevel_part;
uniform usampler2D smooth_values;
out vec4 result;
${COVERAGE}
float signed_distance(ivec2 p) {
	p = clamp(p, ivec2(0), size - 1);
	float value = min(distance(uintBitsToFloat(texelFetch(points, p, 0).rg), vec2(p)), ${FAR.toFixed(1)});
	return coverage(p) >= 0.5 ? -value : value;
}
${BEVEL_GLSL}
void main() {
	ivec2 p = ivec2(int(gl_FragCoord.x), canvas_height - 1 - int(gl_FragCoord.y));
	float strength;
	if (bevel_profile >= 0) {
		strength = bevel(p);
	}
	else {
		float value = signed_distance(p);
		strength = clamp(band.y - value + 0.5, 0.0, 1.0) * clamp(value - band.x + 0.5, 0.0, 1.0);
	}
	if (use_alpha) strength *= alpha(p);
	result = vec4(color * strength, strength);
}`;

var renderer = null;
var failed = false; //WebGL2 does not work here, CPU is used
var use_gl = true;

class Renderer {

	constructor() {
		this.canvas = create_canvas(1, 1);
		var gl = this.gl = this.canvas.getContext('webgl2', {
			alpha: true, premultipliedAlpha: true, depth: false, stencil: false, antialias: false,
		});
		if (gl == null) {
			throw new Error('WebGL2 is not supported');
		}
		this.programs = {
			seed: this.create_program(SEED_SHADER, ['image', 'size']),
			jump: this.create_program(JUMP_SHADER, ['points', 'size', 'jump']),
			band: this.create_program(BAND_SHADER, ['image', 'size', 'points', 'canvas_height', 'band', 'color', 'use_alpha',
				'bevel_profile', 'bevel_size', 'bevel_depth', 'light', 'bevel_part', 'smooth_values']),
			distance: this.create_program(DISTANCE_SHADER, ['image', 'size', 'points', 'limit']),
			smooth: this.create_program(SMOOTH_SHADER, ['values', 'size', 'step', 'weights']),
		};
		gl.bindVertexArray(gl.createVertexArray());
		gl.disable(gl.BLEND);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
		this.image = this.create_texture();
		//2 textures with edge points, one is read while other is written
		this.points = [0, 1].map(() => ({ texture: this.create_texture(), framebuffer: gl.createFramebuffer() }));
		//2 textures with smoothed distances, for bevel
		this.smooth = [0, 1].map(() => ({ texture: this.create_texture(), framebuffer: gl.createFramebuffer() }));
		this.smooth_limit = null;
		this.points_width = 0;
		this.points_height = 0;
	}

	create_program(fragment_shader, uniforms) {
		var gl = this.gl;
		var program = gl.createProgram();
		for (var [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, fragment_shader]]) {
			var shader = gl.createShader(type);
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error('Can not create distance field shader: ' + gl.getProgramInfoLog(program)
				+ gl.getShaderInfoLog(shader));
		}
		var result = { program: program };
		for (var name of uniforms) {
			result[name] = gl.getUniformLocation(program, name);
		}
		return result;
	}

	create_texture() {
		var gl = this.gl;
		var texture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		return texture;
	}

	set_size(width, height) {
		var gl = this.gl;
		if (this.canvas.width < width || this.canvas.height < height) {
			//only grows: main canvas and small previews are rendered one after another
			this.canvas.width = Math.max(this.canvas.width, width);
			this.canvas.height = Math.max(this.canvas.height, height);
		}
		if (this.points_width < width || this.points_height < height) {
			this.points_width = Math.max(this.points_width, width);
			this.points_height = Math.max(this.points_height, height);
			for (var item of this.points) {
				gl.bindTexture(gl.TEXTURE_2D, item.texture);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32UI, this.points_width, this.points_height, 0, gl.RG_INTEGER,
					gl.UNSIGNED_INT, null);
				gl.bindFramebuffer(gl.FRAMEBUFFER, item.framebuffer);
				gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, item.texture, 0);
			}
			for (var item of this.smooth) {
				gl.bindTexture(gl.TEXTURE_2D, item.texture);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, this.points_width, this.points_height, 0, gl.RED_INTEGER,
					gl.UNSIGNED_INT, null);
				gl.bindFramebuffer(gl.FRAMEBUFFER, item.framebuffer);
				gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, item.texture, 0);
			}
		}
	}

	/**
	 * finds nearest edge points, up to given distance
	 */
	load(source, width, height, radius) {
		var gl = this.gl;
		var { seed, jump } = this.programs;
		this.width = width;
		this.height = height;
		this.smooth_limit = null;
		this.set_size(width, height);

		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.image);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
		gl.viewport(0, 0, width, height);

		gl.useProgram(seed.program);
		gl.uniform1i(seed.image, 0);
		gl.uniform2i(seed.size, width, height);
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.points[0].framebuffer);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, null);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		gl.useProgram(jump.program);
		gl.uniform1i(jump.points, 1);
		gl.uniform2i(jump.size, width, height);
		var steps = [];
		for (var step = 2 ** Math.ceil(Math.log2(Math.max(1, radius))); step >= 1; step /= 2) {
			steps.push(step);
		}
		//more steps at the end fix most of wrong pixels
		steps.push(2, 1);
		for (var value of steps) {
			gl.bindTexture(gl.TEXTURE_2D, this.points[0].texture);
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.points[1].framebuffer);
			gl.uniform1i(jump.jump, value);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			this.points.reverse();
		}
		gl.bindTexture(gl.TEXTURE_2D, this.points[0].texture);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	/**
	 * draws band in top left corner of canvas
	 *
	 * @returns {HTMLCanvasElement}
	 */
	/**
	 * writes smoothed distances to this.smooth[0], see SMOOTH_SHADER
	 */
	prepare_smooth(limit) {
		if (this.smooth_limit === limit) {
			return;
		}
		this.smooth_limit = limit;
		var gl = this.gl;
		var { distance, smooth } = this.programs;
		gl.viewport(0, 0, this.width, this.height);
		gl.useProgram(distance.program);
		gl.uniform1i(distance.image, 0);
		gl.uniform1i(distance.points, 1);
		gl.uniform2i(distance.size, this.width, this.height);
		gl.uniform1f(distance.limit, limit);
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.smooth[0].framebuffer);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		gl.useProgram(smooth.program);
		gl.uniform1i(smooth.values, 2);
		gl.uniform2i(smooth.size, this.width, this.height);
		gl.uniform1fv(smooth.weights, SMOOTH_WEIGHTS);
		gl.activeTexture(gl.TEXTURE2);
		for (var [from, to, step] of [[0, 1, [1, 0]], [1, 0, [0, 1]]]) {
			gl.bindTexture(gl.TEXTURE_2D, this.smooth[from].texture);
			gl.bindFramebuffer(gl.FRAMEBUFFER, this.smooth[to].framebuffer);
			gl.uniform2i(smooth.step, ...step);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		}
		gl.bindTexture(gl.TEXTURE_2D, this.smooth[0].texture);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}

	get_band(band) {
		var gl = this.gl;
		var program = this.programs.band;
		if (band.bevel) {
			this.prepare_smooth(get_smooth_limit(band.bevel));
		}
		var color = band.color;
		gl.viewport(0, this.canvas.height - this.height, this.width, this.height);
		gl.useProgram(program.program);
		gl.uniform1i(program.image, 0);
		gl.uniform1i(program.points, 1);
		gl.uniform1i(program.smooth_values, 2);
		gl.uniform2i(program.size, this.width, this.height);
		gl.uniform1i(program.canvas_height, this.canvas.height);
		gl.uniform2f(program.band, Math.max(-FAR * 10, band.from), Math.min(FAR * 10, band.to));
		gl.uniform3f(program.color, color[0] / 255, color[1] / 255, color[2] / 255);
		gl.uniform1i(program.use_alpha, band.use_alpha ? 1 : 0);
		var bevel = band.bevel;
		gl.uniform1i(program.bevel_profile, bevel ? BEVEL_PROFILES.indexOf(bevel.profile) : -1);
		if (bevel) {
			gl.uniform1f(program.bevel_size, bevel.size);
			gl.uniform1f(program.bevel_depth, bevel.depth);
			gl.uniform3f(program.light, ...bevel.light);
			gl.uniform1f(program.bevel_part, bevel.part == 'highlight' ? 1 : -1);
		}
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		return this.canvas;
	}
}

/**
 * same on CPU
 */
class Cpu_renderer {

	load(source, width, height) {
		this.width = width;
		this.height = height;
		var pixels = source.getContext('2d').getImageData(0, 0, width, height).data;
		var alpha = this.alpha = new Float32Array(width * height);
		for (var i = 0; i < alpha.length; i++) {
			alpha[i] = pixels[i * 4 + 3] / 255;
		}
		this.distance = get_distances(alpha, width, height);
		this.smooth = null;
	}

	get_band(band) {
		var canvas = create_canvas(this.width, this.height);
		var ctx = canvas.getContext('2d');
		var image_data = ctx.createImageData(this.width, this.height);
		var data = image_data.data;
		var limit = (value) => Math.min(1, Math.max(0, value));
		var { width, height, distance } = this;
		var smooth = null;
		if (band.bevel) {
			var smooth_limit = get_smooth_limit(band.bevel);
			if (this.smooth == null || this.smooth_limit !== smooth_limit) {
				this.smooth = smooth_distances(distance, width, height, smooth_limit);
				this.smooth_limit = smooth_limit;
			}
			smooth = this.smooth;
		}
		var get_smooth = (x, y) => smooth[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
		for (var i = 0; i < this.distance.length; i++) {
			var strength;
			if (band.bevel) {
				var x = i % width;
				var y = Math.floor(i / width);
				var gradient_x = get_smooth(x + 1, y) - get_smooth(x - 1, y);
				var gradient_y = get_smooth(x, y + 1) - get_smooth(x, y - 1);
				var length = Math.hypot(gradient_x, gradient_y);
				strength = length > 1e-4
					? get_bevel_strength(distance[i], gradient_x / length, gradient_y / length, band.bevel)
					: get_bevel_strength(distance[i], 0, 0, band.bevel);
			}
			else {
				strength = limit(band.to - this.distance[i] + 0.5) * limit(this.distance[i] - band.from + 0.5);
			}
			data[i * 4] = band.color[0];
			data[i * 4 + 1] = band.color[1];
			data[i * 4 + 2] = band.color[2];
			data[i * 4 + 3] = Math.round(strength * (band.use_alpha ? this.alpha[i] : 1) * 255);
		}
		ctx.putImageData(image_data, 0, 0);
		return canvas;
	}
}

/**
 * returns position between pixels where coverage is 0.5, relative to pixel, or null
 */
function get_crossing(here, before, after) {
	var position = null;
	if ((here >= 0.5) != (after >= 0.5)) {
		position = (here - 0.5) / (here - after);
	}
	if ((here >= 0.5) != (before >= 0.5)) {
		var other = (here - 0.5) / (here - before);
		if (position == null || other < position) {
			position = -other;
		}
	}
	return position;
}

/**
 * returns distances to edge of shape, see comment at the top
 *
 * @param {Float32Array} alpha 0-1
 * @param {int} width
 * @param {int} height
 * @returns {Float32Array} negative inside of shape
 */
export function get_distances(alpha, width, height) {
	var coverage = new Float32Array(alpha.length);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let highest = 0.5;
			for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++) {
				for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) {
					highest = Math.max(highest, alpha[j * width + i]);
				}
			}
			coverage[y * width + x] = alpha[y * width + x] / highest;
		}
	}

	//nearest edge points
	var points_x = new Float32Array(alpha.length);
	var points_y = new Float32Array(alpha.length);
	var distances = new Float32Array(alpha.length).fill(Infinity); //squared
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let index = y * width + x;
			let here = coverage[index];
			let dx = get_crossing(here, x > 0 ? coverage[index - 1] : here, x < width - 1 ? coverage[index + 1] : here);
			let dy = get_crossing(here, y > 0 ? coverage[index - width] : here, y < height - 1 ? coverage[index + width] : here);
			if (dx == null && dy == null) {
				continue;
			}
			if (dx != null && dy != null) {
				let length2 = dx * dx + dy * dy || 1;
				[dx, dy] = [dx * dy * dy / length2, dy * dx * dx / length2];
			}
			points_x[index] = x + (dx || 0);
			points_y[index] = y + (dy || 0);
			distances[index] = (dx || 0) ** 2 + (dy || 0) ** 2;
		}
	}

	//take points from neighbours: down and up, each row to the right and to the left
	var check = function (x, y, index, i, j) {
		if (i < 0 || i >= width || j < 0 || j >= height) {
			return;
		}
		var other = j * width + i;
		if (distances[other] === Infinity) {
			return;
		}
		var value = (points_x[other] - x) ** 2 + (points_y[other] - y) ** 2;
		if (value < distances[index]) {
			distances[index] = value;
			points_x[index] = points_x[other];
			points_y[index] = points_y[other];
		}
	};
	for (let direction of [1, -1]) {
		for (let row = 0; row < height; row++) {
			let y = direction == 1 ? row : height - 1 - row;
			for (let x = 0; x < width; x++) {
				let index = y * width + x;
				check(x, y, index, x - 1, y);
				check(x, y, index, x - 1, y - direction);
				check(x, y, index, x, y - direction);
				check(x, y, index, x + 1, y - direction);
			}
			for (let x = width - 2; x >= 0; x--) {
				check(x, y, y * width + x, x + 1, y);
			}
		}
	}
	for (let i = 0; i < distances.length; i++) {
		let distance = Math.min(FAR, Math.sqrt(distances[i]));
		distances[i] = coverage[i] >= 0.5 ? -distance : distance;
	}
	return distances;
}

function get_renderer() {
	if (failed || !use_gl) {
		return new Cpu_renderer();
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
			return new Cpu_renderer();
		}
	}
	return renderer;
}

/**
 * turns WebGL on or off, for tests
 */
export function set_use_gl(enabled) {
	use_gl = enabled;
}

/**
 * Draws areas at given distance from the edge of shape. Shape that touches border of canvas is treated as continuing
 * outside of it.
 *
 * @param {HTMLCanvasElement} source its alpha is the shape
 * @param {number} radius the biggest distance used in bands, px
 * @param {object[]} bands
 * @param {CanvasRenderingContext2D} bands[].ctx target, same size as source
 * @param {number} bands[].from distance from the edge, negative inside of shape, can be infinite
 * @param {number} bands[].to
 * @param {int[]} bands[].color [r, g, b]
 * @param {boolean} [bands[].use_alpha] multiply by alpha of source
 * @param {object} [bands[].bevel] instead of from and to: light of surface whose height depends on distance from the edge
 * @param {string} bands[].bevel.profile inner (inside of shape), outer, emboss (half inside), pillow (lowest at edge)
 * @param {number} bands[].bevel.size px
 * @param {number} bands[].bevel.depth multiplier of height, negative - surface goes down
 * @param {number[]} bands[].bevel.light [x, y, z] unit vector to light, y goes down
 * @param {string} bands[].bevel.part highlight or shadow
 */
export function draw_bands(source, radius, bands) {
	var current = get_renderer();
	//bevel also uses smoothed distances around pixel
	var margin = Math.ceil(radius) + 3 + (bands.some((band) => band.bevel) ? SMOOTH_RADIUS + 2 : 0);
	var step = Math.max(TILE_SIZE, margin * 4) - margin * 2;
	for (var y = 0; y < source.height; y += step) {
		for (var x = 0; x < source.width; x += step) {
			var left = Math.max(0, x - margin);
			var top = Math.max(0, y - margin);
			var width = Math.min(source.width, x + step + margin) - left;
			var height = Math.min(source.height, y + step + margin) - top;
			var tile = source;
			if (width != source.width || height != source.height) {
				tile = create_canvas(width, height);
				tile.getContext('2d').drawImage(source, left, top, width, height, 0, 0, width, height);
			}
			current.load(tile, width, height, margin);
			var draw_width = Math.min(step, source.width - x);
			var draw_height = Math.min(step, source.height - y);
			for (var band of bands) {
				band.ctx.drawImage(current.get_band(band), x - left, y - top, draw_width, draw_height,
					x, y, draw_width, draw_height);
			}
		}
	}
}
