/*
 * Tools > Sprites: visible layers are placed next to each other by their content (bottom layer first), also content
 * outside of canvas, and canvas fits them. Hidden layers stay. Undo/redo restores document exactly.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(async () => {
		for (var layer of window.AppConfig.layers) layer.visible = false;
		function make(width, height, x, y, w, h) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = '#ff0000';
			ctx.fillRect(x, y, w, h);
			return canvas.toDataURL();
		}
		//content 40x20 at 220,130
		await window.Layers.insert({ name: 'A', type: 'image', data: make(100, 100, 20, 30, 40, 20), x: 200, y: 100 });
		//content 50x50 at -30,10: partly outside of canvas
		await window.Layers.insert({ name: 'B', type: 'image', data: make(50, 50, 0, 0, 50, 50), x: -30, y: 10 });
		//content 30x80 at 100,200
		await window.Layers.insert({ name: 'C', type: 'image', data: make(30, 80, 0, 0, 30, 80), x: 100, y: 200 });
	});
	await h.wait_idle(page);
	return report;
}

async function sprites(page, gap, columns, same_size) {
	await page.evaluate(({ gap, columns, same_size }) =>
		window.Layers.Base_gui.modules['tools/sprites'].generate_sprites(gap, columns, same_size),
	{ gap, columns, same_size });
	return h.wait_idle(page);
}

const positions = (page) => page.evaluate(() => {
	var config = window.AppConfig;
	var result = { canvas: [config.WIDTH, config.HEIGHT] };
	for (var layer of config.layers) {
		if (['A', 'B', 'C'].includes(layer.name)) {
			result[layer.name] = [layer.x, layer.y];
		}
	}
	result.hidden = config.layers.filter((layer) => layer.visible == false).map((layer) => [layer.x, layer.y]);
	return result;
});

test('sprites in one row, with gap', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	const hidden = (await positions(page)).hidden;
	const after = await sprites(page, 10, 0, false);
	expect(after.history - before.history).toBe(1);
	expect(await positions(page)).toEqual({
		canvas: [140, 80],
		A: [-20, -30],
		B: [50, 0],
		C: [110, 0],
		hidden: hidden,
	});
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('sprites in same size cells, 2 columns', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	const after = await sprites(page, 0, 2, true);
	//cell 50x80, sprite in its center
	expect(await positions(page)).toMatchObject({
		canvas: [100, 160],
		A: [5 - 20, 30 - 30],
		B: [50, 15],
		C: [10, 80],
	});
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('group is one sprite, its layers are sprites if it is only one', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		var layers = window.AppConfig.layers;
		var b = layers.find((layer) => layer.name == 'B');
		await window.Layers.insert({ id: 500, type: 'group', name: 'G', composition: 'pass-through', color: null,
			x: null, y: null, width: null, height: null, rotate: null, parent_id: 0, order: b.order }, false);
		for (var layer of layers) {
			if (['B', 'C'].includes(layer.name)) layer.parent_id = 500;
		}
		window.Layers.render();
	});
	let before = await h.wait_idle(page);
	let after = await sprites(page, 0, 0, false);
	//group content: -30,10 - 130,280, moved by 70,-10 to right of A
	expect(await positions(page)).toMatchObject({
		canvas: [200, 270],
		A: [-20, -30],
		B: [40, 0],
		C: [170, 190],
	});
	await h.check_undo_redo(page, before, after);

	//only group is visible: its layers are sprites
	await page.evaluate(async () => {
		await window.State.undo_action();
		window.AppConfig.layers.find((layer) => layer.name == 'A').visible = false;
		window.Layers.render();
	});
	before = await h.wait_idle(page);
	after = await sprites(page, 0, 0, false);
	expect(await positions(page)).toMatchObject({
		canvas: [80, 80],
		B: [0, 0],
		C: [50, 0],
	});
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});
