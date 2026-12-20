/*
 * Shape tools (core/base-shape.js, core/base-point-shape.js): place of layer after drag, keys, dragging of points, editing of
 * drawn shape with handles and top bar.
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
		const canvas_el = document.getElementById('canvas_minipaint');
		const border = canvas_el.getBoundingClientRect();
		const rect = { left: border.left + canvas_el.clientLeft, top: border.top + canvas_el.clientTop, x: border.left + canvas_el.clientLeft, y: border.top + canvas_el.clientTop };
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

test('size and position of shapes, Shift keeps ratio, Alt draws from center', async ({ page }) => {
	const report = await setup(page);
	for (const [name, ratio] of [['rectangle', 1], ['ellipse', 1], ['triangle', 2 / Math.sqrt(3)], ['callout', 1.3]]) {
		await activate(page, name);
		await drag(page, [200, 200], [100, 140]);
		const layer = await get_layer(page);
		expect(layer.type).toBe(name);
		expect(layer.status).toBe(null);
		near(layer, { x: 100, y: 140, width: 100, height: 60 });

		//next shape is new, not resize of this one
		await page.keyboard.press('Escape');
		await drag(page, [200, 200], [100, 140], 'Shift');
		near(await get_layer(page), { x: 100, y: 200 - 100 / ratio, width: 100, height: 100 / ratio });

		await page.keyboard.press('Escape');
		await drag(page, [200, 200], [100, 140], 'Alt');
		near(await get_layer(page), { x: 100, y: 140, width: 200, height: 120 });
	}
	expect(report.errors).toEqual([]);
});

test('line and arrow: direction, Shift makes them straight', async ({ page }) => {
	const report = await setup(page);
	for (const name of ['line', 'arrow']) {
		await activate(page, name);
		await drag(page, [200, 200], [100, 140]);
		near(await get_layer(page), { x: 200, y: 200, width: -100, height: -60 });
		await page.keyboard.press('Escape');
		await drag(page, [200, 200], [100, 190], 'Shift');
		near(await get_layer(page), { x: 200, y: 200, width: -100, height: 0 });
		await page.keyboard.press('Escape');
		await drag(page, [200, 200], [100, 110], 'Shift');
		near(await get_layer(page), { x: 200, y: 200, width: -95, height: -95 });
	}
	expect(report.errors).toEqual([]);
});

test('click without drag: size dialog', async ({ page }) => {
	const report = await setup(page);
	const count = await page.evaluate(() => window.AppConfig.layers.length);
	await activate(page, 'star');
	await drag(page, [200, 200], [200, 200]);
	expect(await page.evaluate(() => window.AppConfig.layers.length)).toBe(count);
	await page.locator('#popups #pop_data_width').fill('80');
	await page.locator('#popups #pop_data_height').fill('50');
	await page.locator('#popups button', { hasText: 'Ok' }).click();
	await h.wait_idle(page);
	expect((await get_layer(page)).type).toBe('star');
	near(await get_layer(page), { x: 200, y: 200, width: 80, height: 50 });
	expect((await get_layer(page)).status).toBe(null);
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

test('bezier curve: two drags, points are dragged with Select tool, Shift, undo', async ({ page }) => {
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
	await drag(page, [160, 60], [200, 90], 'Shift');
	const data = (await get_layer(page)).data;
	near(data.cp1, { x: 200, y: 100 });
	expect(data.cp1.y).toBe(data.start.y);
	expect(report.errors).toEqual([]);
});

const bar = (page, key) => page.locator('#action_attributes .item.' + key + ' input').first();
const label = (page) => page.locator('#action_attributes .object_label');

async function type(page, key, value) {
	await bar(page, key).fill(String(value));
	await bar(page, key).press('Enter');
	return h.wait_idle(page);
}

const get_layers_count = (page) => page.evaluate(() => window.AppConfig.layers.length);

test('drawn shape stays selected: bar, move, resize, Escape, Delete', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'rectangle');
	await expect(label(page)).toHaveText(/New/);
	await expect(bar(page, 'width')).toHaveCount(0);
	await drag(page, [100, 100], [300, 220]);
	await expect(label(page)).not.toHaveText(/New/);
	await expect(bar(page, 'width')).toHaveValue('200');
	const count = await get_layers_count(page);

	//bar changes this shape, one step
	let before = await h.wait_idle(page);
	let after = await type(page, 'border_size', 20);
	expect(await page.evaluate(() => window.AppConfig.layer.params.border_size)).toBe(20);
	expect(after.history).toBe(before.history + 1);
	await h.check_undo_redo(page, before, after);

	//drag inside moves it
	before = await h.wait_idle(page);
	await drag(page, [200, 160], [230, 180]);
	near(await get_layer(page), { x: 130, y: 120, width: 200, height: 120 });
	await h.check_undo_redo(page, before, await h.wait_idle(page));

	//handle of right bottom corner
	before = await h.wait_idle(page);
	await drag(page, [336, 246], [366, 266]);
	near(await get_layer(page), { x: 130, y: 120, width: 230, height: 140 });
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	expect(await get_layers_count(page)).toBe(count);

	//not selected: attributes are of next shape, old one does not change
	await page.keyboard.press('Escape');
	await h.wait_idle(page);
	await expect(label(page)).toHaveText(/New/);
	await expect(bar(page, 'border_size')).toHaveValue('20');
	await type(page, 'border_size', 7);
	expect(await page.evaluate(() => window.AppConfig.layer.params.border_size)).toBe(20);
	await drag(page, [400, 100], [450, 150]);
	expect(await get_layers_count(page)).toBe(count + 1);
	expect(await page.evaluate(() => window.AppConfig.layer.params.border_size)).toBe(7);

	//click selects other shape, keys
	await drag(page, [200, 180], [200, 180]);
	await expect(bar(page, 'border_size')).toHaveValue('20');
	const { x } = await get_layer(page);
	await page.keyboard.press('ArrowRight');
	await h.wait_idle(page);
	expect((await get_layer(page)).x).toBeGreaterThan(x);
	await page.keyboard.press('Delete');
	await h.wait_idle(page);
	expect(await get_layers_count(page)).toBe(count);
	expect(report.errors).toEqual([]);
});

test('line: length and angle in bar, ends are dragged', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'line');
	await drag(page, [100, 200], [300, 200]);
	await expect(bar(page, 'length')).toHaveValue('200');
	await expect(bar(page, 'angle')).toHaveValue('0');

	//around center
	const before = await h.wait_idle(page);
	const after = await type(page, 'angle', 90);
	near(await get_layer(page), { x: 200, y: 100, width: 0, height: 200 });
	await h.check_undo_redo(page, before, after);
	await type(page, 'length', 100);
	near(await get_layer(page), { x: 200, y: 100, width: 0, height: 100 });

	await drag(page, [200, 200], [280, 180]);
	near(await get_layer(page), { x: 200, y: 100, width: 80, height: 80 });
	await activate(page, 'select');
	await h.wait_idle(page);
	await drag(page, [200, 100], [180, 60]);
	near(await get_layer(page), { x: 180, y: 60, width: 100, height: 120 });
	expect(report.errors).toEqual([]);
});

test('rectangle: radius handle, resize of rotated layer keeps opposite side', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'rectangle');
	await drag(page, [200, 150], [400, 270]);
	await drag(page, [220, 170], [250, 200]);
	expect(Math.abs(await page.evaluate(() => window.AppConfig.layer.params.radius) - 30)).toBeLessThanOrEqual(2);

	await type(page, 'angle', 90);
	const before = await h.wait_idle(page);
	//right side is at the bottom now: 100 pixels below center
	await drag(page, [300, 318], [300, 358]);
	near(await get_layer(page), { x: 180, y: 170, width: 240, height: 120, rotate: 90 });
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	expect(report.errors).toEqual([]);
});

test('top bar: fields that do not fit are in popup, buttons of number are saved', async ({ page }) => {
	await page.setViewportSize({ width: 900, height: 700 });
	const report = await setup(page);
	await activate(page, 'rectangle');
	await drag(page, [100, 100], [300, 220]);
	await expect(bar(page, 'angle')).toBeHidden();
	await page.locator('#action_attributes .more_button').click();
	await expect(bar(page, 'angle')).toBeVisible();

	//several quick steps are one change
	const before = await h.wait_idle(page);
	for (let i = 0; i < 3; i++) {
		await page.locator('#action_attributes .item.angle .increase_number').click();
	}
	await expect.poll(() => page.evaluate(() => window.State.action_history_index)).toBe(before.history + 1);
	expect((await get_layer(page)).rotate).toBe(3);

	await page.setViewportSize({ width: 1700, height: 700 });
	await expect(page.locator('#action_attributes .more')).toHaveCount(0);
	await expect(bar(page, 'angle')).toBeVisible();
	expect(report.errors).toEqual([]);
});

test('top bar: text style of whole layer, ratio of image', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'text');
	await drag(page, [100, 100], [300, 200]);
	await page.keyboard.type('Text');
	await page.evaluate(() => document.activeElement.blur());
	await activate(page, 'select');
	const before = await h.wait_idle(page);
	const after = await type(page, 'size', 50);
	expect(await page.evaluate(() => window.AppConfig.layer.data.flat().map((span) => span.meta.size))).toEqual([50]);
	await h.check_undo_redo(page, before, after);

	await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 200;
		canvas.height = 100;
		canvas.getContext('2d').fillRect(0, 0, 200, 100);
		return window.Layers.insert({ name: 'Image', type: 'image', data: canvas.toDataURL() });
	});
	await h.wait_idle(page);
	await type(page, 'width', 100);
	near(await get_layer(page), { width: 100, height: 50 });
	await page.locator('#action_attributes #original_size').click();
	await h.wait_idle(page);
	near(await get_layer(page), { width: 200, height: 100 });
	expect(report.errors).toEqual([]);
});

test('top bar: brush layer has settings and position, but no size', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'brush');
	await drag(page, [100, 100], [200, 160]);
	await activate(page, 'select');
	const before = await h.wait_idle(page);
	const after = await type(page, 'size', 30);
	expect(await page.evaluate(() => window.AppConfig.layer.params.size)).toBe(30);
	await h.check_undo_redo(page, before, after);
	await expect(bar(page, 'x')).toHaveCount(1);
	await expect(bar(page, 'width')).toHaveCount(0);
	expect(report.errors).toEqual([]);
});

test('shapes menu: button activates last shape, menu does not disturb drawing, keys', async ({ page }) => {
	const report = await setup(page);
	const button = page.locator('#tools_container > #shape');
	const menu = page.locator('#shapes_menu');
	const tool = () => page.evaluate(() => window.AppConfig.TOOL.name);
	await activate(page, 'brush');
	await expect(button).not.toHaveClass(/active/);

	//click: last shape is ready, menu is opened
	await button.click();
	await expect(menu).toBeVisible();
	await expect.poll(tool).toBe('rectangle');
	await expect(button).toHaveClass(/active/);
	await expect(page.locator('#tools_container > .brush')).not.toHaveClass(/active/);
	await expect(menu.locator('[aria-checked="true"]')).toHaveAttribute('data-key', 'rectangle');
	const count = await page.evaluate(() => Object.values(window.Layers.Base_gui.GUI_tools.tools_modules)
		.filter((item) => item.full_key.startsWith('shapes/')).length);
	await expect(menu.locator('button')).toHaveCount(count);

	//drawing starts at once and closes menu
	await drag(page, [300, 200], [400, 260]);
	await expect(menu).toHaveCount(0);
	near(await get_layer(page), { x: 300, y: 200, width: 100, height: 60 });

	//other shape, drawn one is not changed
	await button.click();
	await menu.locator('[data-key="star"]').click();
	await expect(menu).toHaveCount(0);
	await expect.poll(tool).toBe('star');
	await expect(button).toHaveClass(/active/);
	expect((await get_layer(page)).type).toBe('rectangle');

	//second click closes
	await button.click();
	await expect(menu).toBeVisible();
	await button.click();
	await expect(menu).toHaveCount(0);
	expect(await tool()).toBe('star');

	//undo returns previous tool and its highlight
	await page.evaluate(() => window.State.undo_action());
	expect(await tool()).toBe('rectangle');
	await page.evaluate(() => window.State.redo_action());

	//keyboard: first only activates, then menu
	await activate(page, 'brush');
	await expect(button).not.toHaveClass(/active/);
	await page.keyboard.press('u');
	await expect.poll(tool).toBe('star');
	await expect(menu).toHaveCount(0);
	const before = await get_layer(page);
	await page.keyboard.press('u');
	await expect(menu.locator('[data-key="star"]')).toBeFocused();
	await page.keyboard.press('Home');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Enter');
	await expect.poll(tool).toBe('arrow');
	await page.keyboard.press('u');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Escape');
	await expect(menu).toHaveCount(0);
	expect(await tool()).toBe('arrow');
	expect(await get_layer(page)).toEqual(before);

	//remembered after reload
	await activate(page, 'brush');
	page.removeAllListeners('dialog');
	page.on('dialog', (dialog) => dialog.accept()); //question on exit
	await page.reload();
	await page.waitForFunction(() => window.Layers && window.AppConfig.TOOL.name == 'brush');
	await page.keyboard.press('u');
	await expect.poll(tool).toBe('arrow');
	expect(report.errors).toEqual([]);
});

test('line style: dashed and dotted, new and drawn shape, undo', async ({ page }) => {
	const report = await setup(page);
	//parts of horizontal line that are painted
	const count_parts = (from, to, y) => page.evaluate(([from, to, y]) => {
		const canvas = document.createElement('canvas');
		canvas.width = window.AppConfig.WIDTH;
		canvas.height = window.AppConfig.HEIGHT;
		window.Layers.convert_layers_to_canvas(canvas.getContext('2d'), window.AppConfig.layer.id, false);
		const data = canvas.getContext('2d').getImageData(from, y, to - from, 1).data;
		const painted = Array.from({ length: to - from }, (_, i) => data[i * 4 + 3] > 127);
		return { parts: painted.filter((value, i) => value && !painted[i - 1]).length, first: painted[0], last: painted[painted.length - 1] };
	}, [from, to, y]);

	await activate(page, 'line');
	await drag(page, [100, 100], [400, 100]);
	near(await get_layer(page), { x: 100, y: 100, width: 300, height: 0 });
	expect((await count_parts(100, 400, 100)).parts).toBe(1);

	//drawn line is changed, one step
	const before = await h.wait_idle(page);
	await page.locator('#action_attributes #line_style').selectOption('Dashed');
	const after = await h.wait_idle(page);
	expect(after.history - before.history).toBe(1);
	expect(await page.evaluate(() => window.AppConfig.layer.params.line_style)).toBe('Dashed');
	const dashed = await count_parts(101, 399, 100);
	expect(dashed.parts).toBeGreaterThan(10);
	expect([dashed.first, dashed.last]).toEqual([true, true]);
	await h.check_undo_redo(page, before, after);
	await page.locator('#action_attributes #line_style').selectOption('Dotted');
	await h.wait_idle(page);
	expect((await count_parts(101, 399, 100)).parts).toBeGreaterThan(30);

	//next shape gets it, layer has only a value, list of tool is not changed
	await activate(page, 'rectangle');
	await page.locator('#action_attributes #line_style').selectOption('Dashed');
	await drag(page, [100, 150], [300, 250]);
	expect(await page.evaluate(() => window.AppConfig.layer.params.line_style)).toBe('Dashed');
	await page.locator('#action_attributes #fill').click();
	await h.wait_idle(page);
	const border = await count_parts(100, 300, 150);
	expect(border.parts).toBeGreaterThan(5);
	expect([border.first, border.last], 'corners').toEqual([true, true]);

	//layer of older version
	await page.evaluate(() => {
		const params = { ...window.AppConfig.layer.params };
		delete params.line_style;
		window.AppConfig.layer.params = params;
		window.AppConfig.need_render = true;
		window.Layers.Base_gui.GUI_tools.show_action_attributes();
	});
	await expect(page.locator('#action_attributes #line_style')).toHaveValue('Solid');
	expect((await count_parts(100, 300, 150)).parts).toBe(1);
	expect(report.errors).toEqual([]);
});

test('attributes: style is shared between shapes, remembered after reload, broken data is ignored', async ({ page }) => {
	const report = await setup(page);
	const get = (name) => page.evaluate((name) => Object.fromEntries(
		Object.entries(window.AppConfig.TOOLS.find((tool) => tool.name == name).attributes)
			.map(([key, item]) => [key, item !== null && typeof item == 'object' ? item.value : item])), name);
	const reload = async () => {
		await page.reload();
		await page.waitForFunction(() => window.Layers && window.AppConfig && window.Layers.Base_gui
			&& document.querySelector('#tools_container > #shape'));
	};
	page.removeAllListeners('dialog');
	page.on('dialog', (dialog) => dialog.accept()); //question on exit
	const defaults = await get('rectangle');

	//attributes of next shape
	await activate(page, 'rectangle');
	await type(page, 'radius', 15);
	await page.locator('#action_attributes #line_style').selectOption('Dashed');
	//drawn shape
	await drag(page, [100, 100], [300, 220]);
	await type(page, 'border_size', 9);
	await page.evaluate(() => {
		const { GUI_tools } = window.Layers.Base_gui;
		GUI_tools.on_attribute_change(window.AppConfig.TOOL, 'fill_color', '#ff0000');
	});
	await activate(page, 'line');
	await type(page, 'size', 12);

	const check = async () => {
		expect(await get('rectangle')).toEqual({ ...defaults, radius: 15, line_style: 'Dashed', border_size: 9, fill_color: '#ff0000' });
		expect(await get('ellipse')).toMatchObject({ line_style: 'Dashed', border_size: 9, fill_color: '#ff0000', circle: false });
		expect(await get('cog')).toEqual({ fill_color: '#ff0000' });
		expect(await get('line')).toEqual({ size: 12, line_style: 'Solid' });
		expect(await get('arrow')).toEqual({ size: 12, line_style: 'Solid' });
		expect((await get('brush')).size).toBe(4);
	};
	await check();
	await reload();
	await check();

	const set_saved = (value) => page.evaluate((value) => localStorage.setItem('shape_attributes', value), value);
	await set_saved(JSON.stringify({
		shape_style: { fill_color: 'red', border_color: 5, border_size: -1, line_style: 'Other', fill: 'yes', unknown: 1 },
		rectangle: { radius: null, square: 1 }, line_style: 'text',
	}));
	await reload();
	expect(await get('rectangle')).toEqual(defaults);
	for (const value of ['{broken', 'null', '[]', '5']) {
		await set_saved(value);
		await reload();
		expect(await get('rectangle')).toEqual(defaults);
	}

	//shape without fill and border is not visible
	await set_saved(JSON.stringify({ shape_style: { fill: false, border: false } }));
	await reload();
	expect(await get('rectangle')).toMatchObject({ fill: true, border: false });
	expect(report.errors).toEqual([]);
});
