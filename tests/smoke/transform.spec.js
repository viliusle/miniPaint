/*
 * Free transform: geometry, WebGL result against CPU reference (libs/transform-mesh.js), handles on canvas, keyboard, applying
 * and canceling, layer mask, styles, groups and several selected layers, selected pixels, vector layers, adjustment layer
 * masks, number fields, snapping.
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

function load_reference() {
	var code = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'libs', 'transform-mesh.js'), 'utf8');
	var names = [...code.matchAll(/^export function (\w+)/gm)].map((match) => match[1]);
	return new Function(code.replace(/^export /gm, '') + '\nreturn { ' + names.join(', ') + ' };')();
}
const mesh = load_reference();

const PERSPECTIVE = [[60, 50], [230, 80], [210, 150], [40, 190]];

//top test layer is at 60, 50, size 160x120 (active)
async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('transform'));
	await h.wait_idle(page);
	return report;
}

async function set_mode(page, mode) {
	await page.selectOption('#action_attributes #mode', mode);
	await page.evaluate(() => document.activeElement.blur());
}

async function drag(page, from, to, modifier) {
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	await page.mouse.move(box.x + from[0] * zoom, box.y + from[1] * zoom);
	if (modifier) await page.keyboard.down(modifier);
	await page.mouse.down();
	await page.mouse.move(box.x + to[0] * zoom, box.y + to[1] * zoom, { steps: 4 });
	await page.mouse.up();
	if (modifier) await page.keyboard.up(modifier);
}

const get_shape = (page) => page.evaluate(() => {
	var session = window.Layers.Base_gui.GUI_tools.tools_modules.transform.object.session;
	return session ? { quad: session.shape.quad, warp: session.shape.warp, changed: session.shape !== session.original } : null;
});

const set_shape = (page, shape) => page.evaluate((shape) => {
	var tool = window.Layers.Base_gui.GUI_tools.tools_modules.transform.object;
	tool.update_session();
	tool.add_step();
	return tool.set_shape(shape);
}, shape);

async function apply(page) {
	await page.keyboard.press('Enter');
	return h.wait_idle(page);
}

const get_layer = (page) => page.evaluate(() => {
	var { x, y, width, height, rotate, width_original, height_original } = window.AppConfig.layer;
	return { x, y, width, height, rotate, width_original, height_original };
});

/**
 * pixels of active layer (link), its mask, or screen
 */
async function read(page, what) {
	const result = await page.evaluate((what) => {
		var layer = window.AppConfig.layer;
		var source = what == 'screen' ? document.getElementById('canvas_minipaint') : layer[what];
		var canvas = document.createElement('canvas');
		canvas.width = source.width;
		canvas.height = source.height;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(source, 0, 0);
		return { width: canvas.width, height: canvas.height, data: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data) };
	}, what);
	result.data = Uint8ClampedArray.from(result.data);
	return result;
}

/**
 * returns differences of premultiplied colors
 */
function compare(a, b) {
	expect(a.length).toBe(b.length);
	var max = 0, sum = 0, bad = 0;
	for (var i = 0; i < a.length; i += 4) {
		for (var c = 0; c < 4; c++) {
			var value = (data) => c == 3 ? data[i + 3] : data[i + c] * data[i + 3] / 255;
			var difference = Math.abs(value(a) - value(b));
			max = Math.max(max, difference);
			sum += difference;
			if (difference > 12) bad++;
		}
	}
	return { max: max, average: sum / a.length, bad: bad / a.length };
}

function expect_near(actual, expected, precision = 0.6) {
	expect(actual.length).toBe(expected.length);
	actual.forEach((point, i) => point.forEach((value, k) => {
		expect(Math.abs(value - expected[i][k]), JSON.stringify(actual)).toBeLessThanOrEqual(precision);
	}));
}

test('math: matrix, warp, geometry', () => {
	const matrix = mesh.get_quad_matrix(PERSPECTIVE);
	expect_near([[0, 0], [1, 0], [1, 1], [0, 1]].map((point) => mesh.apply_matrix(matrix, point)), PERSPECTIVE, 1e-9);
	expect_near([mesh.apply_matrix(mesh.invert_matrix(matrix), mesh.apply_matrix(matrix, [0.3, 0.7]))], [[0.3, 0.7]], 1e-9);

	const warp = mesh.get_default_warp();
	expect_near([mesh.get_warped_point(warp, 0.2, 0.9)], [[0.2, 0.9]], 1e-9);
	const dragged = mesh.drag_warp_surface(warp, 0.4, 0.6, 0.1, -0.05);
	expect_near([mesh.get_warped_point(dragged, 0.4, 0.6)], [[0.5, 0.55]], 1e-9);

	expect(mesh.is_convex(PERSPECTIVE)).toBe(true);
	expect(mesh.is_convex([[0, 0], [100, 0], [20, 20], [0, 100]])).toBe(false);
	expect(mesh.is_convex([[0, 0], [100, 0], [0, 100], [100, 100]]), 'crossed').toBe(false);

	const turn = (angle) => [[-50, -20], [50, -20], [50, 20], [-50, 20]].map(([x, y]) => {
		const a = angle * Math.PI / 180;
		return [100 + x * Math.cos(a) - y * Math.sin(a), 80 + x * Math.sin(a) + y * Math.cos(a)];
	});
	for (const angle of [0, 30, 200, 350]) {
		const geometry = mesh.get_layer_geometry({ quad: turn(angle), warp: null });
		expect(geometry.x).toBeCloseTo(50);
		expect(geometry.y).toBeCloseTo(60);
		expect(geometry.width).toBeCloseTo(100);
		expect(geometry.height).toBeCloseTo(40);
		expect(geometry.rotate % 360).toBeCloseTo(angle);
	}
	expect(mesh.get_layer_geometry({ quad: PERSPECTIVE, warp: null })).toBe(null);
	const [a, b, c, d] = turn(0);
	expect(mesh.get_layer_geometry({ quad: [b, a, d, c], warp: null }), 'mirrored').toBe(null);
	expect(mesh.get_bounds({ quad: turn(0), warp: null })).toEqual({ x: 50, y: 60, width: 100, height: 40 });

	const image_mesh = mesh.create_mesh({ quad: PERSPECTIVE, warp: dragged });
	const position = mesh.apply_matrix(matrix, mesh.get_warped_point(dragged, 0.25, 0.75));
	expect_near([mesh.find_image_point(image_mesh, ...position)], [[0.25, 0.75]], 0.01);
	expect(mesh.find_image_point(image_mesh, 1, 1)).toBe(null);
});

test('math: not changed shape draws the same image', () => {
	const data = new Uint8ClampedArray(20 * 12 * 4).map((value, i) => i % 4 == 3 ? 255 : (i * 37) % 256);
	for (const warp of [null, mesh.get_default_warp()]) {
		const result = mesh.draw_mesh({ width: 20, height: 12, data: data },
			mesh.create_mesh({ quad: [[5, 5], [25, 5], [25, 17], [5, 17]], warp: warp }, 2),
			{ x: 5, y: 5, width: 20, height: 12 }, 1, true);
		expect(compare(result, data).max).toBeLessThanOrEqual(1);
	}
});

for (const [name, warp] of [['perspective', null], ['warp', mesh.drag_warp_surface(mesh.get_default_warp(), 0.3, 0.4, 0.2, 0.15)]]) {
	test('WebGL equals CPU reference: ' + name, async ({ page }) => {
		const report = await setup(page);
		const source = await read(page, 'link');
		const shape = { quad: PERSPECTIVE, warp: warp };
		const before = await h.wait_idle(page);
		expect(await set_shape(page, shape)).toBe(true);
		const after = await apply(page);

		const bounds = mesh.get_bounds(shape);
		expect(await get_layer(page)).toEqual({ ...bounds, rotate: 0, width_original: bounds.width, height_original: bounds.height });
		const expected = mesh.draw_mesh(source, mesh.create_mesh(shape, 2), bounds, 1, true);
		const result = await read(page, 'link');
		const difference = compare(result.data, expected);
		//a little different only on sharp edges of image content: WebGL also uses smaller image levels
		expect(difference.average).toBeLessThan(1.5);
		expect(difference.bad).toBeLessThan(0.04);
		expect(result.data.filter((value, i) => i % 4 == 3 && value > 0).length).toBeGreaterThan(5000);

		expect(after.history - before.history, 'one history step').toBe(1);
		await h.check_undo_redo(page, before, after);
		expect(report.errors).toEqual([]);
	});
}

test('free mode: move, resize, rotate keep pixels of layer', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	const link = await page.evaluateHandle(() => window.AppConfig.layer.link);

	await drag(page, [140, 110], [160, 125]);
	expect_near((await get_shape(page)).quad, [[80, 65], [240, 65], [240, 185], [80, 185]]);
	//nothing is changed until applied
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	//corner keeps ratio, Shift does not
	await drag(page, [240, 185], [160, 125]);
	expect_near((await get_shape(page)).quad, [[80, 65], [160, 65], [160, 125], [80, 125]]);
	await drag(page, [160, 125], [200, 105], 'Shift');
	expect_near((await get_shape(page)).quad, [[80, 65], [200, 65], [200, 105], [80, 105]]);
	//right side
	await drag(page, [200, 85], [180, 95]);
	expect_near((await get_shape(page)).quad, [[80, 65], [180, 65], [180, 105], [80, 105]]);
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Shift+ArrowDown');
	expect_near((await get_shape(page)).quad, [[81, 75], [181, 75], [181, 115], [81, 115]]);
	//outside: rotate by 90 degrees around center (131, 95)
	await drag(page, [231, 95], [131, 195], 'Shift');
	expect_near((await get_shape(page)).quad, [[151, 45], [151, 145], [111, 145], [111, 45]]);

	const after = await apply(page);
	expect(await get_layer(page)).toEqual({ x: 81, y: 75, width: 100, height: 40, rotate: 90, width_original: 160, height_original: 120 });
	expect(await page.evaluate((link) => window.AppConfig.layer.link === link, link)).toBe(true);
	expect(after.history - before.history, 'one history step').toBe(1);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('distort, perspective, warp with mouse, undo of one drag, mirror', async ({ page }) => {
	const report = await setup(page);
	await drag(page, [220, 50], [240, 30], 'Control');
	expect_near((await get_shape(page)).quad, [[60, 50], [240, 30], [220, 170], [60, 170]]);
	await page.keyboard.press('Control+z');
	expect((await get_shape(page)).quad).toEqual([[60, 50], [220, 50], [220, 170], [60, 170]]);

	await set_mode(page, 'Distort');
	await drag(page, [140, 50], [170, 40]);
	expect_near((await get_shape(page)).quad, [[90, 40], [250, 40], [220, 170], [60, 170]]);
	//not convex: last possible shape stays
	await drag(page, [90, 40], [200, 160]);
	expect(mesh.is_convex((await get_shape(page)).quad)).toBe(true);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(100);
	expect((await get_shape(page)).changed).toBe(false);

	await set_mode(page, 'Perspective');
	await drag(page, [60, 50], [80, 52]);
	expect_near((await get_shape(page)).quad, [[80, 50], [200, 50], [220, 170], [60, 170]]);
	await page.locator('#action_attributes #reset').click();
	await page.waitForTimeout(100);
	expect((await get_shape(page)).changed).toBe(false);

	const before = await h.wait_idle(page);
	await set_mode(page, 'Warp');
	//point of image that is not near control points
	await drag(page, [140, 110], [150, 90]);
	var shape = await get_shape(page);
	const matrix = mesh.get_quad_matrix(shape.quad);
	expect_near([mesh.apply_matrix(matrix, mesh.get_warped_point(shape.warp, 0.5, 0.5))], [[150, 90]], 1);
	//corner
	const corner = mesh.apply_matrix(matrix, shape.warp[0]);
	await drag(page, corner, [corner[0] - 10, corner[1] - 5]);
	shape = await get_shape(page);
	expect_near([mesh.apply_matrix(matrix, shape.warp[0])], [[corner[0] - 10, corner[1] - 5]], 1);
	const after = await apply(page);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//mirrored image
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	await set_mode(page, 'Free');
	const source = await read(page, 'link');
	await drag(page, [220, 110], [0, 110]);
	await apply(page);
	expect(await get_layer(page)).toEqual({ x: 0, y: 50, width: 60, height: 120, rotate: 0, width_original: 60, height_original: 120 });
	const mirrored = await read(page, 'link');
	//left part of source has half transparent rectangle, now it is on the right
	expect(source.data[(10 * 160 + 20) * 4 + 3]).toBeGreaterThan(100);
	expect(mirrored.data[(10 * 60 + 52) * 4 + 3]).toBeGreaterThan(100);
	expect(mirrored.data[(5 * 60 + 2) * 4 + 3]).toBeLessThan(10);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('preview equals result, with layer mask and style', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		window.Selection.select_rect(60, 50, 90, 120);
		await window.Layers.Base_gui.modules['layer/mask'].add();
		window.AppConfig.layer.styles = { stroke: { size: 4, position: 'outside', color: '#ff00ff', opacity: 100 } };
	});
	const before = await h.wait_idle(page);
	const mask_before = await read(page, 'mask');

	const shape = { quad: PERSPECTIVE, warp: null };
	await set_shape(page, shape);
	await page.waitForTimeout(300);
	const preview = await read(page, 'screen');
	const after = await apply(page);
	await page.evaluate(() => window.Layers.render());
	await page.waitForTimeout(300);
	const result = await read(page, 'screen');
	expect(compare(preview.data, result.data).bad).toBeLessThan(0.005);

	//mask is transformed the same way
	const mask = await read(page, 'mask');
	const bounds = mesh.get_bounds(shape);
	expect([mask.width, mask.height]).toEqual([bounds.width, bounds.height]);
	const expected = mesh.draw_mesh(mask_before, mesh.create_mesh(shape, 2), bounds, 1, false);
	expect(compare(mask.data, expected).bad).toBeLessThan(0.01);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('changes are applied when other tool, layer or menu item is used', async ({ page }) => {
	const report = await setup(page);
	const start = await h.wait_idle(page);
	const x = () => page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'Smoke top').x);

	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	var state = await h.wait_idle(page);
	expect(await x()).toBe(61);
	expect(state.history - start.history, 'tool and transformation').toBe(2);

	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('transform'));
	await h.wait_idle(page);
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.Layers.select(window.AppConfig.layers[0].id));
	await h.wait_idle(page);
	expect(await x()).toBe(62);

	await page.evaluate(() => window.Layers.select(window.AppConfig.layers[1].id));
	await h.wait_idle(page);
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'image/flip.vertical', { target: 'image/flip.vertical' }));
	await h.wait_idle(page);
	expect(await x()).toBe(63);

	//keyboard shortcuts: auto adjust colors, save
	const steps = (await h.wait_idle(page)).history;
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Control+Shift+L');
	state = await h.wait_idle(page);
	expect(state.history - steps, 'transformation and colors').toBe(2);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	expect(await x()).toBe(64);
	await page.keyboard.press('ArrowLeft');
	const download = page.waitForEvent('download');
	await page.keyboard.press('Control+s');
	await page.locator('#popups .popup [data-id="popup_ok"]').click();
	const json = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
	expect(json.layers.find((layer) => layer.name == 'Smoke top').x, 'saved file').toBe(63);
	await h.wait_idle(page);

	//undo of other change cancels
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	expect(await x()).toBe(64);
	expect((await get_shape(page)).changed).toBe(false);
	expect((await h.get_alert_errors(page)).join()).toContain('transformation was canceled');
	expect(await page.evaluate(() => window.AppConfig.layers.some((layer) => layer._transform_preview)), 'no preview left').toBe(false);
	expect(report.errors).toEqual([]);
});

test('empty group: nothing to transform', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.insert({ name: 'Group', type: 'group', x: null, y: null, width: null, height: null, rotate: null }));
	await h.wait_idle(page);
	expect(await get_shape(page)).toBe(null);
	await drag(page, [100, 100], [150, 150]);
	expect((await h.get_alert_errors(page)).join()).toContain('Nothing to transform');
	expect(report.errors).toEqual([]);
});

const get_layers = (page) => page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.type != 'group')
	.map(({ name, type, x, y, width, height, rotate }) => ({ name, type, x, y, width, height, rotate })));

test('group, and layers selected with Ctrl + click', async ({ page }) => {
	const report = await setup(page);
	//group with both test layers, it is active
	await page.evaluate(async () => {
		await window.Layers.insert({ name: 'Group', type: 'group', x: null, y: null, width: null, height: null, rotate: null });
		var group = window.AppConfig.layer;
		for (var layer of window.AppConfig.layers) {
			if (layer !== group) layer.parent_id = group.id;
		}
		window.Layers.Base_gui.GUI_layers.render_layers();
	});
	var before = await h.wait_idle(page);
	expect((await get_shape(page)).quad).toEqual([[0, 0], [400, 0], [400, 300], [0, 300]]);
	await page.keyboard.press('Shift+ArrowRight');
	//rotate by 90 degrees around center
	await set_shape(page, { quad: [[360, 0], [360, 400], [60, 400], [60, 0]], warp: null });
	var after = await apply(page);
	expect(await get_layers(page)).toEqual([
		{ name: 'Smoke background', type: 'image', x: 10, y: 50, width: 400, height: 300, rotate: 90 },
		{ name: 'Smoke top', type: 'image', x: 170, y: 80, width: 160, height: 120, rotate: 90 },
	]);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//new document: top layer, then background with Ctrl + click
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	await page.evaluate(async () => {
		for (var layer of window.AppConfig.layers) layer.parent_id = 0;
		await window.Layers.select(window.AppConfig.layers.find((layer) => layer.name == 'Smoke top').id);
	});
	await h.wait_idle(page);
	const background = await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'Smoke background').id);
	await page.locator('#layers .item[data-id="' + background + '"] .layer_name').click({ modifiers: ['Control'] });
	expect(await page.locator('#layers .item.selected').count()).toBe(1);
	expect((await get_shape(page)).quad).toEqual([[0, 0], [400, 0], [400, 300], [0, 300]]);

	before = await h.wait_idle(page);
	await set_shape(page, { quad: [[20, 10], [380, 40], [360, 290], [0, 280]], warp: null });
	await page.waitForTimeout(300);
	const preview = await read(page, 'screen');
	after = await apply(page);
	await page.evaluate(() => window.Layers.render());
	await page.waitForTimeout(300);
	expect(compare(preview.data, (await read(page, 'screen')).data).bad).toBeLessThan(0.01);
	const layers = await get_layers(page);
	expect(layers[0]).toEqual({ name: 'Smoke background', type: 'image', x: 0, y: 10, width: 380, height: 280, rotate: 0 });
	expect(layers[1].x).toBeGreaterThan(50);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);
	//plain click selects only one layer
	await page.locator('#layers .item[data-id="' + background + '"] .layer_name').click();
	expect(await page.locator('#layers .item.selected').count()).toBe(0);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('selected pixels are moved, selection follows them', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Selection.select_rect(80, 60, 40, 30));
	const source = await read(page, 'link');
	const before = await h.wait_idle(page);
	expect((await get_shape(page)).quad).toEqual([[80, 60], [120, 60], [120, 90], [80, 90]]);
	await page.keyboard.press('Shift+ArrowRight');
	await page.waitForTimeout(100);
	expect(await page.evaluate(() => window.Selection.hidden), 'outline is hidden').toBe(true);
	const after = await apply(page);

	expect(await get_layer(page)).toEqual({ x: 60, y: 50, width: 160, height: 120, rotate: 0, width_original: 160, height_original: 120 });
	const result = await read(page, 'link');
	const alpha = (image, x, y) => image.data[(y * image.width + x) * 4 + 3];
	const pixel = (image, x, y) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
	//layer pixels: selection was at 20 - 60, 10 - 40
	expect(alpha(result, 25, 25), 'empty place').toBe(0);
	expect(pixel(result, 65, 25), 'moved').toEqual(pixel(source, 55, 25));
	expect(pixel(result, 5, 5), 'not selected').toEqual(pixel(source, 5, 5));
	expect(pixel(result, 100, 100), 'not selected').toEqual(pixel(source, 100, 100));
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 90, y: 60, width: 40, height: 30 });
	expect(await page.evaluate(() => window.Selection.hidden)).toBe(false);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//outside of layer: layer gets bigger
	await page.evaluate(() => window.Selection.select_rect(60, 50, 40, 40));
	await h.wait_idle(page);
	await drag(page, [80, 70], [30, 40]);
	await apply(page);
	expect(await get_layer(page)).toEqual({ x: 10, y: 20, width: 210, height: 150, rotate: 0, width_original: 210, height_original: 150 });
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('vector layers stay editable, or are converted after question', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.Layers.insert({ name: 'Shape', type: 'rectangle', render_function: ['rectangle', 'render'], is_vector: true,
			x: 20, y: 20, width: 60, height: 40,
			params: { border_size: 0, border: false, fill: true, border_color: '#000000', fill_color: '#00ff00', radius: 0 } });
	});
	var before = await h.wait_idle(page);
	expect((await get_shape(page)).quad).toEqual([[20, 20], [80, 20], [80, 60], [20, 60]]);
	//number field
	await page.locator('#action_attributes #angle input').fill('90');
	expect_near((await get_shape(page)).quad, [[70, 10], [70, 70], [30, 70], [30, 10]]);
	await page.locator('#action_attributes #apply').click();
	var after = await h.wait_idle(page);
	const shape = (await get_layers(page)).find((layer) => layer.name == 'Shape');
	expect(shape).toEqual({ name: 'Shape', type: 'rectangle', x: 20, y: 20, width: 60, height: 40, rotate: 90 });
	await h.check_undo_redo(page, before, after);

	//perspective: question, cancel
	before = await h.wait_idle(page);
	await set_shape(page, { quad: [[30, 10], [70, 20], [70, 60], [30, 70]], warp: null });
	await page.keyboard.press('Enter');
	await page.locator('#popups .popup [data-id="popup_close"]').click();
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	//ok
	await set_shape(page, { quad: [[30, 10], [70, 20], [70, 60], [30, 70]], warp: null });
	await page.keyboard.press('Enter');
	await page.locator('#popups .popup [data-id="popup_ok"]').click();
	after = await h.wait_idle(page);
	expect((await get_layers(page)).find((layer) => layer.name == 'Shape').type).toBe('image');
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//text: same scale in both directions
	await page.evaluate(async () => {
		await window.Layers.insert({ name: 'Text', type: 'text', render_function: ['text', 'render'], is_vector: true,
			x: 100, y: 100, width: 200, height: 80, rotate: 0,
			params: { boundary: 'box', kerning: 'metrics', text_direction: 'ltr', wrap_direction: 'ttb', halign: 'left', valign: 'top', wrap: 'word' },
			data: [[{ text: 'Hello', meta: { family: 'Arial', size: 30, stroke_size: 2 } }]] });
	});
	before = await h.wait_idle(page);
	await set_shape(page, { quad: [[100, 100], [200, 100], [200, 140], [100, 140]], warp: null });
	after = await apply(page);
	const text = await page.evaluate(() => {
		var { type, width, height, data } = window.AppConfig.layer;
		return { type, width, height, meta: data[0][0].meta };
	});
	expect(text).toEqual({ type: 'text', width: 100, height: 40, meta: { family: 'Arial', size: 15, stroke_size: 1 } });
	await h.check_undo_redo(page, before, after);

	//line: also perspective
	await page.evaluate(async () => {
		await window.Layers.insert({ name: 'Line', type: 'line', render_function: ['line', 'render'], is_vector: true,
			x: 50, y: 200, width: 200, height: 50, rotate: null, params: { size: 4, type: 'Simple' } });
	});
	before = await h.wait_idle(page);
	var quad = (await get_shape(page)).quad;
	await set_shape(page, { quad: [quad[0], [quad[1][0] + 30, quad[1][1]], quad[2], [quad[3][0] - 20, quad[3][1] + 10]], warp: null });
	after = await apply(page);
	const line = await page.evaluate(() => window.AppConfig.layer.type);
	expect(line).toBe('line');
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('number fields and snapping', async ({ page }) => {
	const report = await setup(page);
	await page.locator('#action_attributes #width input').fill('80');
	expect_near((await get_shape(page)).quad, [[60, 50], [140, 50], [140, 170], [60, 170]]);
	await page.locator('#action_attributes #x input').fill('100');
	expect_near((await get_shape(page)).quad, [[100, 50], [180, 50], [180, 170], [100, 170]]);
	//one step for each field
	await page.keyboard.press('Escape');
	await page.locator('#canvas_minipaint').hover();
	await page.keyboard.press('Control+z');
	expect_near((await get_shape(page)).quad, [[60, 50], [140, 50], [140, 170], [60, 170]]);
	await page.keyboard.press('Escape');

	//left edge 1 pixel from document edge
	await drag(page, [100, 100], [41, 100]);
	expect((await get_shape(page)).quad[0]).toEqual([0, 50]);
	expect(await page.locator('#action_attributes #x input').inputValue()).toBe('0');
	await page.keyboard.press('Escape');
	await page.evaluate(() => window.AppConfig.SNAP = false);
	await drag(page, [100, 100], [41, 100]);
	expect((await get_shape(page)).quad[0]).toEqual([1, 50]);
	expect(report.errors).toEqual([]);
});

test('brush strokes and mask of adjustment layer', async ({ page }) => {
	const report = await setup(page);
	//exposure inside of selection: mask of document size
	await page.evaluate(() => window.Selection.select_rect(100, 80, 120, 90));
	await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'layer/adjustment.exposure', { target: 'layer/adjustment.exposure' }));
	await h.confirm_popups(page);
	await page.evaluate(async () => {
		await window.Selection.apply(null);
		var adjustment = window.AppConfig.layer;
		adjustment.name = 'Adjustment';
		await window.Layers.insert({ type: 'brush', name: 'Strokes', render_function: ['brush', 'render'], is_vector: true,
			x: 20, y: 20, width: 100, height: 50, data: [[[0, 0, 6], [100, 0, 6], [100, 50, 6]]],
			params: { size: 6, pressure: false } });
		window.Layers.set_extra_selection([adjustment.id]);
	});
	var before = await h.wait_idle(page);
	expect(await page.evaluate(() => window.Layers.get_selected_layers().map((layer) => layer.name))).toEqual(['Strokes', 'Adjustment']);

	//move: properties only
	await page.keyboard.press('Shift+ArrowRight');
	var after = await apply(page);
	const moved = await page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.name != 'Smoke top' && layer.name != 'Smoke background')
		.map(({ name, type, x, y }) => ({ name, type, x, y })));
	expect(moved).toEqual([{ name: 'Adjustment', type: 'adjustment', x: 10, y: 0 }, { name: 'Strokes', type: 'brush', x: 30, y: 20 }]);
	await h.check_undo_redo(page, before, after);

	//rotate by 90 degrees and scale 2x: strokes stay vector
	before = await h.wait_idle(page);
	await page.locator('#action_attributes #angle input').fill('90');
	await page.locator('#action_attributes #apply').click();
	after = await h.wait_idle(page);
	const strokes = await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'Strokes'));
	expect(strokes.type).toBe('brush');
	expect(await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'Adjustment').rotate)).toBe(90);
	await h.check_undo_redo(page, before, after);

	//perspective: preview of adjustment mask equals result
	await page.evaluate(() => window.Layers.set_extra_selection([window.AppConfig.layers.find((layer) => layer.name == 'Adjustment').id]));
	var quad = (await get_shape(page)).quad;
	await set_shape(page, { quad: [quad[0], [quad[1][0] + 40, quad[1][1] - 20], quad[2], quad[3]], warp: null });
	await page.waitForTimeout(300);
	const preview = await read(page, 'screen');
	await page.keyboard.press('Enter');
	await page.locator('#popups .popup [data-id="popup_ok"]').click();
	await h.wait_idle(page);
	await page.evaluate(() => window.Layers.render());
	await page.waitForTimeout(300);
	expect(compare(preview.data, (await read(page, 'screen')).data).bad).toBeLessThan(0.01);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('move tool: box around selected layers, its handle starts free transform, outline of layer under mouse', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 50;
		canvas.height = 40;
		canvas.getContext('2d').fillStyle = '#ff0000';
		canvas.getContext('2d').fillRect(0, 0, 50, 40);
		await window.Layers.insert({ name: 'Small', type: 'image', data: canvas.toDataURL(), x: 250, y: 200 });
		window.Layers.set_extra_selection([window.AppConfig.layers.find((layer) => layer.name == 'Smoke top').id]);
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
	});
	var before = await h.wait_idle(page);
	const get_box = () => page.evaluate(() => {
		var data = window.Layers.Base_gui.GUI_tools.tools_modules.select.object.Base_selection.find_settings().data;
		return { x: data.x, y: data.y, width: data.width, height: data.height };
	});
	expect(await get_box()).toEqual({ x: 60, y: 50, width: 240, height: 190 });

	//hover: outline of layer that is not selected
	const canvas = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const hover = async (x, y) => {
		await page.mouse.move(canvas.x + x * zoom, canvas.y + y * zoom);
		await page.waitForTimeout(100);
		return page.evaluate(() => {
			var layer = window.Layers.Base_gui.GUI_tools.tools_modules.select.object.hover_layer;
			return layer ? layer.name : null;
		});
	};
	expect(await hover(20, 20)).toBe('Smoke background');
	expect(await hover(270, 220)).toBe(null);

	//drag of bottom right handle: free transform scales both layers, Enter returns to move tool
	const offset = (12 / 2.4 + 2) / zoom;
	await page.mouse.move(canvas.x + (300 + offset) * zoom, canvas.y + (240 + offset) * zoom);
	await page.mouse.down();
	await page.mouse.move(canvas.x + (360 + offset) * zoom, canvas.y + (287.5 + offset) * zoom, { steps: 4 });
	await page.mouse.up();
	expect(await page.evaluate(() => window.AppConfig.TOOL.name)).toBe('transform');
	await page.keyboard.press('Enter');
	var after = await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.TOOL.name)).toBe('select');
	const sizes = await page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.name != 'Smoke background')
		.map(({ name, width, height }) => ({ name, width: Math.round(width / 2) * 2, height: Math.round(height / 2) * 2 })));
	//1.25 times bigger
	expect(sizes).toEqual([{ name: 'Smoke top', width: 200, height: 150 }, { name: 'Small', width: 62, height: 50 }]);
	expect(await page.evaluate(() => window.Layers.get_selected_layers().length)).toBe(2);
	await h.check_undo_redo(page, before, after);

	//click on handle without drag: move tool stays
	before = await h.wait_idle(page);
	var box = await get_box();
	await page.mouse.click(canvas.x + (box.x + box.width + offset) * zoom, canvas.y + (box.y + box.height + offset) * zoom);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.TOOL.name)).toBe('select');

	//group: box around its layers
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'layer/group.group', { target: 'layer/group.group' }));
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Layers.is_group(window.AppConfig.layer))).toBe(true);
	expect(await get_box()).toEqual(box);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});
