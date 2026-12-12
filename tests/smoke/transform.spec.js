/*
 * Free transform: geometry, WebGL result against CPU reference (libs/transform-mesh.js), handles on canvas, keyboard, applying
 * and canceling, layer mask, styles.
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

test('layer that is not image', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.insert({ name: 'Group', type: 'group', x: null, y: null, width: null, height: null, rotate: null }));
	await h.wait_idle(page);
	expect(await get_shape(page)).toBe(null);
	await drag(page, [100, 100], [150, 150]);
	expect((await h.get_alert_errors(page)).join()).toContain('must contain an image');
	expect(report.errors).toEqual([]);
});
