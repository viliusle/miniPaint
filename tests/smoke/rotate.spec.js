/*
 * Image > Rotate: all selected layers rotate in one step, document grows so that rotated layer fits and layer is moved
 * inside of it, locked layers are not rotated, any angle (also negative from Free Transform) is normalized.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const module = 'window.Layers.Base_gui.modules["image/rotate"]';

function get_layers(page) {
	return page.evaluate(() => window.AppConfig.layers
		.filter((layer) => layer.name.startsWith('Smoke'))
		.map((layer) => ({ name: layer.name, x: layer.x, y: layer.y, rotate: layer.rotate })));
}

test('rotate right: all selected layers, document grows', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	//background 0,0 400x300, top (active) 60,50 160x120
	await page.evaluate(() => {
		var background = window.AppConfig.layers.find((layer) => layer.name == 'Smoke background');
		window.Layers.set_extra_selection([background.id]);
	});
	const start = await h.wait_idle(page);

	await page.evaluate(module + '.right()');
	const end = await h.wait_idle(page);
	//background 300x400 after rotation: document grows to 400x400, layer moved so its rotated box starts at top
	expect([end.document.width, end.document.height]).toEqual([400, 400]);
	expect(await get_layers(page)).toEqual(expect.arrayContaining([
		{ name: 'Smoke background', x: 0, y: 50, rotate: 90 },
		{ name: 'Smoke top', x: 60, y: 50, rotate: 90 },
	]));

	await h.check_undo_redo(page, start, end);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('rotate left / right: locked layer is not rotated', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => {
		window.AppConfig.layer.locked = true;
	});
	const start = await h.wait_idle(page);
	await page.evaluate(module + '.left()');
	await page.evaluate(module + '.right()');
	const end = await h.wait_idle(page);
	expect(end).toEqual(start);
	expect(await h.get_alert_errors(page)).toEqual(['Layer is locked.', 'Layer is locked.']);
	expect(report.errors).toEqual([]);
});

test('rotate left / right: negative and fractional angle is normalized', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const top = () => page.evaluate(() => window.AppConfig.layer.rotate);
	await page.evaluate(() => {
		window.AppConfig.layer.rotate = -30.5;
	});
	await page.evaluate(module + '.left()');
	await h.wait_idle(page);
	expect(await top()).toBe(239.5);
	await page.evaluate(module + '.right()');
	await page.evaluate(module + '.right()');
	await h.wait_idle(page);
	expect(await top()).toBe(59.5);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});
