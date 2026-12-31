/*
 * Gradient tool: layers of older versions look the same, all styles, editor of colors in top bar with undo, wrong data
 * from files.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(() => {
		//layer without anything below it
		window.__render = function (layer) {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			window.Layers.render_object(canvas.getContext('2d', { willReadFrequently: true }), layer);
			return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
		};
		window.__at = function (x, y) {
			var index = (y * window.AppConfig.WIDTH + x) * 4;
			return [...window.__render(window.AppConfig.layer).slice(index, index + 4)];
		};
		window.__add = (params, box) => window.Layers.insert({ name: 'Gradient', type: 'gradient', is_vector: true, rotate: null,
			color: null, render_function: ['gradient', 'render'], params, ...box }, false);
	});
	return report;
}

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}

async function drag(page, from, to) {
	const box = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	await page.mouse.move(box.x + from[0] * zoom, box.y + from[1] * zoom);
	await page.mouse.down();
	await page.mouse.move(box.x + to[0] * zoom, box.y + to[1] * zoom, { steps: 4 });
	await page.mouse.up();
	await h.wait_idle(page);
}

const get_layer = (page) => page.evaluate(() => {
	var { x, y, width, height, params } = window.AppConfig.layer;
	return { x, y, width, height, params };
});

const ok = (page) => page.locator('#popups .popup [data-id="popup_ok"]').last().click();

test('gradients of older versions look the same', async ({ page }) => {
	const report = await setup(page);
	const results = await page.evaluate(async () => {
		//render() of version 5.0.1
		var old_render = function (ctx, layer) {
			var { WIDTH, HEIGHT } = window.AppConfig;
			var params = layer.params;
			var power = Math.min(99, params.radial_power);
			var rgb = [1, 3, 5].map((i) => parseInt(params.color_2.slice(i, i + 2), 16));
			var last = 'rgba(' + rgb.join(', ') + ', ' + params.alpha / 100 + ')';
			var gradient;
			if (params.radial == false) {
				gradient = ctx.createLinearGradient(layer.x, layer.y, layer.x + layer.width - 1, layer.y + layer.height - 1);
			}
			else {
				var x = layer.x + Math.round(layer.width / 2);
				var y = layer.y + Math.round(layer.height / 2);
				var distance = Math.sqrt(layer.width * layer.width + layer.height * layer.height);
				gradient = ctx.createRadialGradient(x, y, distance * power / 100, x, y, distance);
			}
			gradient.addColorStop(0, params.color_1);
			gradient.addColorStop(1, last);
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, WIDTH, HEIGHT);
		};
		var results = [];
		for (var [params, box] of [
			[{ color_1: '#008000', color_2: '#ffffff', alpha: 0, radial: false, radial_power: 50 }, { x: 20, y: 30, width: 200, height: 90 }],
			[{ color_1: '#ff000080', color_2: '#0000ff', alpha: 70, radial: false, radial_power: 50 }, { x: 200, y: 30, width: -120, height: 41 }],
			[{ color_1: '#ff8000', color_2: '#0000ff', alpha: 100, radial: true, radial_power: 50 }, { x: 60, y: 50, width: 80, height: 60 }],
			[{ color_1: '#ff8000', color_2: '#102030', alpha: 33, radial: true, radial_power: 100 }, { x: 160, y: 50, width: -81, height: 33 }],
			[{ color_1: '#ff8000', color_2: '#102030', alpha: 33, radial: true, radial_power: 0 }, { x: 60.5, y: 50, width: 81, height: 33 }],
		]) {
			await window.__add(params, box);
			var layer = window.AppConfig.layer;
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			old_render(ctx, { ...box, params });
			var expected = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			var actual = window.__render(layer);
			var max = 0;
			for (var i = 0; i < actual.length; i++) max = Math.max(max, Math.abs(actual[i] - expected[i]));
			results.push({ max, keys: Object.keys(layer.params).sort() });
		}
		return results;
	});
	for (const { max, keys } of results) {
		expect(max).toBe(0);
		expect(keys).toEqual(['radial_power', 'reverse', 'stops', 'style']);
	}
	await finish(page, report);
});

test('styles, hard edges and reverse', async ({ page }) => {
	const report = await setup(page);
	const get = (style, points, params = {}) => page.evaluate(async ({ style, points, params }) => {
		//center 100,100, 50 px to the right
		var box = style == 'linear' ? { x: 100, y: 100, width: 51, height: 1 } : { x: 50, y: 100, width: 100, height: 0 };
		if (style == 'radial') box = { x: 75, y: 100, width: 50, height: 0 };
		await window.__add({ stops: [[0, '#ff0000', 100], [0.5, '#ff0000', 100], [0.5, '#0000ff', 100], [1, '#0000ff', 0]], style,
			reverse: false, radial_power: 0, ...params }, box);
		return points.map(([x, y]) => window.__at(x, y));
	}, { style, points, params });
	const RED = [255, 0, 0, 255];
	expect((await get('linear', [[90, 20], [115, 70], [160, 70]]))).toEqual([RED, RED, [0, 0, 0, 0]]);
	expect((await get('linear', [[90, 20], [140, 70]], { reverse: true }))).toEqual([[0, 0, 0, 0], RED]);
	for (const style of ['radial', 'diamond', 'reflected']) {
		const [center, left, near_left, outside] = await get(style, [[100, 100], [80, 100], [70, 100], [40, 100]]);
		expect(center, style).toEqual(RED);
		expect(left, style).toEqual(RED);
		expect(near_left.slice(0, 3), style).toEqual([0, 0, 255]);
		expect(near_left[3], style).toBeGreaterThan(150);
		expect(outside, style).toEqual([0, 0, 0, 0]);
	}
	//diamond: exact values, also where its quarters are joined (they overlap 1 px)
	const points = [[120, 120]];
	for (let x = 95; x <= 105; x++) points.push([x, 65]);
	const colors = await get('diamond', points);
	points.forEach(([x, y], i) => {
		const distance = (Math.abs(x + 0.5 - 100) + Math.abs(y + 0.5 - 100)) / 50;
		expect(Math.abs(colors[i][3] - 255 * (1 - (distance - 0.5) * 2)), 'pixel ' + x + ',' + y).toBeLessThan(12);
		//color is not exact in half transparent pixels
		expect(colors[i][2]).toBeGreaterThan(245);
	});
	//first half turn is above
	const [above, below] = await get('angle', [[70, 60], [130, 140]]);
	expect(above).toEqual(RED);
	expect(below[0]).toBeLessThan(5);
	expect(below[2]).toBeGreaterThan(245);
	await finish(page, report);
});

test('draw with many colors, edit layer, undo', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('gradient'));
	await h.wait_idle(page);

	//colors of next gradient
	await page.locator('#action_attributes #stops').click();
	const box = await page.locator('#gradient_stops').boundingBox();
	const at = (position) => [box.x + 8 + position * 255 + 0.5, box.y + 10];
	await page.mouse.click(...at(0.4));
	await page.evaluate(() => {
		for (var [id, value] of [['stop_opacity', 60], ['stop_position', 25]]) {
			var input = document.querySelector('#pop_data_' + id);
			input.value = value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		}
	});
	await ok(page);
	await drag(page, [40, 40], [140, 90]);
	let layer = await get_layer(page);
	expect(layer.params.stops.length).toBe(3);
	expect([layer.params.stops[1][0], layer.params.stops[1][2]]).toEqual([0.25, 60]);
	expect([layer.width, layer.height].map(Math.round)).toEqual([100, 50]);

	//drawn layer is edited with select tool
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	const before = await h.wait_idle(page);
	await page.locator('#action_attributes #stops').click();
	await page.locator('.gradient_presets button').nth(2).click();
	expect((await get_layer(page)).params.stops.length, 'preview').toBe(7);
	await page.locator('#popups .popup [data-id="popup_cancel"]').last().click();
	expect((await h.wait_idle(page)).document, 'cancel').toEqual(before.document);

	await page.locator('#action_attributes #stops').click();
	await page.locator('.gradient_presets button').nth(2).click();
	await page.locator('#gradient_remove').click();
	await ok(page);
	const changed = await h.wait_idle(page);
	expect((await get_layer(page)).params.stops.length).toBe(6);
	await page.evaluate(() => window.State.undo_action());
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	await page.evaluate(() => window.State.redo_action());
	expect((await h.wait_idle(page)).document).toEqual(changed.document);

	//other style starts in the same point
	await page.locator('#action_attributes #style').selectOption('diamond');
	await h.wait_idle(page);
	const diamond = await get_layer(page);
	expect([diamond.x + diamond.width / 2, diamond.y + diamond.height / 2]).toEqual([layer.x, layer.y]);
	await page.locator('#action_attributes #style').selectOption('linear');
	await h.wait_idle(page);
	expect(await get_layer(page)).toEqual({ ...diamond, x: layer.x, y: layer.y, width: layer.width, height: layer.height,
		params: { ...diamond.params, style: 'linear' } });
	await finish(page, report);
});

test('wrong gradient data from file', async ({ page }) => {
	const report = await setup(page);
	const params = await page.evaluate(async () => {
		var payload = '<img src=x onerror="window.__hacked = 1">';
		var result = [];
		for (var item of [
			null,
			{ stops: payload, style: payload, reverse: payload, radial_power: payload },
			{ stops: [[payload, payload, payload], [5, '#ff0000', 900], [null, '#00ff00', -3], 7], style: 'radial', radial_power: 1e9 },
			{ color_1: payload, color_2: null, alpha: payload, radial: payload },
		]) {
			await window.__add(item, { x: 10, y: 10, width: 50, height: 50 });
			window.__at(5, 5);
			result.push(window.AppConfig.layer.params);
		}
		return result;
	});
	const stops = [[0, '#008000', 100], [1, '#ffffff', 0]];
	expect(params[0]).toEqual({ stops, style: 'linear', reverse: false, radial_power: 0 });
	expect(params[1]).toEqual(params[0]);
	expect(params[2]).toEqual({ stops: [[0, '#00ff00', 0], [1, '#ff0000', 100]], style: 'radial', reverse: false, radial_power: 99 });
	expect(params[3]).toEqual(params[0]);
	expect(await page.evaluate(() => window.__hacked)).toBe(undefined);
	await finish(page, report);
});
