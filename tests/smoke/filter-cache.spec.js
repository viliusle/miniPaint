/*
 * Results of layer filters (ctx.filter) are kept between frames (render_filtered()): filters must run only when layer
 * changes, and cached result must match direct render.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//Chrome moves only some canvases from GPU to CPU after getImageData, and their antialiasing and blur differ. All on CPU, so
//differences come only from cache.
test.use({ launchOptions: { args: ['--disable-accelerated-2d-canvas'] } });

/**
 * adds helpers to page: __image() returns canvas, __frame(dragging) renders main canvas and returns how many times layer
 * filters were run, __compare() returns max difference between cached and direct render
 */
async function add_filter_helpers(page) {
	await page.evaluate(() => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var read = () => layers.ctx.getImageData(0, 0, layers.ctx.canvas.width, layers.ctx.canvas.height).data;

		window.__image = function (width, height, color) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.beginPath();
			ctx.arc(width / 2, height / 2, Math.min(width, height) / 2 - 2, 0, Math.PI * 2);
			ctx.fill();
			ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
			ctx.fillRect(5, 5, width / 3, height / 3);
			return canvas;
		};
		//only main canvas: preview is throttled, so its renders depend on time
		layers.render_preview = () => {};
		window.__frame = async function (dragging = false) {
			config.mouse.is_drag = dragging;
			var before = layers.filter_renderer.filter_cache.render_count;
			config.need_render = true;
			await frame();
			return layers.filter_renderer.filter_cache.render_count - before;
		};
		window.__compare = async function () {
			await window.__frame();
			var cached = read();
			layers.renderer.render_cache_enabled = false;
			await window.__frame();
			var direct = read();
			layers.renderer.render_cache_enabled = true;
			var max = 0;
			for (var i = 0; i < direct.length; i++) {
				max = Math.max(max, Math.abs(direct[i] - cached[i]));
			}
			return max;
		};
	});
}

test('layer filters run only when layer changes, result matches direct render', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await add_filter_helpers(page);

	const result = await page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var runs = {};
		var differences = {};
		//filters must run given times on change, and never on next frame
		async function check(name, change) {
			await change();
			runs[name] = [await window.__frame(), await window.__frame()];
			differences[name] = await window.__compare();
		}

		await layers.insert({ name: 'Filtered', type: 'image', data: window.__image(160, 120, '#ff2080'), x: 100, y: 60 });
		var layer = config.layer;
		await check('added', async () => {
			await layers.add_filter(layer.id, 'blur', { value: 4 });
			await layers.add_filter(layer.id, 'shadow', { x: 12, y: 8, value: 5, color: '#000000' });
		});
		await check('moved', () => { layer.x += 31; layer.y -= 12; });
		await check('opacity', () => { layer.opacity = 55; });
		await check('composition', () => { layer.composition = 'multiply'; });
		await check('destination-in', () => { layer.composition = 'destination-in'; });
		await check('filter value', () => { layer.composition = 'source-over'; layer.filters[0].params.value = 9; });
		await check('resized', () => { layer.width = 190; });
		await check('rotated', () => { layer.rotate = 33; });
		await check('pixels', () => { layer.link = window.__image(160, 120, '#20c0ff'); });
		await check('style', () => { layer.styles = { stroke: { size: 6, color: '#00ff00' } }; });
		await check('style moved', () => { layer.x += 10; });
		await check('outside of canvas', () => { layer.styles = null; layer.x = -90; layer.y = -50; });
		await check('moved back', () => { layer.x = -89; layer.y = -49; });
		await check('moved back 2', () => { layer.x = 40; layer.y = 30; });
		await check('clip masking', async () => {
			await layers.insert({ name: 'Clipped', type: 'image', data: window.__image(200, 90, '#ffff00'), x: 80, y: 60 });
			config.layer.composition = 'source-atop';
		});
		await check('clip masking with style', () => { layer.styles = { stroke: { size: 6, color: '#00ff00' } }; });
		return { runs, differences, count: layers.filter_renderer.filter_cache.entries.size };
	});

	for (const [name, runs] of Object.entries(result.runs)) {
		expect(runs[1], name + ': filters on second frame').toBe(0);
	}
	for (const name of ['added', 'filter value', 'resized', 'rotated', 'pixels', 'style', 'clip masking with style']) {
		expect(result.runs[name][0], name).toBeGreaterThan(0);
	}
	for (const name of ['moved', 'composition', 'destination-in', 'style moved']) {
		expect(result.runs[name][0], name).toBe(0);
	}
	for (const [name, difference] of Object.entries(result.differences)) {
		expect(difference, name).toBeLessThanOrEqual(2);
	}
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('layer filters while dragging at fractional zoom, and while painting', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await add_filter_helpers(page);

	const result = await page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var result = {};
		await layers.insert({ name: 'Filtered', type: 'image', data: window.__image(160, 120, '#ff2080'), x: 100, y: 60 });
		var layer = config.layer;
		await layers.add_filter(layer.id, 'blur', { value: 4 });
		await layers.Base_gui.GUI_preview.zoom(130);
		await window.__frame();
		result.zoom = config.ZOOM;

		result.dragging = 0;
		for (var i = 0; i < 9; i++) {
			layer.x += 3;
			result.dragging += await window.__frame(true);
		}
		//exact result after dragging
		result.dropped = await window.__frame();
		result.difference = await window.__compare();

		//tool preview canvas is changed in place
		var preview = window.__image(160, 120, '#00ff00');
		layer.link_canvas = preview;
		await window.__frame(true);
		preview.getContext('2d').fillRect(0, 0, 160, 120);
		await window.__frame(true);
		result.preview_difference = await window.__compare();
		delete layer.link_canvas;
		result.after_preview_difference = await window.__compare();

		//memory is limited, deleted layers are forgotten
		result.pixels = layers.filter_renderer.filter_cache.pixels;
		await layers.delete(layer.id);
		await window.__frame();
		result.entries_after_delete = layers.filter_renderer.filter_cache.entries.size;
		result.pixels_after_delete = layers.filter_renderer.filter_cache.pixels;
		return result;
	});

	expect(result.zoom).toBeCloseTo(1.3, 5);
	expect(result.dragging).toBe(0);
	expect(result.dropped).toBe(1);
	expect(result.difference).toBeLessThanOrEqual(2);
	expect(result.preview_difference).toBeLessThanOrEqual(2);
	expect(result.after_preview_difference).toBeLessThanOrEqual(2);
	expect(result.pixels).toBeGreaterThan(0);
	expect(result.entries_after_delete).toBe(0);
	expect(result.pixels_after_delete).toBe(0);
	expect(report.errors).toEqual([]);
});

test('filters of groups and vector layers are cached', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await add_filter_helpers(page);

	const result = await page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var result = { runs: {}, differences: {} };
		async function check(name, change) {
			await change();
			result.runs[name] = [await window.__frame(), await window.__frame()];
			result.differences[name] = await window.__compare();
		}
		await layers.insert({ name: 'Shape', type: 'rectangle', render_function: ['rectangle', 'render'], x: 60, y: 40, width: 120,
			height: 90, rotate: 0, is_vector: true, color: null, opacity: 60,
			params: { border_size: 8, border: true, fill: true, border_color: '#ff0000', fill_color: '#0000ff', radius: 0 } });
		var shape = config.layer;
		await layers.add_filter(shape.id, 'shadow', { x: 12, y: 8, value: 5, color: '#000000' });
		await layers.insert({ name: 'Group', type: 'group' });
		var group = config.layer;
		await layers.insert({ name: 'In group', type: 'image', parent_id: group.id, data: window.__image(160, 120, '#ff2080'), x: 120, y: 60 });
		var child = config.layer;
		await check('group', () => layers.add_filter(group.id, 'blur', { value: 3 }));
		await check('group child', () => { child.x += 20; });
		await check('shape', () => { shape.x += 15; });
		await check('shape opacity', () => { shape.opacity = 90; });
		return result;
	});

	for (const [name, runs] of Object.entries(result.runs)) {
		expect(runs[0], name).toBeGreaterThan(0);
		expect(runs[1], name + ': filters on second frame').toBe(0);
		expect(result.differences[name], name).toBeLessThanOrEqual(2);
	}
	expect(report.errors).toEqual([]);
});
