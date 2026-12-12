/*
 * Shape tools (core/base-shape.js, core/base-point-shape.js): place of layer after drag, Ctrl key, dragging of points.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		window.AppConfig.SNAP = false;
		await window.Layers.insert({ name: 'Empty', type: null });
	});
	await h.wait_idle(page);
	return report;
}

const activate = (page, name) => page.evaluate((name) => window.Layers.Base_gui.GUI_tools.activate_tool(name), name);

const get_layer = (page) => page.evaluate(() => {
	const { type, x, y, width, height, rotate, status, data } = window.AppConfig.layer;
	return JSON.parse(JSON.stringify({ type, x, y, width, height, rotate, status, data }));
});

async function drag(page, from, to, key) {
	const [a, b] = await page.evaluate((points) => {
		const rect = document.getElementById('canvas_minipaint').getBoundingClientRect();
		const start = window.Layers.get_world_coords(0, 0);
		const zoom = window.AppConfig.ZOOM;
		return points.map(([x, y]) => [Math.round(rect.x + (x - start.x) * zoom), Math.round(rect.y + (y - start.y) * zoom)]);
	}, [from, to]);
	await page.mouse.move(...a);
	await page.mouse.down();
	if (key) await page.keyboard.down(key);
	await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
	await page.mouse.move(...b);
	await page.mouse.up();
	if (key) await page.keyboard.up(key);
	await h.wait_idle(page);
}

const near = (actual, expected) => {
	for (const key in expected) {
		expect(Math.abs(actual[key] - expected[key]), key + ': ' + actual[key]).toBeLessThanOrEqual(2);
	}
};

test('size and position of shapes, Ctrl keeps ratio', async ({ page }) => {
	const report = await setup(page);
	for (const [name, ratio] of [['rectangle', 1], ['ellipse', 1], ['triangle', 2 / Math.sqrt(3)], ['callout', 1.3]]) {
		await activate(page, name);
		await drag(page, [200, 200], [100, 140]);
		const layer = await get_layer(page);
		expect(layer.type).toBe(name);
		expect(layer.status).toBe(null);
		near(layer, { x: 100, y: 140, width: 100, height: 60 });

		await drag(page, [200, 200], [100, 140], 'Control');
		near(await get_layer(page), { x: 100, y: 200 - 100 / ratio, width: 100, height: 100 / ratio });
	}
	expect(report.errors).toEqual([]);
});

test('line and arrow: direction, Ctrl makes them straight', async ({ page }) => {
	const report = await setup(page);
	for (const name of ['line', 'arrow']) {
		await activate(page, name);
		await drag(page, [200, 200], [100, 140]);
		near(await get_layer(page), { x: 200, y: 200, width: -100, height: -60 });
		await drag(page, [200, 200], [100, 140], 'Control');
		near(await get_layer(page), { x: 200, y: 200, width: -100, height: 0 });
	}
	expect(report.errors).toEqual([]);
});

test('click without drag adds nothing', async ({ page }) => {
	const report = await setup(page);
	const count = await page.evaluate(() => window.AppConfig.layers.length);
	await activate(page, 'star');
	await drag(page, [200, 200], [200, 200]);
	expect(await page.evaluate(() => window.AppConfig.layers.length)).toBe(count);
	expect(report.errors).toEqual([]);
});

test('polygon: corners are added by clicks, dragged with Select tool, undo', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'polygon');
	for (const point of [[100, 100], [250, 120], [180, 260]]) {
		await drag(page, point, point);
	}
	await page.keyboard.press('Escape');
	const layer = await get_layer(page);
	expect(layer.status).toBe(null);
	expect(layer.data.length).toBe(3);
	near(layer.data[1], { x: 250, y: 120 });

	await activate(page, 'select');
	await h.wait_idle(page);
	await drag(page, [250, 120], [300, 150]);
	const changed = await get_layer(page);
	near(changed.data[1], { x: 300, y: 150 });
	expect([changed.data[0], changed.data[2], changed.x, changed.y]).toEqual([layer.data[0], layer.data[2], layer.x, layer.y]);

	await page.evaluate(() => window.State.undo_action());
	expect((await get_layer(page)).data).toEqual(layer.data);
	expect(report.errors).toEqual([]);
});

test('bezier curve: two drags, points are dragged with Select tool, Ctrl, undo', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'bezier_curve');
	await drag(page, [100, 100], [160, 60]);
	await drag(page, [300, 200], [240, 260]);
	const layer = await get_layer(page);
	expect(layer.status).toBe(null);
	near(layer.data.start, { x: 100, y: 100 });
	near(layer.data.cp1, { x: 160, y: 60 });
	near(layer.data.end, { x: 300, y: 200 });
	near(layer.data.cp2, { x: 240, y: 260 });

	await activate(page, 'select');
	await h.wait_idle(page);
	await drag(page, [240, 260], [200, 280]);
	near((await get_layer(page)).data.cp2, { x: 200, y: 280 });
	await page.evaluate(() => window.State.undo_action());
	expect((await get_layer(page)).data).toEqual(layer.data);

	//horizontal control line
	await h.wait_idle(page);
	await drag(page, [160, 60], [200, 90], 'Control');
	const data = (await get_layer(page)).data;
	near(data.cp1, { x: 200, y: 100 });
	expect(data.cp1.y).toBe(data.start.y);
	expect(report.errors).toEqual([]);
});
