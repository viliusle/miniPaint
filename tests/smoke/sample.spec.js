/*
 * Sample document (Help > Open Sample Image, images/sample.json) and a file saved by an old version
 * (fixtures/legacy-4.7.1.json): they open without errors, are migrated, and JSON save + open keeps them exactly.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

async function run_target(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	await page.waitForTimeout(300);
	return h.wait_idle(page);
}

async function open_json_url(page, url) {
	await page.evaluate(async (url) => {
		var json = await (await window.fetch(url)).json();
		await window.Layers.Base_gui.modules['file/open'].load_json(json);
	}, url);
	await page.waitForTimeout(300);
	return h.wait_idle(page);
}

/**
 * saves document as JSON and opens it again, result must be the same
 */
async function check_round_trip(page, before) {
	await page.evaluate(async () => {
		var json = window.Layers.Base_gui.modules['file/save'].export_as_json();
		await window.Layers.Base_gui.modules['file/open'].load_json(json);
	});
	await page.waitForTimeout(300);
	const after = await h.wait_idle(page);
	expect(after.document.pixels).toBe(before.document.pixels);
	expect(after.document.layers).toEqual(before.document.layers);
}

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}

test('sample image: opens from Help menu, shows main features, undo, JSON round trip', async ({ page }) => {
	const report = await h.open_app(page);
	const empty = await h.wait_idle(page);
	const opened = await run_target(page, 'file/open.open_sample');

	const summary = await page.evaluate(() => {
		var layers = window.AppConfig.layers;
		return {
			size: [window.AppConfig.WIDTH, window.AppConfig.HEIGHT],
			count: layers.length,
			types: [...new Set(layers.map((layer) => layer.type))].sort(),
			nested: layers.filter((layer) => layer.parent_id != 0).length,
			masks: layers.filter((layer) => layer.mask != null).length,
			styles: layers.filter((layer) => layer.styles != null).length,
			filters: layers.filter((layer) => layer.filters.length > 0).length,
		};
	});
	expect(summary.size).toEqual([1000, 650]);
	expect(summary.count).toBe(17);
	expect(summary.types).toEqual(['adjustment', 'ellipse', 'group', 'image', 'rectangle', 'star', 'text']);
	expect(summary.nested).toBeGreaterThan(0);
	expect(summary.masks).toBe(1);
	expect(summary.styles).toBeGreaterThan(0);
	expect(summary.filters).toBe(1);
	expect(opened.document.pixels).not.toBe(empty.document.pixels);

	//one undo step restores empty document
	await page.evaluate(() => window.State.undo_action());
	expect((await h.wait_idle(page)).document.pixels).toBe(empty.document.pixels);
	await page.evaluate(() => window.State.redo_action());
	const redone = await h.wait_idle(page);
	expect(redone.document.pixels).toBe(opened.document.pixels);

	await check_round_trip(page, redone);
	await finish(page, report);
});

test('JSON of version 4.7.1: old layer types are migrated, JSON round trip', async ({ page }) => {
	const report = await h.open_app(page);
	await open_json_url(page, 'tests/smoke/fixtures/legacy-4.7.1.json');

	const summary = await page.evaluate(() => {
		var layers = window.AppConfig.layers;
		return {
			size: [window.AppConfig.WIDTH, window.AppConfig.HEIGHT],
			count: layers.length,
			old_types: layers.filter((layer) => ['borders', 'star24'].includes(layer.type)).length,
			legacy: layers.filter((layer) => / \(legacy\)$/.test(layer.name)).map((layer) => layer.type),
			guides: window.AppConfig.guides.length,
		};
	});
	expect(summary).toEqual({ size: [1000, 750], count: 45, old_types: 0, legacy: ['rectangle'], guides: 3 });

	//its image layer is SVG data URL, it is saved as PNG, which changes resized pixels a little: first save makes it PNG
	await page.evaluate(async () => {
		await window.Layers.Base_gui.modules['file/open'].load_json(window.Layers.Base_gui.modules['file/save'].export_as_json());
	});
	await page.waitForTimeout(300);
	await check_round_trip(page, await h.wait_idle(page));
	await finish(page, report);
});

test('JSON with removed Effects > Borders filter: it becomes outside stroke style', async ({ page }) => {
	const report = await h.open_app(page);
	const result = await page.evaluate(async () => {
		var json = JSON.parse(window.Layers.Base_gui.modules['file/save'].export_as_json());
		var layer = json.layers[0];
		layer.filters = [
			{ name: 'grayscale', id: 1, params: { value: 100 } },
			{ name: 'borders', id: 2, params: { size: 12, color: '#ff0000' } },
		];
		await window.Layers.Base_gui.modules['file/open'].load_json(JSON.stringify(json));
		var opened = window.AppConfig.layers[0];
		return { filters: opened.filters.map((filter) => filter.name), styles: opened.styles };
	});
	expect(result).toEqual({
		filters: ['grayscale'],
		styles: { stroke: { size: 12, position: 'outside', color: '#ff0000', opacity: 100 } },
	});
	await h.wait_idle(page);
	await finish(page, report);
});
