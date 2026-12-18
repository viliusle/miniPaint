/*
 * Image > Trim: layer pixels are cropped to content without moving it in document (rotated, stretched, outside of
 * canvas), canvas is cropped to visible content and never grows. Undo/redo restores document exactly.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * adds active image layer 200x100: transparent with two rectangles, content is 120,20 - 170,80 in layer pixels
 */
async function add_layer(page, settings) {
	await page.evaluate(async (settings) => {
		var canvas = document.createElement('canvas');
		canvas.width = 200;
		canvas.height = 100;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ff0000';
		ctx.fillRect(120, 20, 40, 30);
		ctx.fillStyle = '#0000ff';
		ctx.fillRect(150, 50, 20, 30);
		await window.Layers.insert(Object.assign({ name: 'Trim', type: 'image', data: canvas.toDataURL() }, settings));
	}, settings);
	return h.wait_idle(page);
}

async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	//only tested layer is visible
	await page.evaluate(() => {
		for (var layer of window.AppConfig.layers) layer.visible = false;
		window.Layers.render();
	});
	return report;
}

/**
 * rendered document, to compare later
 */
async function save_document(page, name) {
	await page.evaluate((name) => {
		var config = window.AppConfig;
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		window.__saved = window.__saved || {};
		window.__saved[name] = { width: canvas.width, height: canvas.height,
			data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
	}, name);
}

/**
 * compares rendered documents, b is shifted by dx, dy. Returns count of pixels with difference over tolerance.
 */
async function compare(page, a, b, dx = 0, dy = 0, tolerance = 0) {
	return page.evaluate(({ a, b, dx, dy, tolerance }) => {
		a = window.__saved[a];
		b = window.__saved[b];
		var result = { different: 0, content: 0, max: 0 };
		for (var y = 0; y < a.height; y++) {
			for (var x = 0; x < a.width; x++) {
				var i = (y * a.width + x) * 4;
				var bx = x - dx;
				var by = y - dy;
				var inside = bx >= 0 && by >= 0 && bx < b.width && by < b.height;
				var j = (by * b.width + bx) * 4;
				if (a.data[i + 3] > 0) result.content++;
				for (var c = 0; c < 4; c++) {
					//premultiplied: color of transparent pixel does not matter
					var alpha_a = c == 3 ? 255 : a.data[i + 3];
					var alpha_b = c == 3 ? 255 : (inside ? b.data[j + 3] : 0);
					var value = inside ? b.data[j + c] * alpha_b / 255 : 0;
					var diff = Math.round(Math.abs(a.data[i + c] * alpha_a / 255 - value));
					result.max = Math.max(result.max, diff);
					if (diff > tolerance) {
						result.different++;
						break;
					}
				}
			}
		}
		return result;
	}, { a, b, dx, dy, tolerance });
}

async function trim(page, target, trim_white = false, tolerance = 0) {
	await page.evaluate(({ target, trim_white, tolerance }) =>
		window.Layers.Base_gui.modules['image/trim'].do_trim(target, trim_white, tolerance),
	{ target, trim_white, tolerance });
	return h.wait_idle(page);
}

const active = (page) => page.evaluate(() => {
	var layer = window.AppConfig.layer;
	return { x: layer.x, y: layer.y, width: layer.width, height: layer.height, rotate: layer.rotate,
		width_original: layer.width_original, height_original: layer.height_original,
		link: [layer.link.width, layer.link.height] };
});

test('trim layer: plain, stretched and outside of canvas', async ({ page }) => {
	const report = await setup(page);
	await add_layer(page, { x: -100, y: 30 });
	let before = await h.wait_idle(page);
	await save_document(page, 'before');
	let after = await trim(page, 'Layer');
	expect(after.history - before.history).toBe(1);
	//pixels outside of canvas (x < 0) are kept
	expect(await active(page)).toMatchObject({ x: 20, y: 50, width: 50, height: 60, link: [50, 60] });
	await save_document(page, 'after');
	expect(await compare(page, 'before', 'after')).toMatchObject({ different: 0 });
	await h.check_undo_redo(page, before, after);

	//nothing left to trim
	expect(await trim(page, 'Layer')).toEqual(after);

	//stretched layer: 2x wide
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		layer.x = 10;
		layer.width = 400;
		window.Layers.render();
	});
	before = await h.wait_idle(page);
	await save_document(page, 'before');
	after = await trim(page, 'Layer');
	expect(await active(page)).toMatchObject({ x: 250, y: 50, width: 100, height: 60, link: [50, 60] });
	await save_document(page, 'after');
	//smoothing of stretched edge was blended with removed transparent pixels: only edge alpha can differ
	expect(await compare(page, 'before', 'after', 0, 0, 70)).toMatchObject({ different: 0 });

	await h.check_undo_redo(page, before, after);

	expect(report.errors).toEqual([]);
});

test('trim rotated layer keeps content in place', async ({ page }) => {
	const report = await setup(page);
	await add_layer(page, { x: 100, y: 80, rotate: 30 });
	const before = await h.wait_idle(page);
	await save_document(page, 'before');
	const after = await trim(page, 'Layer');
	const layer = await active(page);
	expect(layer).toMatchObject({ rotate: 30, width: 50, height: 60, link: [50, 60] });
	await save_document(page, 'after');
	//same pixels, resampling of rotated edges can differ slightly
	const diff = await compare(page, 'before', 'after', 0, 0, 40);
	expect(diff.content).toBeGreaterThan(1500);
	expect(diff.different).toBe(0);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('trim canvas to visible content, also rotated, never grows', async ({ page }) => {
	const report = await setup(page);
	await add_layer(page, { x: 100, y: 80, rotate: 30 });
	const size = await page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT]);
	const before = await h.wait_idle(page);
	await save_document(page, 'before');
	const after = await trim(page, 'Canvas');
	expect(after.history - before.history).toBe(1);
	expect(after.document.width).toBeLessThan(80);
	expect(after.document.height).toBeLessThan(90);
	await save_document(page, 'after');
	//content moved to top left corner, nothing cut
	const shift = await page.evaluate(() => [window.AppConfig.layer.x, window.AppConfig.layer.y]);
	const dx = before.document.layers.at(-1).x - shift[0];
	const dy = before.document.layers.at(-1).y - shift[1];
	expect(await compare(page, 'before', 'after', dx, dy, 1)).toMatchObject({ different: 0 });
	await h.check_undo_redo(page, before, after);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//layer outside of canvas: canvas is not made bigger
	await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		layer.rotate = 0;
		layer.x = -150;
		window.Layers.render();
	});
	await trim(page, 'Canvas');
	const trimmed = await page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT, window.AppConfig.layer.x]);
	expect(trimmed).toEqual([20, 60, -150]);
	expect(size[0]).toBeGreaterThan(20);
	expect(report.errors).toEqual([]);
});

test('trim layer and canvas is one step; empty layer is skipped', async ({ page }) => {
	const report = await setup(page);
	await add_layer(page, { x: 100, y: 80 });
	const before = await h.wait_idle(page);
	await save_document(page, 'before');
	const after = await trim(page, 'Layer and canvas');
	expect(after.history - before.history).toBe(1);
	expect([after.document.width, after.document.height]).toEqual([50, 60]);
	expect(await active(page)).toMatchObject({ x: 0, y: 0, width: 50, height: 60, link: [50, 60] });
	await save_document(page, 'after');
	expect(await compare(page, 'before', 'after', 220, 100)).toMatchObject({ different: 0 });
	await h.check_undo_redo(page, before, after);

	//white is empty too
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 100;
		canvas.height = 100;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, 100, 100);
		ctx.fillStyle = '#000000';
		ctx.fillRect(10, 20, 5, 5);
		await window.Layers.insert({ name: 'White', type: 'image', data: canvas.toDataURL() });
	});
	await h.wait_idle(page);
	await trim(page, 'Layer', true, 0);
	expect(await active(page)).toMatchObject({ width: 5, height: 5, link: [5, 5] });

	//empty layer: nothing changes
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 50;
		canvas.height = 50;
		await window.Layers.insert({ name: 'Empty', type: 'image', data: canvas.toDataURL() });
	});
	const empty = await h.wait_idle(page);
	expect(await trim(page, 'Layer')).toEqual(empty);
	expect(report.errors).toEqual([]);
});

test('trim dialog', async ({ page }) => {
	const report = await setup(page);
	await add_layer(page, { x: 100, y: 80 });
	const before = await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'image/trim.trim',
		{ target: 'image/trim.trim' }));
	await h.confirm_popups(page);
	const after = await h.wait_idle(page);
	expect(await active(page)).toMatchObject({ width: 50, height: 60 });
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('trim layer crops its mask too', async ({ page }) => {
	const report = await setup(page);
	await add_layer(page, { x: 100, y: 80, rotate: 30 });
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'layer/mask.add',
		{ target: 'layer/mask.add' }));
	await h.confirm_popups(page);
	const before = await h.wait_idle(page);
	expect(before.document.layers.at(-1).mask).toMatch(/^200,100,/);
	const after = await trim(page, 'Layer');
	expect(after.document.layers.at(-1).mask).toMatch(/^50,60,/);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});
