/*
 * Layer styles (shadows, glows, bevel, stroke, overlays): distances, rendering against references, WebGL and CPU give same
 * result, zoom, groups, clipping, masks, filters, render cache, dialogs, layers panel, resize, trim, raster, JSON.
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const STROKE = { size: 10, position: 'outside', color: '#ff0000', opacity: 100 };

/**
 * CPU distances from source file, in node
 */
function load_distances() {
	var code = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'libs', 'distance-field.js'), 'utf8');
	code = code.replace(/^import .*$/gm, '').replace(/^export /gm, '');
	return new Function(code + '\nreturn get_distances;')();
}

/**
 * opens app with transparent document 400x300 and green layer (id 10) on it, with given shape
 *
 * @param {string} shape rect (100x80 at 150,100), circle (radius 50 at 200,150), mixed
 */
async function setup(page, shape = 'rect', settings = {}) {
	const report = await h.open_app(page);
	await page.evaluate(async ({ shape, settings }) => {
		window.__canvas = function (width, height) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			return canvas;
		};
		var draw = {
			rect: (ctx) => ctx.fillRect(0, 0, 100, 80),
			circle: (ctx) => {
				ctx.beginPath();
				ctx.arc(50, 50, 50, 0, Math.PI * 2);
				ctx.fill();
			},
			mixed: (ctx) => {
				ctx.font = 'bold 70px Arial';
				ctx.fillText('Ag', 0, 60);
				ctx.globalAlpha = 0.4;
				ctx.beginPath();
				ctx.ellipse(130, 60, 25, 50, 0.6, 0, Math.PI * 2);
				ctx.fill();
				ctx.globalAlpha = 1;
				ctx.filter = 'blur(6px)';
				ctx.fillRect(30, 95, 60, 30);
			},
		}[shape];
		var size = { rect: [100, 80, 150, 100], circle: [100, 100, 150, 100], mixed: [200, 150, 100, 75] }[shape];
		var canvas = window.__canvas(size[0], size[1]);
		canvas.getContext('2d').fillStyle = '#00ff00';
		draw(canvas.getContext('2d'));
		window.AppConfig.TRANSPARENCY = true;
		await window.Layers.insert({ id: 9, name: 'Empty', type: 'image', data: window.__canvas(400, 300) });
		await window.Layers.insert(Object.assign({ id: 10, name: 'Shape', type: 'image', data: canvas,
			x: size[2], y: size[3] }, settings), false);

		window.__find = (id) => window.AppConfig.layers.find((layer) => layer.id == id);
		window.__pixels = function (styles, scale = 1) {
			if (styles !== undefined) {
				window.__find(10).styles = styles;
			}
			var result = window.__canvas(window.AppConfig.WIDTH * scale, window.AppConfig.HEIGHT * scale);
			var ctx = result.getContext('2d', { willReadFrequently: true });
			ctx.scale(scale, scale);
			window.Layers.render_objects(ctx, null, window.Layers.get_sorted_layers(), () => ctx.save());
			return ctx.getImageData(0, 0, result.width, result.height);
		};
		window.__difference = function (a, b) {
			var max = 0;
			for (var i = 0; i < a.data.length; i++) {
				max = Math.max(max, Math.abs(a.data[i] - b.data[i]));
			}
			return max;
		};
		window.__at = (image, x, y) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
	}, { shape, settings });
	await h.wait_idle(page);
	return report;
}

async function finish(page, report, allowed = []) {
	expect(report.errors).toEqual([]);
	const alerts = (await h.get_alert_errors(page)).filter((text) => !allowed.some((item) => text.includes(item)));
	expect(alerts).toEqual([]);
}

async function run_target(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	await page.waitForTimeout(150);
}

/** image data as array, to use in node */
async function get_pixels(page, styles) {
	return Buffer.from(await page.evaluate((styles) => {
		var data = window.__pixels(styles).data;
		var text = '';
		for (var i = 0; i < data.length; i += 8192) {
			text += String.fromCharCode.apply(null, data.subarray(i, i + 8192));
		}
		return btoa(text);
	}, styles), 'base64');
}

test('CPU distances match exact geometry', () => {
	const get_distances = load_distances();
	const size = 120;
	const radius = 30.3;
	const alpha = new Float32Array(size * size);
	//circle, alpha = covered part of pixel
	for (let i = 0; i < alpha.length; i++) {
		let covered = 0;
		for (let k = 0; k < 64; k++) {
			const x = i % size + (k % 8 + 0.5) / 8 - 60.2;
			const y = Math.floor(i / size) + (Math.floor(k / 8) + 0.5) / 8 - 59.6;
			covered += Math.hypot(x, y) < radius ? 1 / 64 : 0;
		}
		alpha[i] = covered;
	}
	for (const opacity of [1, 0.4]) {
		const distances = get_distances(alpha.map((value) => value * opacity), size, size);
		let max = 0;
		for (let i = 0; i < distances.length; i++) {
			const exact = Math.hypot(i % size + 0.5 - 60.2, Math.floor(i / size) + 0.5 - 59.6) - radius;
			max = Math.max(max, Math.abs(distances[i] - exact));
		}
		expect(max, 'opacity ' + opacity).toBeLessThan(opacity == 1 ? 0.3 : 0.4);
	}
	//no edges
	expect(get_distances(new Float32Array(9), 3, 3)[4]).toBe(1e6);
	expect(get_distances(new Float32Array(9).fill(1), 3, 3)[4]).toBe(-1e6);
});

test('stroke has exact size and position', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate((stroke) => {
		var result = {};
		for (var position of ['outside', 'center', 'inside']) {
			//row through the middle of rectangle, it starts at x = 150
			var image = window.__pixels({ stroke: { ...stroke, position: position } });
			var red = [];
			for (var x = 100; x < 200; x++) {
				var pixel = window.__at(image, x, 140);
				if (pixel.join() == '255,0,0,255') red.push(x);
				else if (pixel.join() != (x < 150 ? '0,0,0,0' : '0,255,0,255')) red.push('wrong ' + x + ': ' + pixel);
			}
			result[position] = [red[0], red[red.length - 1], red.length];
		}
		var half = window.__pixels({ stroke: { ...stroke, opacity: 50 } });
		result.opacity = window.__at(half, 145, 140)[3];
		result.unchanged = window.__at(half, 155, 140);
		return result;
	}, STROKE);
	expect(result).toEqual({
		outside: [140, 149, 10],
		center: [145, 154, 10],
		inside: [150, 159, 10],
		opacity: 128,
		unchanged: [0, 255, 0, 255],
	});
	await finish(page, report);
});

test('stroke of circle matches exact geometry', async ({ page }) => {
	const report = await setup(page, 'circle');
	for (const size of [1, 7, 40]) {
		const image = await get_pixels(page, { stroke: { ...STROKE, size: size } });
		let max = 0;
		for (let i = 0; i < 400 * 300; i++) {
			const distance = Math.hypot(i % 400 + 0.5 - 200, Math.floor(i / 400) + 0.5 - 150) - 50;
			const expected = 255 * Math.min(1, Math.max(0, size - distance + 0.5));
			max = Math.max(max, Math.abs(expected - image[i * 4 + 3]));
		}
		//0.15 px
		expect(max, 'size ' + size).toBeLessThan(38);
	}
	await finish(page, report);
});

test('stroke of complex shape equals CPU distances', async ({ page }) => {
	const get_distances = load_distances();
	const report = await setup(page, 'mixed');
	const shape = await get_pixels(page, null);
	const alpha = new Float32Array(400 * 300);
	for (let i = 0; i < alpha.length; i++) {
		alpha[i] = shape[i * 4 + 3] / 255;
	}
	const distances = get_distances(alpha, 400, 300);
	const limit = (value) => Math.min(1, Math.max(0, value));
	for (const size of [2, 15]) {
		const image = await get_pixels(page, { stroke: { ...STROKE, size: size } });
		let max = 0;
		let wrong = 0;
		for (let i = 0; i < alpha.length; i++) {
			const stroke = limit(size - distances[i] + 0.5) * limit(distances[i] + 1.5);
			const expected = 255 * (alpha[i] + (1 - alpha[i]) * stroke);
			const difference = Math.abs(expected - image[i * 4 + 3]);
			max = Math.max(max, difference);
			if (difference > 10) wrong++;
		}
		//CPU method sometimes does not find the nearest point, then distance is up to about 0.1 px too big
		expect(wrong, 'size ' + size).toBeLessThan(30);
		expect(max, 'size ' + size).toBeLessThan(40);
	}
	await finish(page, report);
});

test('CPU result equals WebGL result', async ({ page, browser }) => {
	const report = await setup(page, 'mixed');
	const cpu_page = await browser.newPage({ baseURL: test.info().project.use.baseURL, viewport: { width: 1400, height: 900 } });
	await cpu_page.addInitScript(() => {
		var get_context = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function (type, ...args) {
			return type == 'webgl2' || type == 'webgl' ? null : get_context.call(this, type, ...args);
		};
	});
	const cpu_report = await setup(cpu_page, 'mixed');
	for (const styles of [
		{ stroke: { ...STROKE, position: 'center' } },
		{ stroke: { ...STROKE, position: 'inside', size: 4 }, color_overlay: { color: '#0040ff', opacity: 60, composition: 'screen' } },
		{ outer_glow: { size: 30, spread: 40, color: '#ffff00', opacity: 80 } },
		{ drop_shadow: { distance: 10, spread: 30, size: 8 }, stroke: { ...STROKE, size: 3 } },
		{ inner_shadow: { distance: 6, choke: 20, size: 8, composition: 'multiply' }, inner_glow: { size: 10, source: 'center', composition: 'overlay' } },
		//bevel uses differences of distances, so small errors of CPU distances are bigger
		{ bevel: { style: 'inner', size: 12, soften: 2 }, limit: 150 },
		{ bevel: { style: 'emboss', size: 10, direction: 'down', highlight_composition: 'source-over' }, limit: 150 },
		{ bevel: { style: 'pillow', size: 8, depth: 300 }, gradient_overlay: { style: 'diamond', composition: 'difference' }, limit: 150 },
	]) {
		const limit = styles.limit || 30;
		delete styles.limit;
		const gpu = await get_pixels(page, styles);
		const cpu = await get_pixels(cpu_page, styles);
		let wrong = 0;
		for (let i = 0; i < gpu.length; i += 4) {
			//colors of almost transparent pixels are not exact
			if (Math.abs(gpu[i + 3] - cpu[i + 3]) > 5) wrong++;
			else if (gpu[i + 3] > 100 && [0, 1, 2].some((k) => Math.abs(gpu[i + k] - cpu[i + k]) > 8)) wrong++;
		}
		expect(wrong, JSON.stringify(styles)).toBeLessThan(limit);
	}
	await cpu_page.close();
	await finish(page, report);
	expect(cpu_report.errors).toEqual([]);
});

test('outer glow fades out from the edge and is not visible through layer', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(() => {
		var glow = { size: 30, spread: 0, color: '#ffff00', opacity: 100 };
		var image = window.__pixels({ outer_glow: glow });
		var alpha = (image, distance) => window.__at(image, 149 - distance, 140)[3];
		var steps = [0, 5, 10, 15, 20, 30, 45].map((distance) => alpha(image, distance));
		var spread = window.__pixels({ outer_glow: { ...glow, spread: 100 } });
		return {
			steps: steps,
			color: window.__at(image, 145, 140),
			inside: window.__at(image, 160, 140),
			spread: [alpha(spread, 0), alpha(spread, 29), alpha(spread, 30)],
		};
	});
	for (let i = 1; i < result.steps.length; i++) {
		expect(result.steps[i]).toBeLessThanOrEqual(result.steps[i - 1]);
	}
	expect(result.steps[0]).toBeGreaterThan(110);
	expect(result.steps[0]).toBeLessThan(130);
	expect(result.steps[5]).toBeLessThan(10);
	expect(result.steps[6]).toBe(0);
	expect(result.color[2]).toBe(0);
	expect(result.inside).toEqual([0, 255, 0, 255]);
	expect(result.spread).toEqual([255, 255, 0]);
	await finish(page, report);
});

test('color overlay: color, blend mode, alpha does not change', async ({ page }) => {
	const report = await setup(page, 'mixed');
	const result = await page.evaluate(() => {
		var overlay = { color: '#ff8040', opacity: 100, composition: 'source-over' };
		var plain = window.__pixels(null);
		var alpha_difference = 0;
		var colors = {};
		for (var [name, values] of Object.entries({ normal: {}, half: { opacity: 50 }, multiply: { composition: 'multiply' }, screen: { composition: 'screen' } })) {
			var image = window.__pixels({ color_overlay: { ...overlay, ...values } });
			for (var i = 3; i < image.data.length; i += 4) {
				alpha_difference = Math.max(alpha_difference, Math.abs(image.data[i] - plain.data[i]));
				if (plain.data[i] == 255 && !colors[name]) {
					colors[name] = Array.from(image.data.slice(i - 3, i));
				}
			}
		}
		return { alpha_difference, colors };
	});
	expect(result.alpha_difference).toBeLessThanOrEqual(1);
	const expected = { normal: [255, 128, 64], half: [128, 191, 32], multiply: [0, 128, 0], screen: [255, 255, 64] };
	for (const name in expected) {
		expected[name].forEach((value, i) => expect(Math.abs(result.colors[name][i] - value), name).toBeLessThanOrEqual(1));
	}
	await finish(page, report);
});

test('size follows zoom, part of layer outside of canvas is used', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate((stroke) => {
		var zoomed = window.__pixels({ stroke: stroke }, 3);
		var small = window.__pixels(undefined, 0.5);
		var layer = window.__find(10);
		layer.x = -50;
		layer.width = 600;
		layer.height = 80;
		//left and right edges are outside of canvas: no stroke there
		var outside = window.__pixels();
		layer.x = -105;
		layer.width = 100;
		//whole layer is outside, only stroke is visible
		var only_stroke = window.__pixels();
		return {
			zoomed: [416, 421, 449, 450].map((x) => window.__at(zoomed, x, 420).join()),
			small: [68, 71, 74, 76].map((x) => window.__at(small, x, 70).join()),
			outside: [[0, 140], [399, 140], [0, 95], [399, 185]].map(([x, y]) => window.__at(outside, x, y).join()),
			only_stroke: [0, 4, 5].map((x) => window.__at(only_stroke, x, 140).join()),
		};
	}, STROKE);
	const red = '255,0,0,255';
	const green = '0,255,0,255';
	expect(result).toEqual({
		zoomed: ['0,0,0,0', red, red, green],
		small: ['0,0,0,0', red, red, green],
		outside: [green, green, red, red],
		only_stroke: [red, red, '0,0,0,0'],
	});
	await finish(page, report);
});

test('layer opacity, mask, filters and shadow', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate((stroke) => {
		var layer = window.__find(10);
		var result = {};
		layer.opacity = 50;
		var image = window.__pixels({ stroke: stroke });
		result.opacity = [window.__at(image, 145, 140)[3], window.__at(image, 160, 140)[3]];
		layer.opacity = 100;

		//mask hides left half: stroke is around visible part
		var mask = window.__canvas(100, 80);
		mask.getContext('2d').fillRect(50, 0, 50, 80);
		layer.mask = mask;
		image = window.__pixels();
		result.mask = [145, 185, 189, 195, 205].map((x) => window.__at(image, x, 140).join());
		layer.mask = null;

		//filter changes layer, not stroke. Shadow is made from layer with stroke
		layer.filters = [{ id: 1, name: 'invert', params: { value: 100 } }, { id: 2, name: 'shadow', params: { x: 0, y: 40, value: 0, color: '#0000ff' } }];
		image = window.__pixels();
		result.filters = [window.__at(image, 160, 140), window.__at(image, 145, 140), window.__at(image, 145, 225)].map(String);
		return result;
	}, STROKE);
	expect(result.opacity).toEqual([128, 128]);
	expect(result.mask).toEqual(['0,0,0,0', '0,0,0,0', '0,0,0,0', '255,0,0,255', '0,255,0,255']);
	expect(result.filters).toEqual(['255,0,255,255', '255,0,0,255', '0,0,255,255']);
	await finish(page, report);
});

test('group, clipped layers and adjustment layers', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(async (stroke) => {
		var layers = window.Layers;
		var result = {};
		var fill = (width, height, color) => {
			var canvas = window.__canvas(width, height);
			canvas.getContext('2d').fillStyle = color;
			canvas.getContext('2d').fillRect(0, 0, width, height);
			return canvas;
		};
		//clipped image is under inside stroke, and does not change outside stroke
		await layers.insert({ id: 11, name: 'Clipped', type: 'image', data: fill(400, 300, '#0000ff'), composition: 'source-atop' }, false);
		var points = (image) => [145, 155, 170].map((x) => window.__at(image, x, 140).join());
		result.clipped_outside = points(window.__pixels({ stroke: stroke }));
		result.clipped_inside = points(window.__pixels({ stroke: { ...stroke, position: 'inside' } }));
		window.__find(10).opacity = 50;
		result.clipped_opacity = points(window.__pixels({ stroke: stroke }));
		window.__find(10).opacity = 100;
		window.__find(11).visible = false;
		result.clipped_hidden = points(window.__pixels());

		//clipped adjustment changes layer, not its stroke
		await layers.insert({ id: 12, name: 'Invert', type: 'adjustment', composition: 'source-atop', x: null, y: null, width: null, height: null, rotate: null,
			data: { kind: 'curves', rgb: [[0, 255], [255, 0]], red: [[0, 0], [255, 255]], green: [[0, 0], [255, 255]], blue: [[0, 0], [255, 255]] } }, false);
		result.clipped_adjustment = points(window.__pixels());
		window.__find(12).visible = false;

		//group: stroke around union of its layers, overlapping parts have no stroke
		window.__find(10).styles = null;
		await layers.insert({ id: 13, name: 'Second', type: 'image', data: fill(100, 40, '#00ffff'), x: 220, y: 120, parent_id: 0 }, false);
		await layers.insert({ id: 20, name: 'Group', type: 'group', composition: 'pass-through', color: null, x: null, y: null,
			width: null, height: null, rotate: null, parent_id: 0, styles: { stroke: stroke } }, false);
		for (var id of [10, 11, 12, 13]) {
			window.__find(id).parent_id = 20;
		}
		var group = window.__pixels();
		result.group = [145, 160, 245, 255, 310, 325, 335].map((x) => window.__at(group, x, 140).join());
		//styled layer inside of styled group
		window.__find(13).styles = { color_overlay: { color: '#ffffff', opacity: 100 } };
		window.__find(10).styles = { stroke: { ...stroke, color: '#0000ff' } };
		var nested = window.__pixels();
		result.nested = [135, 145, 160, 230, 325].map((x) => window.__at(nested, x, 140).join());
		return result;
	}, STROKE);
	const red = '255,0,0,255';
	const green = '0,255,0,255';
	const blue = '0,0,255,255';
	expect(result).toEqual({
		clipped_outside: [red, blue, blue],
		clipped_inside: ['0,0,0,0', red, blue],
		clipped_opacity: ['255,0,0,128', '0,0,255,128', '0,0,255,128'],
		clipped_hidden: [red, green, green],
		clipped_adjustment: [red, '255,0,255,255', '255,0,255,255'],
		group: [red, green, '0,255,255,255', '0,255,255,255', '0,255,255,255', red, '0,0,0,0'],
		nested: [red, blue, green, '255,255,255,255', red],
	});
	await finish(page, report);
});

test('render cache matches direct render', async ({ page }) => {
	const report = await setup(page, 'mixed');
	const result = await page.evaluate(async (stroke) => {
		var layers = window.Layers;
		var config = window.AppConfig;
		window.__find(10).styles = { stroke: stroke, outer_glow: { size: 20 } };
		for (var id of [11, 12]) {
			var canvas = window.__canvas(120, 90);
			canvas.getContext('2d').fillStyle = id == 11 ? '#ff80ff' : '#4060a0';
			canvas.getContext('2d').fillRect(0, 0, 120, 90);
			await layers.insert({ id: id, name: 'L' + id, type: 'image', data: canvas, x: id * 20 - 100, y: 90 });
			window.__find(id).styles = { stroke: { ...stroke, color: '#202020', size: id - 6 } };
		}
		var frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var render = async (enabled) => {
			layers.renderer.render_cache_enabled = enabled;
			config.need_render = true;
			await frame();
			return layers.ctx.getImageData(0, 0, layers.ctx.canvas.width, layers.ctx.canvas.height);
		};
		var result = [];
		for (var active of [9, 10, 11, 12]) {
			config.layer = window.__find(active);
			await render(true);
			var before = layers.renderer.render_cache != null;
			//layer that is not active
			var other = window.__find(active == 10 ? 11 : 10);
			other.styles = { stroke: { ...stroke, color: '#00' + active + '00', size: active } };
			result.push([before, window.__difference(await render(true), await render(false)) <= 3]);
		}
		layers.renderer.render_cache_enabled = true;
		return result;
	}, STROKE);
	expect(result).toEqual([[true, true], [true, true], [true, true], [true, true]]);
	await finish(page, report);
});

test('drop shadow: offset, blur, spread, made from layer with stroke, hidden under layer', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate((stroke) => {
		var shadow = { color: '#0000ff', opacity: 100, angle: 90, distance: 20, spread: 100, size: 10 };
		//angle 90: light from top, shadow goes down
		var image = window.__pixels({ drop_shadow: shadow });
		var column = (image, y) => window.__at(image, 200, y).join();
		var result = {
			sharp: [179, 181, 209, 211].map((y) => column(image, y)),
		};
		image = window.__pixels({ drop_shadow: { ...shadow, angle: 0, spread: 0, size: 0 } });
		//angle 0: light from right, shadow goes left
		result.left = [129, 131, 149, 150].map((x) => window.__at(image, x, 140).join());
		image = window.__pixels({ drop_shadow: { ...shadow, spread: 0, size: 20 } });
		result.blurred = [195, 200, 210, 225].map((y) => window.__at(image, 200, y)[3]);
		image = window.__pixels({ drop_shadow: { ...shadow, spread: 0, size: 0 }, stroke: stroke });
		result.with_stroke = [189, 191, 209, 210].map((y) => column(image, y));
		//half transparent layer: shadow is not visible through it
		window.__find(10).opacity = 50;
		image = window.__pixels({ drop_shadow: shadow });
		result.transparent = [column(image, 150), column(image, 190)];
		return result;
	}, STROKE);
	const green = '0,255,0,255';
	const blue = '0,0,255,255';
	//spread 100%: expanded by size, not blurred
	expect(result.sharp).toEqual([green, blue, blue, '0,0,0,0']);
	expect(result.left).toEqual(['0,0,0,0', blue, blue, green]);
	expect(result.blurred[0]).toBeGreaterThan(result.blurred[1]);
	expect(result.blurred[1]).toBeGreaterThan(result.blurred[2]);
	expect(result.blurred[2]).toBeGreaterThan(result.blurred[3]);
	expect(result.with_stroke).toEqual(['255,0,0,255', blue, blue, '0,0,0,0']);
	expect(result.transparent).toEqual(['0,255,0,128', '0,0,255,128']);
	await finish(page, report);
});

test('inner shadow and inner glow: inside of layer, alpha does not change', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(() => {
		var plain = window.__pixels(null);
		var result = {};
		var check = (name, styles, points) => {
			var image = window.__pixels(styles);
			var alpha = 0;
			for (var i = 3; i < image.data.length; i += 4) {
				alpha = Math.max(alpha, Math.abs(image.data[i] - plain.data[i]));
			}
			result[name] = { alpha: alpha, points: points.map(([x, y]) => window.__at(image, x, y).slice(0, 3).join()) };
		};
		//light from left: shadow at left edge
		var shadow = { color: '#000000', opacity: 100, composition: 'source-over', angle: 180, distance: 10, choke: 100, size: 10 };
		check('shadow', { inner_shadow: shadow }, [[150, 140], [169, 140], [171, 140], [249, 140], [145, 140]]);
		var glow = { color: '#ff0000', opacity: 100, composition: 'source-over', source: 'edge', choke: 100, size: 10 };
		check('glow', { inner_glow: glow }, [[150, 140], [159, 140], [161, 140], [200, 140], [249, 140]]);
		check('center', { inner_glow: { ...glow, source: 'center' } }, [[150, 140], [161, 140], [200, 140]]);
		check('multiply', { inner_glow: { ...glow, composition: 'multiply' } }, [[150, 140], [200, 140]]);
		return result;
	});
	const green = '0,255,0';
	const red = '255,0,0';
	//choke 10 px + distance 10 px
	expect(result.shadow).toEqual({ alpha: 0, points: ['0,0,0', '0,0,0', green, green, '0,0,0'] });
	expect(result.glow).toEqual({ alpha: 0, points: [red, red, green, green, red] });
	expect(result.center).toEqual({ alpha: 0, points: [green, red, red] });
	expect(result.multiply).toEqual({ alpha: 0, points: ['0,0,0', green] });
	await finish(page, report);
});

test('bevel: light from angle, inside or outside of layer', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(() => {
		var plain = window.__pixels(null);
		var bevel = { style: 'inner', depth: 100, direction: 'up', size: 10, soften: 0, angle: 135, altitude: 30,
			highlight_color: '#ffffff', highlight_composition: 'source-over', highlight_opacity: 100,
			shadow_color: '#000000', shadow_composition: 'source-over', shadow_opacity: 100 };
		var result = {};
		var check = (name, values) => {
			var image = window.__pixels({ bevel: { ...bevel, ...values } });
			var alpha = 0;
			for (var i = 3; i < image.data.length; i += 4) {
				alpha = Math.max(alpha, Math.abs(image.data[i] - plain.data[i]));
			}
			//left edge, right edge, center, outside left, outside right
			result[name] = { alpha: alpha, points: [[152, 140], [247, 140], [200, 140], [146, 140], [253, 140]]
				.map(([x, y]) => window.__at(image, x, y)) };
		};
		check('inner', {});
		check('down', { direction: 'down' });
		check('outer', { style: 'outer' });
		check('emboss', { style: 'emboss' });
		return result;
	});
	const brightness = (pixel) => pixel[0] + pixel[1] + pixel[2];
	//light from top left: left edge is lit, right edge is in shadow
	const inner = result.inner.points;
	expect(result.inner.alpha).toBe(0);
	expect(brightness(inner[0])).toBeGreaterThan(400);
	expect(brightness(inner[1])).toBeLessThan(100);
	expect(inner[2]).toEqual([0, 255, 0, 255]);
	expect(inner[3][3] + inner[4][3]).toBe(0);
	const down = result.down.points;
	expect(brightness(down[0])).toBeLessThan(100);
	expect(brightness(down[1])).toBeGreaterThan(400);
	//outer bevel: outside of layer, layer is not changed
	const outer = result.outer.points;
	expect(outer.slice(0, 3)).toEqual([[0, 255, 0, 255], [0, 255, 0, 255], [0, 255, 0, 255]]);
	//slope outside of left edge faces the light
	expect(outer[3]).toEqual([255, 255, 255, outer[3][3]]);
	expect(outer[3][3]).toBeGreaterThan(100);
	expect(outer[4]).toEqual([0, 0, 0, outer[4][3]]);
	expect(outer[4][3]).toBeGreaterThan(100);
	//emboss: both sides
	const emboss = result.emboss.points;
	expect(brightness(emboss[0])).toBeGreaterThan(400);
	expect(emboss[3][3]).toBeGreaterThan(100);
	await finish(page, report);
});

test('gradient overlay: styles, angle and scale follow bounds of layer', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(() => {
		var gradient = { color_1: '#000000', color_2: '#ffffff', reverse: false, composition: 'source-over', opacity: 100,
			style: 'linear', angle: 0, scale: 100 };
		//rectangle 150-250 x 100-180, red channel of points
		var red = (values, points) => {
			var image = window.__pixels({ gradient_overlay: { ...gradient, ...values } });
			return points.map(([x, y]) => window.__at(image, x, y)[0]);
		};
		var row = [[150, 140], [200, 140], [249, 140]];
		var result = {
			linear: red({}, row),
			reverse: red({ reverse: true }, row),
			vertical: red({ angle: 90 }, [[200, 100], [200, 140], [200, 179]]),
			scale: red({ scale: 50 }, [[170, 140], [180, 140], [200, 140], [225, 140]]),
			radial: red({ style: 'radial' }, [[200, 140], [150, 140], [175, 140]]),
			reflected: red({ style: 'reflected' }, row),
			diamond: red({ style: 'diamond' }, [[200, 140], [225, 140], [212, 128]]),
			angle: red({ style: 'angle' }, [[240, 141], [200, 110], [160, 140], [200, 170]]),
		};
		var half = window.__pixels({ gradient_overlay: { ...gradient, opacity: 50, composition: 'multiply' } });
		result.multiply = [window.__at(half, 150, 140), window.__at(half, 249, 140), window.__at(half, 140, 140)];
		//moved layer: same result
		window.__find(10).x = 50;
		result.moved = red({}, [[50, 140], [100, 140], [149, 140]]);
		return result;
	});
	const near = (values, expected) => expected.forEach((value, i) => expect(Math.abs(values[i] - value), values.join()).toBeLessThanOrEqual(6));
	near(result.linear, [1, 128, 254]);
	near(result.reverse, [254, 128, 1]);
	//angle 90: from bottom to top
	near(result.vertical, [254, 128, 2]);
	near(result.scale, [0, 26, 128, 255]);
	near(result.radial, [0, 255, 128]);
	near(result.reflected, [254, 1, 254]);
	near(result.diamond, [0, 128, 128]);
	//counterclockwise from right
	near(result.angle, [252, 64, 128, 191]);
	near(result.multiply.flat(), [0, 128, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0]);
	expect(result.multiply[0][3]).toBe(255);
	near(result.moved, result.linear);
	await finish(page, report);
});

test('copy and paste layer style to selected layers', async ({ page }) => {
	const report = await setup(page);
	const styles = { drop_shadow: { color: '#000000', opacity: 75, angle: 120, distance: 5, spread: 0, size: 5 }, stroke: STROKE };
	await page.evaluate(async (styles) => {
		window.__find(10).styles = styles;
		for (var id of [11, 12]) {
			await window.Layers.insert({ id: id, name: 'L' + id, type: 'image', data: window.__canvas(20, 20), x: id * 20, y: 10 }, false);
		}
		window.Layers.render();
	}, styles);
	await h.wait_idle(page);
	await page.locator('#layers .item[data-id="10"] .layer_name').click();
	await run_target(page, 'layer/style.copy');
	await page.locator('#layers .item[data-id="11"] .layer_name').click();
	await page.locator('#layers .item[data-id="12"] .layer_name').click({ modifiers: ['Control'] });
	const before = await h.wait_idle(page);
	await run_target(page, 'layer/style.paste');
	const after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await page.evaluate(() => [11, 12].map((id) => window.__find(id).styles))).toEqual([
		{ ...styles, stroke: { ...STROKE } }, { ...styles, stroke: { ...STROKE } },
	]);
	await h.check_undo_redo(page, before, after);

	//clear: all selected layers
	await run_target(page, 'layer/style.clear');
	const cleared = await h.wait_idle(page);
	expect(cleared.history).toBe(after.history + 1);
	expect(await page.evaluate(() => [10, 11, 12].map((id) => window.__find(id).styles))).toEqual([styles, null, null]);
	await finish(page, report);
});

for (const [target, type, input, value] of [['stroke', 'stroke', 'size', 20], ['outer_glow', 'outer_glow', 'spread', 60],
	['color_overlay', 'color_overlay', 'opacity', 30], ['drop_shadow', 'drop_shadow', 'distance', 25],
	['inner_shadow', 'inner_shadow', 'choke', 40], ['inner_glow', 'inner_glow', 'size', 15], ['bevel', 'bevel', 'altitude', 60],
	['gradient_overlay', 'gradient_overlay', 'scale', 80]]) {
	test('dialog: ' + target, async ({ page }) => {
		const report = await setup(page);
		const before = await h.wait_idle(page);
		const set = async () => {
			await page.locator('#pop_data_' + input).evaluate((element, value) => {
				element.value = value;
				element.dispatchEvent(new Event('input'));
				element.dispatchEvent(new Event('change'));
			}, value);
		};
		const get = () => page.evaluate(() => window.AppConfig.layer.styles);

		//cancel restores
		await run_target(page, 'layer/style.' + target);
		expect((await get())[type], 'shown at once').toBeTruthy();
		await set();
		expect((await get())[type][input]).toBe(value);
		await page.locator('#popups [data-id="popup_cancel"]').click();
		expect((await h.wait_idle(page))).toEqual(before);

		//ok - 1 history step
		await run_target(page, 'layer/style.' + target);
		await set();
		await page.locator('#popups [data-id="popup_ok"]').click();
		const after = await h.wait_idle(page);
		expect(after.history).toBe(before.history + 1);
		expect(after.document.pixels).not.toBe(before.document.pixels);
		expect((await get())[type][input]).toBe(value);
		const row = page.locator('#layers #style_name');
		await expect(row).toHaveCount(1);
		await h.check_undo_redo(page, before, after);
		await expect(row).toHaveCount(1);

		//click in layers panel opens it again, with same values. Nothing changed - no history step
		await row.click();
		await expect(page.locator('#pop_data_' + input)).toHaveValue(String(value));
		await page.locator('#popups [data-id="popup_ok"]').click();
		expect(await h.wait_idle(page)).toEqual(after);

		//delete in layers panel
		await page.locator('#layers #delete_style').click();
		const deleted = await h.wait_idle(page);
		expect(deleted.document).toEqual(before.document);
		await expect(row).toHaveCount(0);
		await h.check_undo_redo(page, after, deleted);
		await finish(page, report);
	});
}

test('delete style while its dialog is open', async ({ page }) => {
	const report = await setup(page, 'rect', { styles: { stroke: STROKE } });
	const before = await h.wait_idle(page);
	const dialog = page.locator('#popups .popup');
	const change_size = () => page.locator('#pop_data_size').evaluate((element) => {
		element.value = 20;
		element.dispatchEvent(new Event('input'));
	});

	//dialog from layers panel and from menu
	for (const open of [() => page.locator('#layers #style_name').click(), () => run_target(page, 'layer/style.stroke')]) {
		await open();
		await change_size();
		await page.locator('#layers #delete_style').click();
		await expect(dialog).toHaveCount(0);
		const deleted = await h.wait_idle(page);
		expect(deleted.history).toBe(before.history + 1);
		expect(await page.evaluate(() => window.AppConfig.layer.styles)).toBe(null);

		//undo restores saved style, not values of closed dialog
		await h.check_undo_redo(page, before, deleted);
		await page.evaluate(() => window.State.undo_action());
		expect((await h.wait_idle(page)).document).toEqual(before.document);
	}
	await finish(page, report);
});

test('clear, duplicate, raster, trim, resize, JSON', async ({ page }) => {
	const report = await setup(page);
	const styles = { stroke: STROKE, outer_glow: { size: 20, spread: 10, color: '#ffff00', opacity: 50 },
		drop_shadow: { color: '#000000', opacity: 75, angle: 120, distance: 10, spread: 20, size: 6 } };
	await page.evaluate((styles) => {
		window.__find(10).styles = styles;
		window.Layers.render();
	}, styles);
	const before = await h.wait_idle(page);
	const undo = async () => {
		await page.evaluate(() => window.State.undo_action());
		await h.wait_idle(page);
	};
	const active = () => page.evaluate(() => {
		var layer = window.AppConfig.layer;
		return { styles: layer.styles, x: layer.x, y: layer.y, width: layer.width, height: layer.height };
	});

	await run_target(page, 'layer/style.clear');
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	expect((await active()).styles).toBe(null);
	await undo();

	await run_target(page, 'layer/duplicate.duplicate');
	expect((await active()).styles).toEqual(styles);
	await h.wait_idle(page);
	await undo();

	//trim uses only pixels of layer: nothing to remove
	expect(await page.evaluate(() => window.Layers.Image_trim.trim_layer(10, false, 0))).toBe(false);

	//raster: styles become pixels
	await run_target(page, 'layer/raster.raster');
	const raster = await h.wait_idle(page);
	const raster_layer = await active();
	expect(raster_layer.styles).toBe(null);
	expect(raster_layer.width).toBeGreaterThan(120);
	expect(raster.document.pixels).toBe(before.document.pixels);
	await undo();

	//resize changes size of styles
	await page.evaluate(() => window.Layers.Base_gui.modules['image/resize'].do_resize({ width: 200, height: 150, width_percent: NaN, height_percent: NaN, mode: 'Basic', layers: 'All' }));
	const resized = await h.wait_idle(page);
	expect((await active()).styles).toEqual({ stroke: { ...STROKE, size: 5 }, outer_glow: { ...styles.outer_glow, size: 10 },
		drop_shadow: { ...styles.drop_shadow, distance: 5, size: 3 } });
	await h.check_undo_redo(page, before, resized);
	await undo();

	const json = await page.evaluate(() => window.Layers.Base_gui.modules['file/save'].export_as_json());
	await page.evaluate((json) => window.Layers.Base_gui.modules['file/open'].load_json(json), json);
	const opened = await h.wait_idle(page);
	expect((await active()).styles).toEqual(styles);
	expect(opened.document.pixels).toBe(before.document.pixels);
	await finish(page, report);
});

test('wrong values in file do not break rendering', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(() => [
		'text', {}, { stroke: null }, { stroke: { size: 'x', position: 'there', color: 'red', opacity: -5 } },
		{ stroke: { size: 'x', position: 'there', color: 'red' } }, { outer_glow: { size: 0 } },
		{ color_overlay: { color: null, composition: 'copy' } }, { unknown: {} },
	].map((styles) => window.__at(window.__pixels(styles), 148, 140).join()));
	const empty = '0,0,0,0';
	expect(result).toEqual([empty, empty, empty, empty, '0,0,0,255', empty, empty, empty]);
	await finish(page, report);
});

test('layers that can not have styles', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.insert({ name: 'Empty layer' }));
	await run_target(page, 'layer/style.stroke');
	await expect(page.locator('#popups .popup')).toHaveCount(0);
	expect((await h.get_alert_errors(page)).join()).toContain('Layer is empty.');
	await finish(page, report, ['Layer is empty.']);
});
