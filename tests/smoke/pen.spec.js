/*
 * Pen tool (tools/pen.js, libs/path.js): drawing and editing of path, undo of each point, path to selection, transform.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		window.AppConfig.SNAP = false;
		await window.Layers.insert({ name: 'Empty', type: null });
	});
	await activate(page, 'pen');
	await h.wait_idle(page);
	return report;
}

const activate = (page, name) => page.evaluate((name) => window.Layers.Base_gui.GUI_tools.activate_tool(name), name);

const undo = (page) => page.evaluate(() => window.State.undo_action());

const get_count = (page) => page.evaluate(() => window.AppConfig.layers.length);

const get_layer = (page) => page.evaluate(() => {
	const { type, x, y, data, params, status } = window.AppConfig.layer;
	return JSON.parse(JSON.stringify({ type, x, y, data, params, status }));
});

const get_path = async (page) => (await get_layer(page)).data;

const get_places = async (page) => (await get_path(page)).points.map(({ x, y }) => [x, y]);

/**
 * @param {number[][]} points document coordinates, one point is a click
 */
async function drag(page, points, key) {
	const places = await page.evaluate((points) => {
		const canvas = document.getElementById('canvas_minipaint');
		const rect = canvas.getBoundingClientRect();
		const start = window.Layers.get_world_coords(0, 0);
		const zoom = window.AppConfig.ZOOM;
		return points.map(([x, y]) => [Math.round(rect.left + canvas.clientLeft + (x - start.x) * zoom),
			Math.round(rect.top + canvas.clientTop + (y - start.y) * zoom)]);
	}, points);
	if (key) await page.keyboard.down(key);
	await page.mouse.move(...places[0]);
	await page.mouse.down();
	for (const place of places.slice(1)) {
		await page.mouse.move(...place, { steps: 3 });
	}
	await page.mouse.up();
	if (key) await page.keyboard.up(key);
	await h.wait_idle(page);
}

const click = (page, x, y, key) => drag(page, [[x, y]], key);

async function draw_triangle(page) {
	await click(page, 100, 100);
	await click(page, 300, 100);
	await click(page, 300, 300);
	await click(page, 100, 100);
}

function near(actual, expected, distance = 2) {
	expect(actual.length).toBe(expected.length);
	actual.forEach((value, i) => {
		if (Array.isArray(value)) near(value, expected[i], distance);
		else expect(Math.abs(value - expected[i]), JSON.stringify(actual)).toBeLessThanOrEqual(distance);
	});
}

const get_selection = (page, points) => page.evaluate((points) => points.map(([x, y]) => window.Selection.get_value(x, y)), points);

test('draw: corners, curve, each point is undone separately, close', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await click(page, 100, 100);
	await drag(page, [[300, 100], [340, 140]]);
	await click(page, 200, 300);
	let path = await get_path(page);
	near(await get_places(page), [[100, 100], [300, 100], [200, 300]]);
	near([path.points[1].cp2.x, path.points[1].cp2.y, path.points[1].cp1.x, path.points[1].cp1.y], [340, 140, 260, 60]);
	expect(path.points.map((point) => point.smooth)).toEqual([false, true, false]);
	expect(path.closed).toBe(false);
	expect((await h.wait_idle(page)).history).toBe(before.history + 3);

	//drawing continues after undo
	await undo(page);
	await h.wait_idle(page);
	expect((await get_path(page)).points.length).toBe(2);
	await click(page, 220, 320);
	near((await get_places(page))[2], [220, 320]);

	//Backspace
	await click(page, 150, 330);
	await page.keyboard.press('Backspace');
	await h.wait_idle(page);
	expect((await get_path(page)).points.length).toBe(3);

	await click(page, 100, 100);
	path = await get_path(page);
	expect([path.closed, path.points.length]).toEqual([true, 3]);
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	expect(report.errors).toEqual([]);
});

test('closing with drag makes curve, Shift keeps 45 degrees, Alt makes corner', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await click(page, 300, 110, 'Shift');
	const [a, b] = await get_places(page);
	expect(b[1]).toBe(a[1]);
	await drag(page, [[300, 300], [260, 340]]);
	await drag(page, [[100, 100], [140, 60]]);
	let path = await get_path(page);
	expect(path.closed).toBe(true);
	near([path.points[0].cp1.x, path.points[0].cp1.y], [60, 140]);

	//new path, only next curve
	await page.keyboard.press('Escape');
	await drag(page, [[400, 200], [440, 240]], 'Alt');
	path = await get_path(page);
	expect([path.points.length, path.points[0].cp1, path.points[0].smooth]).toEqual([1, null, false]);
	expect(report.errors).toEqual([]);
});

test('one point is not left as layer: Escape, other tool', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await click(page, 100, 100);
	expect((await get_layer(page)).type).toBe('pen');
	await page.keyboard.press('Escape');
	const after = await h.wait_idle(page);
	expect(after.document).toEqual(before.document);
	expect(after.history).toBe(before.history);

	await click(page, 100, 100);
	await activate(page, 'select');
	const { document } = await h.wait_idle(page);
	expect(document.layers.map((layer) => layer.type)).toEqual([null]);
	expect(document.pixels).toBe(before.document.pixels);
	expect(report.errors).toEqual([]);
});

test('edit: points and handles are dragged, also with Select tool', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 200);
	await drag(page, [[250, 200], [300, 200]]);
	await click(page, 400, 200);
	await page.keyboard.press('Enter');
	const count = await get_count(page);
	for (const tool of ['pen', 'select']) {
		await activate(page, tool);
		if (tool == 'pen') {
			await page.evaluate(() => window.Layers.Base_gui.GUI_object.select(window.AppConfig.layer.id));
		}
		const before = await h.wait_idle(page);
		//point moves with its handles
		await drag(page, [[250, 200], [250, 150]]);
		let point = (await get_path(page)).points[1];
		near([point.x, point.y, point.cp1.x, point.cp1.y, point.cp2.x, point.cp2.y], [250, 150, 200, 150, 300, 150]);
		await h.check_undo_redo(page, before, await h.wait_idle(page));

		//other handle stays on the line and keeps length
		await drag(page, [[300, 150], [250, 250]]);
		point = (await get_path(page)).points[1];
		near([point.cp2.x, point.cp2.y, point.cp1.x, point.cp1.y], [250, 250, 250, 100]);
		//only this one
		await drag(page, [[250, 250], [300, 150]], 'Alt');
		point = (await get_path(page)).points[1];
		near([point.cp2.x, point.cp2.y, point.cp1.x, point.cp1.y], [300, 150, 250, 100]);
		expect(point.smooth).toBe(false);
		for (let i = 0; i < 3; i++) await undo(page);
		expect((await h.wait_idle(page)).document).toEqual(before.document);
	}
	expect(await get_count(page)).toBe(count);
	expect(report.errors).toEqual([]);
});

test('edit: add point on line, convert, remove, continue from both ends', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 200);
	await drag(page, [[250, 100], [320, 100]]);
	await click(page, 400, 200);
	await click(page, 400, 200); //the last one finishes
	const count = await get_count(page);
	const before = await h.wait_idle(page);

	//shape of path is the same after new point
	const get_length = () => page.evaluate(() => {
		const layer = window.AppConfig.layer;
		const { bounds } = window.Layers.Base_gui.GUI_tools.tools_modules.pen.object.get_area(layer);
		return [bounds.x, bounds.y, bounds.width, bounds.height];
	});
	const bounds = await get_length();
	const middle = await page.evaluate(() => {
		//middle of the second curve
		const [, a, b] = window.AppConfig.layer.data.points;
		const get = (key) => (a[key] + 3 * a.cp2[key] + 3 * b[key] + b[key]) / 8;
		return [get('x'), get('y')];
	});
	await click(page, ...middle);
	near((await get_places(page))[2], middle);
	near(await get_length(), bounds, 0.1);
	expect(await get_count(page)).toBe(count);

	//corner and back
	await click(page, ...middle, 'Alt');
	expect((await get_path(page)).points[2]).toMatchObject({ cp1: null, cp2: null, smooth: false });
	await click(page, ...middle, 'Alt');
	expect((await get_path(page)).points[2].smooth).toBe(true);

	await click(page, ...middle);
	near(await get_places(page), [[100, 200], [250, 100], [400, 200]]);
	await h.check_undo_redo(page, before, await h.wait_idle(page));

	//ends
	await click(page, 400, 200);
	await click(page, 400, 300);
	await page.keyboard.press('Enter');
	await click(page, 100, 200);
	await click(page, 100, 300);
	near(await get_places(page), [[400, 300], [400, 200], [250, 100], [100, 200], [100, 300]]);
	expect(await get_count(page)).toBe(count);
	expect(report.errors).toEqual([]);
});

test('path to selection: shortcut, modes, moved layer, several paths, undo', async ({ page }) => {
	const report = await setup(page);
	await draw_triangle(page);
	const before = await h.wait_idle(page);
	await page.keyboard.press('Control+Enter');
	let after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get_selection(page, [[250, 150], [150, 250], [350, 150]])).toEqual([255, 0, 0]);
	await h.check_undo_redo(page, before, after);

	const run = async (mode) => {
		await page.evaluate((mode) => window.Layers.Base_gui.modules['edit/selection'].path_to_selection(mode), mode);
		await h.wait_idle(page);
	};
	await run('replace');

	//moved with Select tool: position of layer is used
	await activate(page, 'select');
	await drag(page, [[200, 100], [300, 100]]);
	near([(await get_layer(page)).x], [100]);
	const points = [[210, 120], [280, 150], [350, 150]];
	expect(await get_selection(page, points)).toEqual([255, 255, 0]);
	await run('add');
	expect(await get_selection(page, points)).toEqual([255, 255, 255]);
	await run('subtract');
	expect(await get_selection(page, points)).toEqual([255, 0, 0]);
	await run('add');
	await run('intersect');
	expect(await get_selection(page, points)).toEqual([0, 255, 255]);

	//second path, both are selected
	await activate(page, 'pen');
	for (const [x, y] of [[50, 350], [150, 350], [150, 450], [50, 450], [50, 350]]) {
		await click(page, x, y);
	}
	await page.evaluate(() => window.Layers.set_extra_selection(window.AppConfig.layers
		.filter((layer) => layer.type == 'pen').map((layer) => layer.id)));
	await run('replace');
	expect(await get_selection(page, [[100, 400], [350, 150], [20, 20]])).toEqual([255, 255, 0]);
	expect(report.errors).toEqual([]);
});

test('top bar: own style, closed, button of selection, undo', async ({ page }) => {
	const report = await setup(page);
	await draw_triangle(page);
	const { params } = await get_layer(page);
	expect([params.fill, params.border]).toEqual([false, true]);
	const before = await h.wait_idle(page);
	await page.locator('#action_attributes #closed').click();
	await h.wait_idle(page);
	expect((await get_path(page)).closed).toBe(false);
	await page.locator('#action_attributes #fill').click();
	await h.wait_idle(page);
	expect((await get_layer(page)).params.fill).toBe(true);
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	await page.locator('#action_attributes #path_to_selection').click();
	await h.wait_idle(page);
	expect(await get_selection(page, [[250, 150], [150, 250]])).toEqual([255, 0]);

	//rectangle has other style
	await page.locator('#action_attributes #border').click();
	await h.wait_idle(page);
	const get_attributes = () => page.evaluate(() => ['pen', 'rectangle'].map((name) => {
		const { fill, border, border_size } = window.AppConfig.TOOLS.find((tool) => tool.name == name).attributes;
		return [fill, border, border_size];
	}));
	expect(await get_attributes()).toEqual([[true, false, 2], [true, true, 4]]);
	page.removeAllListeners('dialog');
	page.on('dialog', (dialog) => dialog.accept()); //question on exit
	await page.reload();
	await page.waitForFunction(() => window.Layers && window.AppConfig.TOOL.name == 'pen');
	expect(await get_attributes()).toEqual([[true, false, 2], [true, true, 4]]);
	expect(report.errors).toEqual([]);
});

test('resize, free transform and JSON keep path editable', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await drag(page, [[200, 100], [240, 140]]);
	await click(page, 100, 300);
	await click(page, 100, 100);
	const path = await get_path(page);
	const scaled = (data) => data.points.flatMap(({ x, y, cp1, cp2 }) => [x, y, cp1?.x ?? 0, cp1?.y ?? 0, cp2?.x ?? 0, cp2?.y ?? 0]);
	const size = await page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT]);

	let before = await h.wait_idle(page);
	await page.evaluate(([width, height]) => window.Layers.Base_gui.modules['image/resize'].do_resize({
		width: width / 2, height: height / 2, layers: 'All', mode: 'Lanczos', sharpen: false,
	}), size);
	let after = await h.wait_idle(page);
	near(scaled(await get_path(page)), scaled(path).map((value) => value / 2), 0.6);
	await h.check_undo_redo(page, before, after);
	await undo(page);

	//width in top bar is free transform
	await activate(page, 'select');
	before = await h.wait_idle(page);
	const input = page.locator('#action_attributes .item.width input').first();
	const width = Number(await input.inputValue());
	await input.fill(String(width * 2));
	await input.press('Enter');
	after = await h.wait_idle(page);
	const layer = await get_layer(page);
	expect(layer.type).toBe('pen');
	expect(layer.data.points[1].cp2.x - layer.data.points[1].x).toBeGreaterThan(60);
	await h.check_undo_redo(page, before, after);

	const json = await page.evaluate(() => window.Layers.Base_gui.modules['file/save'].export_as_json());
	await page.evaluate((json) => window.Layers.Base_gui.modules['file/open'].load_json(json), json);
	await h.wait_idle(page);
	const opened = await page.evaluate(() => JSON.parse(JSON.stringify(window.AppConfig.layers.find((layer) => layer.type == 'pen').data)));
	expect(opened).toEqual(layer.data);
	expect(report.errors).toEqual([]);
});
