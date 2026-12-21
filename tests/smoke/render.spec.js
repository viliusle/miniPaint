/*
 * While dragging, main canvas draws layers below and above the active one from cache (Layers.render_main).
 * Result must match rendering all layers directly, also after cached or active layers change.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * renders main canvas while "dragging" without and with cache, returns max channel difference
 */
async function compare_cached(page) {
	return page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var read = () => layers.ctx.getImageData(0, 0, layers.ctx.canvas.width, layers.ctx.canvas.height).data;

		config.mouse.is_drag = true;
		layers.renderer.render_cache_enabled = false;
		config.need_render = true;
		await frame();
		var direct = read();

		layers.renderer.render_cache_enabled = true;
		config.need_render = true;
		await frame();
		//second frame uses already filled cache
		config.need_render = true;
		await frame();
		var cached = read();
		var used_cache = layers.renderer.render_cache != null;
		config.mouse.is_drag = false;

		var max = 0;
		for (var i = 0; i < direct.length; i++) {
			var diff = Math.abs(direct[i] - cached[i]);
			if (diff > max) max = diff;
		}
		return { max: max, used_cache: used_cache };
	});
}

test('render cache matches direct render', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);

	//more layers: multiply with blur below active, active with opacity, 2 layers above with shadow
	await page.evaluate(async () => {
		function make(width, height, color) {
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
		}
		var layers = window.Layers;
		await layers.insert({ name: 'Multiply', type: 'image', data: make(200, 150, '#40a0ff'), x: 20, y: 20, composition: 'multiply' });
		await layers.add_filter(window.AppConfig.layer.id, 'blur', { value: 2 });
		await layers.insert({ name: 'Active', type: 'image', data: make(150, 150, '#ff2080'), x: 150, y: 80, opacity: 60 });
		window.__active_id = window.AppConfig.layer.id;
		await layers.insert({ name: 'Above 1', type: 'image', data: make(120, 100, '#20ff40'), x: 200, y: 150 });
		await layers.add_filter(window.AppConfig.layer.id, 'shadow', { x: 5, y: 5, value: 5, color: '#000000' });
		window.__above_id = window.AppConfig.layer.id;
		await layers.insert({ name: 'Above 2', type: 'image', data: make(100, 100, '#ffff00'), x: 100, y: 30, opacity: 70 });
		await layers.select(window.__active_id);
	});
	await h.wait_idle(page);

	//layers below and above active are cached. Cache canvas can be GPU and main canvas software rendered
	//(Chrome switches canvas after getImageData), or composited separately, so allow rounding differences.
	let result = await compare_cached(page);
	expect(result.used_cache).toBe(true);
	expect(result.max).toBeLessThanOrEqual(2);

	//active layer changes (moving, painting)
	await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		layer.x += 17;
		layer.opacity = 85;
	});
	result = await compare_cached(page);
	expect(result.max).toBeLessThanOrEqual(2);

	//cached layer changes directly, without action: signature must invalidate cache
	await page.evaluate(() => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'Multiply');
		layer.opacity = 40;
		layer.filters[0].params.value = 4;
	});
	result = await compare_cached(page);
	expect(result.max).toBeLessThanOrEqual(2);

	//layer above uses other composition: above layers rendered directly
	await page.evaluate(() => {
		window.AppConfig.layers.find((item) => item.id == window.__above_id).composition = 'screen';
	});
	result = await compare_cached(page);
	expect(result.used_cache).toBe(true);
	expect(result.max).toBeLessThanOrEqual(2);

	//active layer is top layer: only below cache
	await page.evaluate(async () => {
		var top = window.Layers.get_sorted_layers()[0];
		await window.Layers.select(top.id);
	});
	result = await compare_cached(page);
	expect(result.max).toBeLessThanOrEqual(2);

	//clip mask on active layer: no cache
	await page.evaluate(() => {
		window.AppConfig.layer.composition = 'source-atop';
	});
	result = await compare_cached(page);
	expect(result.used_cache).toBe(false);
	expect(result.max).toBeLessThanOrEqual(2);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});
