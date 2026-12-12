/*
 * Draws image transformed by free transform, with WebGL2, or on CPU (transform-mesh.js) if it is not available. Sampling must
 * match transform-mesh.js.
 */

import { create_mesh, draw_mesh, is_parallelogram } from './transform-mesh.js';
import { create_canvas, get_source_size } from './layer-image.js';

//bigger results are drawn in tiles
const TILE_SIZE = 4096;

const VERTEX_SHADER = `#version 300 es
in vec3 position; //document, multiplied by w
in vec2 image_position;
uniform vec4 area; //document position and size of result
out vec2 uv;
void main() {
	uv = image_position;
	//division by w is done by GPU, so image_position is interpolated with correct perspective
	vec2 point = (position.xy - area.xy * position.z) * 2.0 / area.zw - position.z;
	gl_Position = vec4(point.x, -point.y, 0.0, position.z);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D image;
uniform bool soft_edges;
out vec4 color;
void main() {
	//a little sharper than default
	color = texture(image, uv, -0.5);
	if (soft_edges) {
		vec2 pixel = vec2(length(vec2(dFdx(uv.x), dFdy(uv.x))), length(vec2(dFdx(uv.y), dFdy(uv.y))));
		vec2 coverage = clamp(min(uv, 1.0 - uv) / pixel + 0.5, 0.0, 1.0);
		color *= coverage.x * coverage.y;
	}
}`;

var renderer = null;
var failed = false;
var use_gl = true;

class Renderer {

	constructor() {
		this.canvas = create_canvas(1, 1);
		var gl = this.gl = this.canvas.getContext('webgl2', {
			alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true,
		});
		if (!gl) {
			throw new Error('WebGL2 is not available, free transform uses CPU.');
		}
		var program = gl.createProgram();
		for (let [type, code] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]]) {
			let shader = gl.createShader(type);
			gl.shaderSource(shader, code);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
				throw new Error('Free transform shader: ' + gl.getShaderInfoLog(shader));
			}
			gl.attachShader(program, shader);
		}
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error('Free transform shader: ' + gl.getProgramInfoLog(program));
		}
		gl.useProgram(program);
		this.area = gl.getUniformLocation(program, 'area');
		this.soft_edges = gl.getUniformLocation(program, 'soft_edges');

		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
		for (let [name, size, offset] of [['position', 3, 0], ['image_position', 2, 12]]) {
			let location = gl.getAttribLocation(program, name);
			gl.enableVertexAttribArray(location);
			gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset);
		}
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
		gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		var extension = gl.getExtension('EXT_texture_filter_anisotropic');
		if (extension) {
			gl.texParameterf(gl.TEXTURE_2D, extension.TEXTURE_MAX_ANISOTROPY_EXT,
				Math.min(8, gl.getParameter(extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
		}
		this.max_texture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
		this.max_size = Math.min(TILE_SIZE, this.max_texture, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
		this.source = null;
	}

	set_source(source) {
		if (this.source === source) {
			return;
		}
		var gl = this.gl;
		var size = get_source_size(source);
		var scale = Math.min(1, this.max_texture / Math.max(size.width, size.height));
		var image = scale < 1 ? resize(source, size.width * scale, size.height * scale) : source;
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
		gl.generateMipmap(gl.TEXTURE_2D);
		this.source = source;
	}

	/**
	 * draws part of document in top left corner of this.canvas
	 */
	render(mesh, area, scale, soft_edges) {
		var gl = this.gl;
		if (this.canvas.width < area.width || this.canvas.height < area.height) {
			this.canvas.width = Math.max(this.canvas.width, area.width);
			this.canvas.height = Math.max(this.canvas.height, area.height);
		}
		gl.viewport(0, this.canvas.height - area.height, area.width, area.height);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.uniform4f(this.area, area.x, area.y, area.width / scale, area.height / scale);
		gl.uniform1i(this.soft_edges, soft_edges ? 1 : 0);
		gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STREAM_DRAW);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indexes, gl.STREAM_DRAW);
		gl.drawElements(gl.TRIANGLES, mesh.indexes.length, gl.UNSIGNED_SHORT, 0);
	}

	release() {
		this.source = null;
		this.canvas.width = 1;
		this.canvas.height = 1;
		this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, 1, 1, 0, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4));
	}
}

function get_renderer() {
	if (failed || !use_gl) {
		return null;
	}
	if (renderer != null && renderer.gl.isContextLost()) {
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

function resize(source, width, height) {
	var canvas = create_canvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
	var ctx = canvas.getContext('2d');
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
	return canvas;
}

/**
 * turns WebGL on or off, for tests
 */
export function set_use_gl(enabled) {
	use_gl = enabled;
}

/**
 * releases memory of last source image
 */
export function release_transform() {
	if (renderer != null && !renderer.gl.isContextLost()) {
		renderer.release();
	}
}

/**
 * Draws transformed image.
 *
 * @param {CanvasImageSource} source not changed later: last one is kept on GPU until release_transform()
 * @param {{quad: number[][], warp: number[][]|null}} shape see transform-mesh.js
 * @param {{x: int, y: int, width: int, height: int}} rect area of document
 * @param {number} [scale] result pixels in 1 document pixel
 * @param {boolean} [soft_edges] false for layer mask: it continues outside of image, because edges of image are already soft
 * @returns {HTMLCanvasElement} rect size, multiplied by scale
 */
export function transform_image(source, shape, rect, scale = 1, soft_edges = true) {
	var canvas = create_canvas(Math.max(1, Math.ceil(rect.width * scale)), Math.max(1, Math.ceil(rect.height * scale)));
	var ctx = canvas.getContext('2d');
	var size = get_source_size(source);

	if (soft_edges && shape.warp == null && is_parallelogram(shape.quad)) {
		//simple transformation, canvas does it better
		var [p0, p1, , p3] = shape.quad;
		ctx.imageSmoothingQuality = 'high';
		ctx.setTransform(scale, 0, 0, scale, -rect.x * scale, -rect.y * scale);
		ctx.transform((p1[0] - p0[0]) / size.width, (p1[1] - p0[1]) / size.width,
			(p3[0] - p0[0]) / size.height, (p3[1] - p0[1]) / size.height, p0[0], p0[1]);
		ctx.drawImage(source, 0, 0);
		return canvas;
	}

	var mesh = create_mesh(shape, 2 / scale);
	if (mesh == null) {
		//without margin: margin can be behind horizon
		mesh = create_mesh(shape);
	}
	if (mesh == null) {
		return canvas;
	}
	var gl_renderer = get_renderer();
	var tile = gl_renderer ? gl_renderer.max_size : TILE_SIZE;
	var image = null;
	if (gl_renderer) {
		gl_renderer.set_source(source);
	}
	else {
		//much smaller result: source is also made smaller first, so all its pixels are used
		var [a, b, c, d] = shape.quad;
		var distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) * scale;
		var scale_x = Math.min(1, Math.max(distance(a, b), distance(c, d)) / size.width);
		var scale_y = Math.min(1, Math.max(distance(a, d), distance(b, c)) / size.height);
		var small = resize(source, size.width * scale_x, size.height * scale_y);
		image = small.getContext('2d').getImageData(0, 0, small.width, small.height);
	}
	for (var top = 0; top < canvas.height; top += tile) {
		for (var left = 0; left < canvas.width; left += tile) {
			var area = {
				x: rect.x + left / scale,
				y: rect.y + top / scale,
				width: Math.min(tile, canvas.width - left),
				height: Math.min(tile, canvas.height - top),
			};
			if (gl_renderer) {
				gl_renderer.render(mesh, area, scale, soft_edges);
				ctx.drawImage(gl_renderer.canvas, 0, 0, area.width, area.height, left, top, area.width, area.height);
			}
			else {
				ctx.putImageData(new ImageData(draw_mesh(image, mesh, area, scale, soft_edges), area.width, area.height), left, top);
			}
		}
	}
	return canvas;
}
