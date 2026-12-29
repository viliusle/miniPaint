/*
 * Several selected layers (Ctrl or Shift + click in layers panel), like in Photoshop: visibility, arrange (one step,
 * top, bottom, arrows of layers panel), opacity field and its reset, composition. Each change is one history step.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * opens app with layers A, B, C, D (top first), A is active and B, D are selected too
 */
async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		for (var name of ['D', 'C', 'B', 'A']) {
			var canvas = document.createElement('canvas');
			canvas.width = 40;
			canvas.height = 30;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = { A: '#ff0000', B: '#00ff00', C: '#0000ff', D: '#ffff00' }[name];
			ctx.fillRect(0, 0, 40, 30);
			await window.Layers.insert({ name: name, type: 'image', data: canvas.toDataURL(), x: 20, y: 20 });
		}
		window.__select = (names) => {
			var layers = names.map((name) => window.AppConfig.layers.find((layer) => layer.name == name));
			return window.Layers.select(layers[0].id).then(() => window.Layers.set_extra_selection(layers.map((layer) => layer.id)));
		};
		window.__order = () => window.Layers.get_sorted_layers().map((layer) => layer.name).join('');
		await window.__select(['A', 'B', 'D']);
	});
	await h.wait_idle(page);
	return report;
}

async function menu(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	return h.wait_idle(page);
}

const get = (page, key) => page.evaluate((key) => Object.fromEntries(window.AppConfig.layers
	.filter((layer) => layer.name.length == 1).map((layer) => [layer.name, layer[key]])), key);

test('visibility of selected layers', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await menu(page, 'layer/visibility.toggle');
	const after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get(page, 'visible')).toEqual({ A: false, B: false, C: true, D: false });
	await h.check_undo_redo(page, before, after);

	//state of active layer is used for all
	await page.evaluate(() => window.Layers.set_extra_selection(window.AppConfig.layers
		.filter((layer) => ['A', 'C'].includes(layer.name)).map((layer) => layer.id)));
	await menu(page, 'layer/visibility.toggle');
	expect(await get(page, 'visible')).toEqual({ A: true, B: false, C: true, D: false });

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('arrange selected layers', async ({ page }) => {
	const report = await setup(page);
	expect(await page.evaluate(() => window.__order())).toBe('ABCD');

	//up: A is at top and stays, B stays below it, D moves
	var before = await h.wait_idle(page);
	await menu(page, 'layer/move.up');
	var after = await h.wait_idle(page);
	expect(await page.evaluate(() => window.__order())).toBe('ABDC');
	expect(after.history).toBe(before.history + 1);
	await h.check_undo_redo(page, before, after);

	//down: each moves one step, together
	await page.evaluate(() => window.__select(['B', 'D']));
	await menu(page, 'layer/move.down');
	expect(await page.evaluate(() => window.__order())).toBe('ACBD');
	await menu(page, 'layer/move.down');
	expect(await page.evaluate(() => window.__order())).toBe('ACBD');

	//arrow of layers panel
	await page.locator('#layer_up').click();
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.__order())).toBe('ABDC');

	//top and bottom keep sequence
	before = await h.wait_idle(page);
	await menu(page, 'layer/move.bottom');
	after = await h.wait_idle(page);
	expect(await page.evaluate(() => window.__order())).toBe('ACBD');
	await h.check_undo_redo(page, before, after);
	await menu(page, 'layer/move.top');
	expect(await page.evaluate(() => window.__order())).toBe('BDAC');
	before = await h.wait_idle(page);
	await menu(page, 'layer/move.top');
	expect((await h.wait_idle(page)).history).toBe(before.history);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('opacity and composition of selected layers', async ({ page }) => {
	const report = await setup(page);

	//opacity field
	var before = await h.wait_idle(page);
	const opacity = page.locator('#layer_opacity input');
	await opacity.fill('40');
	//preview
	expect(await get(page, 'opacity')).toEqual({ A: 40, B: 40, C: 100, D: 40 });
	expect(await page.evaluate(() => window.State.action_history_index)).toBe(before.history);
	await opacity.press('Enter');
	var after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get(page, 'opacity')).toEqual({ A: 40, B: 40, C: 100, D: 40 });
	await h.check_undo_redo(page, before, after);

	//Escape cancels
	await opacity.fill('10');
	await opacity.press('Escape');
	expect((await h.wait_idle(page)).history).toBe(after.history);
	expect(await get(page, 'opacity')).toEqual({ A: 40, B: 40, C: 100, D: 40 });

	//composition in layers panel
	before = await h.wait_idle(page);
	await page.locator('#layer_composition').selectOption('screen');
	after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get(page, 'composition')).toEqual({ A: 'screen', B: 'screen', C: 'source-over', D: 'screen' });
	await h.check_undo_redo(page, before, after);

	//composition
	before = await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'layer/composition.composition',
		{ target: 'layer/composition.composition', parameter: null }));
	await page.locator('#pop_data_composition').selectOption('multiply');
	await page.locator('#popups [data-id="popup_ok"]').click();
	after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get(page, 'composition')).toEqual({ A: 'multiply', B: 'multiply', C: 'source-over', D: 'multiply' });
	await h.check_undo_redo(page, before, after);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('composition list: mixed values, readable names, adjustment layers, old values', async ({ page }) => {
	const report = await setup(page);
	const open_dialog = () => menu(page, 'layer/composition.composition');
	const options = (id) => page.locator(id + ' option').evaluateAll((items) => items.map((item) => item.value));

	//different values: nothing is selected, Ok changes nothing
	await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'B').composition = 'screen');
	var before = await h.wait_idle(page);
	await open_dialog();
	expect(await page.locator('#pop_data_composition').inputValue()).toBe('');
	expect(await page.locator('#pop_data_composition option[value="source-over"]').textContent()).toBe('Normal');
	expect(await page.locator('#pop_data_composition optgroup').count()).toBeGreaterThan(3);
	expect(await options('#pop_data_composition')).not.toContain('darker');
	await page.locator('#popups [data-id="popup_ok"]').click();
	expect((await h.wait_idle(page)).history).toBe(before.history);
	expect(await get(page, 'composition')).toEqual({ A: 'source-over', B: 'screen', C: 'source-over', D: 'source-over' });
	expect(await page.locator('#layer_composition').inputValue()).toBe('');

	//Cancel restores preview
	await open_dialog();
	await page.locator('#pop_data_composition').selectOption('difference');
	expect(await get(page, 'composition')).toEqual({ A: 'difference', B: 'difference', C: 'source-over', D: 'difference' });
	await page.locator('#popups [data-id="popup_cancel"]').click();
	await h.wait_idle(page);
	expect(await get(page, 'composition')).toEqual({ A: 'source-over', B: 'screen', C: 'source-over', D: 'source-over' });

	//adjustment layer: only blend modes, old value of file is replaced
	await page.evaluate(async () => {
		await window.Layers.insert({ name: 'E', type: 'adjustment', data: { kind: 'exposure', exposure: 0, offset: 0, gamma: 1 }, composition: 'darker',
			x: null, y: null, width: null, height: null, rotate: null });
	});
	await h.wait_idle(page);
	expect((await get(page, 'composition')).E).toBe('darken');
	const values = await options('#layer_composition');
	expect(values).toContain('multiply');
	expect(values).not.toContain('destination-out');
	expect(values).not.toContain('pass-through');

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('clip selected layers: menu and button in layers panel', async ({ page }) => {
	const report = await setup(page);
	const button = page.locator('#layer_clipped');
	const rows = page.locator('#layers .item.clipped');
	const all = { A: true, B: true, C: false, D: true };
	const none = { A: false, B: false, C: false, D: false };

	const before = await h.wait_idle(page);
	expect(await button.getAttribute('aria-pressed')).toBe('false');
	await button.click();
	const after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get(page, 'clipped')).toEqual(all);
	expect(await button.getAttribute('aria-pressed')).toBe('true');
	await expect(rows).toHaveCount(3);
	await h.check_undo_redo(page, before, after);

	//undo also updates the list and button
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	await expect(rows).toHaveCount(0);
	expect(await button.getAttribute('aria-pressed')).toBe('false');

	//menu: some are clipped - all become clipped, then all are released. Blend mode stays.
	await page.evaluate(() => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'B');
		layer.clipped = true;
		layer.composition = 'multiply';
	});
	await menu(page, 'layer/clip.clip');
	expect(await get(page, 'clipped')).toEqual(all);
	await expect(rows).toHaveCount(3);
	await menu(page, 'layer/clip.clip');
	expect(await get(page, 'clipped')).toEqual(none);
	expect((await get(page, 'composition')).B).toBe('multiply');

	//clipped layer has only blend modes
	await menu(page, 'layer/clip.clip');
	const values = await page.locator('#layer_composition option').evaluateAll((items) => items.map((item) => item.value));
	expect(values).toContain('screen');
	expect(values).not.toContain('destination-out');

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('align and distribute selected layers, buttons of move tool', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		var positions = { A: [10, 10], B: [100, 60], C: [250, 30] };
		for (var layer of window.AppConfig.layers) {
			if (positions[layer.name]) {
				[layer.x, layer.y] = positions[layer.name];
			}
		}
		await window.__select(['A', 'B', 'C']);
	});
	const get_positions = async () => {
		var x = await get(page, 'x');
		var y = await get(page, 'y');
		return ['A', 'B', 'C'].map((name) => [x[name], y[name]]);
	};

	//align: to rectangle around selected layers
	var before = await h.wait_idle(page);
	await menu(page, 'layer/align.right');
	var after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get_positions()).toEqual([[250, 10], [250, 60], [250, 30]]);
	await h.check_undo_redo(page, before, after);
	await menu(page, 'layer/align.middle');
	expect(await get_positions()).toEqual([[250, 35], [250, 35], [250, 35]]);
	await page.evaluate(() => window.State.undo_action());
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//distribute: first and last stay
	await menu(page, 'layer/align.distribute_left');
	expect(await get_positions()).toEqual([[10, 10], [130, 60], [250, 30]]);
	await menu(page, 'layer/align.distribute_vertical');
	expect(await get_positions()).toEqual([[10, 10], [130, 60], [250, 35]]);

	//button of move tool
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	await h.wait_idle(page);
	await page.locator('#action_attributes #align_top').click();
	await h.wait_idle(page);
	expect(await get_positions()).toEqual([[10, 10], [130, 10], [250, 10]]);
	await expect(page.locator('#action_attributes #align_top')).toHaveAttribute('aria-pressed', 'false');

	//one layer: to canvas, by its not transparent pixels
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 60;
		canvas.height = 60;
		canvas.getContext('2d').fillRect(20, 20, 20, 20);
		await window.Layers.insert({ name: 'E', type: 'image', data: canvas.toDataURL(), x: 100, y: 100 });
	});
	await h.wait_idle(page);
	await menu(page, 'layer/align.left');
	await menu(page, 'layer/align.bottom');
	const size = await page.evaluate(() => window.AppConfig.HEIGHT);
	expect([(await get(page, 'x')).E, (await get(page, 'y')).E]).toEqual([-20, size - 40]);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('move tool: click selects one layer, Ctrl + click adds or removes layer', async ({ page }) => {
	const report = await setup(page);
	//A, B, C do not overlap, D is under A
	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 300;
		window.Layers.Base_gui.prepare_canvas();
		var positions = { A: [10, 10], B: [100, 60], C: [250, 30] };
		for (var layer of window.AppConfig.layers) {
			if (positions[layer.name]) {
				[layer.x, layer.y] = positions[layer.name];
			}
		}
		await window.__select(['A', 'B']);
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
	});
	await h.wait_idle(page);
	const canvas = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const points = { A: [15, 15], B: [110, 70], C: [260, 40] };
	const click = async (name, modifier) => {
		//page.mouse.click() has no modifiers
		if (modifier) await page.keyboard.down(modifier);
		await page.mouse.click(canvas.x + points[name][0] * zoom, canvas.y + points[name][1] * zoom);
		if (modifier) await page.keyboard.up(modifier);
		await h.wait_idle(page);
	};
	const selected = () => page.evaluate(() => window.Layers.get_selected_layers().map((layer) => layer.name).join(''));
	expect(await selected()).toBe('AB');
	const before = await h.wait_idle(page);

	//other layer, then layer that was selected with others: only it is selected
	await click('C');
	expect(await selected()).toBe('C');
	await click('A');
	expect(await selected()).toBe('A');

	//same in layers panel
	await page.evaluate(() => window.__select(['A', 'B']));
	await click('C');
	await page.locator('#layers .item[data-id="' + await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'A').id) + '"] #layer_name').click();
	await h.wait_idle(page);
	expect(await selected()).toBe('A');

	//Ctrl + click: add, remove, active layer can be removed too, last one stays
	await click('B', 'Control');
	expect(await selected()).toBe('AB');
	await click('C', 'Control');
	expect(await selected()).toBe('ABC');
	await click('A', 'Control');
	expect(await selected()).toBe('BC');
	await click('C', 'Control');
	expect(await selected()).toBe('B');
	await click('B', 'Control');
	expect(await selected()).toBe('B');

	//layers were not moved
	expect((await h.wait_idle(page)).document.layers).toEqual(before.document.layers);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('top bar: box of selected layers, only basic fields, units', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 300;
		window.Layers.Base_gui.prepare_canvas();
		var positions = { A: [10, 10], B: [100, 60] };
		for (var layer of window.AppConfig.layers) {
			if (positions[layer.name]) {
				[layer.x, layer.y] = positions[layer.name];
			}
		}
		window.AppConfig.layers.find((layer) => layer.name == 'B').rotate = 30;
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
		await window.__select(['A', 'B']);
		window.Layers.render();
	});
	await h.wait_idle(page);
	const input = (key) => page.locator('#action_attributes .item.' + key + ' input').first();
	const type = async (key, value) => {
		await input(key).fill(value);
		await input(key).press('Enter');
		return h.wait_idle(page);
	};
	const geometry = async () => {
		var x = await get(page, 'x');
		var rotate = await get(page, 'rotate');
		return { A: [x.A, rotate.A], B: [x.B, rotate.B] };
	};

	//X: box around both layers, B is rotated
	const box = await page.evaluate(() => window.Layers.Base_gui.GUI_tools.tools_modules.transform.object.get_layers_box());
	await expect(input('x')).toHaveValue(String(Math.round(box.x)));
	var before = await h.wait_idle(page);
	var after = await type('x', String(Math.round(box.x) + 40));
	expect(after.history).toBe(before.history + 1);
	expect(await geometry()).toEqual({ A: [50, 0], B: [140, 30] });
	await h.check_undo_redo(page, before, after);

	//only basic fields: no rotation, color, text and parameters of layer kind
	const visible = () => page.evaluate(() => Object.fromEntries(['angle', 'color', 'font', 'border_size', 'width'].map(
		(key) => [key, document.querySelector('#action_attributes .item.' + key) != null])));
	await page.evaluate(async () => {
		for (var name of ['S1', 'S2']) {
			await window.Layers.insert({ name: name, type: 'rectangle', render_function: ['rectangle', 'render'], x: 200,
				y: 150, width: 50, height: 40, color: '#ff0000', params: { border_size: 4, border: '#000000', fill: '#00ff00' } });
		}
	});
	await h.wait_idle(page);
	expect(await visible()).toEqual({ angle: true, color: true, font: false, border_size: true, width: true });
	await page.evaluate(() => window.__select(['S2', 'S1']));
	await h.wait_idle(page);
	expect(await visible()).toEqual({ angle: false, color: false, font: false, border_size: false, width: true });
	await page.evaluate(() => window.__select(['A', 'B']));
	await h.wait_idle(page);

	//not changed text: nothing
	before = await h.wait_idle(page);
	expect((await type('x', await input('x').inputValue())).history).toBe(before.history);

	await type('x', '0');
	expect(await page.evaluate(() => window.Layers.Base_gui.GUI_tools.tools_modules.transform.object
		.get_layers_box().x)).toBeCloseTo(0, 0);

	//one layer in centimeters: undo restores value in pixels
	await page.evaluate(async () => {
		window.Layers.Base_gui.GUI_object.Helper.setCookie('default_units', 'centimeters');
		await window.__select(['C']);
	});
	before = await h.wait_idle(page);
	after = await type('x', '1');
	expect((await get(page, 'x')).C).toBe(28); //1 cm at 72 dpi = 28.35 px, rounded
	await h.check_undo_redo(page, before, after);
	await page.evaluate(() => window.Layers.Base_gui.GUI_object.Helper.setCookie('default_units', 'pixels'));

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('move tool: selection box selects layers it touches', async ({ page }) => {
	const report = await setup(page);
	//D is background, A, B, C are small, E is as big as document with small content, F is brush stroke without size
	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 300;
		window.Layers.Base_gui.prepare_canvas();
		var boxes = { A: [10, 10, 40, 30], B: [100, 60, 40, 30], C: [250, 30, 40, 30], D: [0, 0, 400, 300] };
		for (var layer of window.AppConfig.layers) {
			if (boxes[layer.name]) {
				[layer.x, layer.y, layer.width, layer.height] = boxes[layer.name];
			}
		}
		var canvas = document.createElement('canvas');
		canvas.width = 400;
		canvas.height = 300;
		canvas.getContext('2d').fillRect(300, 200, 40, 40);
		await window.Layers.insert({ name: 'E', type: 'image', data: canvas.toDataURL(), x: 0, y: 0 });
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
		window.__layer = (name) => window.AppConfig.layers.find((layer) => layer.name == name);
		await window.__select(['A']);
	});
	const at = (x, y) => page.evaluate(([x, y]) => {
		var canvas_el = document.getElementById('canvas_minipaint');
		var border = canvas_el.getBoundingClientRect();
		var rect = { left: border.left + canvas_el.clientLeft, top: border.top + canvas_el.clientTop, x: border.left + canvas_el.clientLeft, y: border.top + canvas_el.clientTop };
		return [rect.left + x * window.AppConfig.ZOOM, rect.top + y * window.AppConfig.ZOOM];
	}, [x, y]);
	const drag = async (from, to, modifier, key) => {
		if (modifier) await page.keyboard.down(modifier);
		await page.mouse.move(...await at(...from));
		await page.mouse.down();
		await page.mouse.move(...await at(...to), { steps: 5 });
		if (key) await page.keyboard.press(key);
		await page.mouse.up();
		if (modifier) await page.keyboard.up(modifier);
		return h.wait_idle(page);
	};
	const select = (names) => page.evaluate((names) => window.__select(names), names);
	const selected = () => page.evaluate(() => window.Layers.get_selected_layers().map((layer) => layer.name).join(''));
	const before = await h.wait_idle(page);

	//Ctrl: from any place, background around the box is skipped, touched layers are enough
	const boxed = await drag([5, 100], [110, 5], 'Control');
	expect(await selected()).toBe('AB');
	await drag([80, 20], [270, 100], 'Control');
	expect(await selected()).toBe('BC');
	//content of big layer
	await drag([280, 180], [360, 260], 'Control');
	expect(await selected()).toBe('E');
	await drag([80, 20], [270, 100], 'Control');
	//Shift adds
	await page.keyboard.down('Shift');
	await drag([5, 50], [20, 5], 'Control');
	await page.keyboard.up('Shift');
	expect(await selected()).toBe('BCA');
	//nothing is touched, Escape
	await drag([160, 200], [200, 240], 'Control');
	expect(await selected()).toBe('BCA');
	await drag([280, 180], [360, 260], 'Control', 'Escape');
	expect(await selected()).toBe('BCA');
	expect(boxed.document.layers).toEqual(before.document.layers);

	//locked layer: drag draws box, locked and hidden layers are not selected, click still selects it
	await page.evaluate(() => {
		window.__layer('D').locked = true;
		window.__layer('C').visible = false;
		window.Layers.render();
	});
	await select(['A']);
	await drag([160, 10], [5, 100]);
	expect(await selected()).toBe('AB');
	await drag([200, 10], [390, 290]);
	expect(await selected()).toBe('E');
	await select(['A']);
	await drag([180, 150], [180, 150]);
	expect(await selected()).toBe('D');
	expect(await h.get_alert_errors(page)).toEqual([]);

	//empty place: far from selected layer is box, inside of box of selected layers moves them
	await page.evaluate(() => { window.__layer('D').visible = false; window.Layers.render(); });
	await select(['A']);
	await drag([170, 150], [90, 50]);
	expect(await selected()).toBe('B');
	await select(['A', 'B']);
	const move_before = await h.wait_idle(page);
	const moved = await drag([75, 30], [85, 50]);
	expect(await selected()).toBe('AB');
	expect(await page.evaluate(() => ['A', 'B'].map((name) => [window.__layer(name).x, window.__layer(name).y])))
		.toEqual([[20, 30], [110, 80]]);
	expect(moved.history).toBe(move_before.history + 1);
	await h.check_undo_redo(page, move_before, moved);

	//unlocked layer is moved, not selected with box
	await select(['A']);
	await drag([120, 90], [140, 90]);
	expect(await selected()).toBe('B');
	expect(await page.evaluate(() => window.__layer('B').x)).toBe(130);

	//without auto select active layer is moved from any place
	await page.evaluate(() => window.AppConfig.TOOL.attributes.auto_select = false);
	await drag([200, 200], [210, 200]);
	expect(await page.evaluate(() => window.__layer('B').x)).toBe(140);

	//brush strokes have no size: their pixels are used
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	await drag([60, 200], [100, 220]);
	await page.evaluate(async () => {
		window.AppConfig.layer.name = 'F';
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
		await window.__select(['A']);
	});
	await drag([80, 180], [200, 280], 'Control');
	expect(await selected()).toBe('F');

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('move tool: Escape, click on empty place or on selected layer keep one layer selected', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 300;
		window.Layers.Base_gui.prepare_canvas();
		var positions = { A: [10, 10], B: [100, 60], C: [250, 30], D: [300, 200] };
		for (var layer of window.AppConfig.layers) {
			if (positions[layer.name]) {
				[layer.x, layer.y] = positions[layer.name];
			}
		}
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
	});
	await h.wait_idle(page);
	const canvas = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const click = async (x, y, modifier) => {
		if (modifier) await page.keyboard.down(modifier);
		await page.mouse.click(canvas.x + x * zoom, canvas.y + y * zoom);
		if (modifier) await page.keyboard.up(modifier);
		await h.wait_idle(page);
	};
	const select = async (names) => {
		await page.evaluate((names) => window.__select(names), names);
		return h.wait_idle(page);
	};
	const selected = () => page.evaluate(() => window.Layers.get_selected_layers().map((layer) => layer.name).join(''));

	//Escape: active layer stays, not in history
	const before = await select(['A', 'B']);
	await page.keyboard.press('Escape');
	expect(await selected()).toBe('A');
	await page.keyboard.press('Escape');
	expect(await selected()).toBe('A');
	expect((await h.wait_idle(page)).history).toBe(before.history);
	await expect(page.locator('#layers .item.active')).toHaveCount(1);

	//Escape that closes dialog or menu does not change selection
	await select(['A', 'B']);
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'layer/composition.composition',
		{ target: 'layer/composition.composition', parameter: null }));
	await expect(page.locator('#popups .popup')).toHaveCount(1);
	await page.locator('#popups .popup h2').first().click();
	await page.evaluate(() => document.activeElement.blur());
	await page.keyboard.press('Escape');
	await expect(page.locator('#popups .popup')).toHaveCount(0);
	expect(await selected()).toBe('AB');
	//focus on menu bar, then inside of dropdown
	for (const focus of ['[role="menubar"] a', '.menu_dropdown a']) {
		await page.locator('#main_menu [role="menubar"] a').first().click();
		await expect(page.locator('#main_menu .menu_dropdown')).toHaveCount(1);
		await page.locator('#main_menu ' + focus).first().focus();
		await page.keyboard.press('Escape');
		await expect(page.locator('#main_menu .menu_dropdown')).toHaveCount(0);
		expect(await selected()).toBe('AB');
	}
	await page.evaluate(() => document.activeElement.blur());

	//empty place: far from layers, between selected layers; Shift and Ctrl keep selection
	await click(200, 250, 'Shift');
	expect(await selected()).toBe('AB');
	await click(200, 250, 'Control');
	expect(await selected()).toBe('AB');
	await click(75, 30, 'Shift');
	expect(await selected()).toBe('AB');
	await click(200, 250);
	expect(await selected()).toBe('A');
	await select(['A', 'B']);
	await click(75, 30);
	expect(await selected()).toBe('A');

	//selected layer
	await select(['A', 'B', 'C']);
	await click(110, 70);
	expect(await selected()).toBe('B');
	await select(['A', 'B', 'C']);
	await click(20, 20);
	expect(await selected()).toBe('A');
	//drag moves all, also when it ends at start position
	await select(['A', 'B']);
	await page.mouse.move(canvas.x + 110 * zoom, canvas.y + 70 * zoom);
	await page.mouse.down();
	await page.mouse.move(canvas.x + 150 * zoom, canvas.y + 90 * zoom, { steps: 3 });
	await page.mouse.move(canvas.x + 110 * zoom, canvas.y + 70 * zoom, { steps: 3 });
	await page.mouse.up();
	await h.wait_idle(page);
	expect((await selected()).split('').sort().join('')).toBe('AB');
	//locked layer together with others
	await page.evaluate(() => { window.AppConfig.layers.find((layer) => layer.name == 'B').locked = true; });
	await select(['A', 'B']);
	await click(20, 20);
	expect(await selected()).toBe('A');
	await select(['A', 'B']);
	await click(110, 70);
	expect(await selected()).toBe('B');

	//without auto select only Escape
	await page.evaluate(() => window.AppConfig.TOOL.attributes.auto_select = false);
	await select(['A', 'C']);
	await click(200, 250);
	expect(await selected()).toBe('AC');
	await page.keyboard.press('Escape');
	expect(await selected()).toBe('A');

	//layers were not moved
	const layers = (state) => state.document.layers.map(({ name, x, y }) => ({ name, x, y }));
	expect(layers(await h.wait_idle(page))).toEqual(layers(before));
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('move tool: Delete key deletes all selected layers', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	const names = () => page.evaluate(() => window.__order());

	//one history step
	const before = await h.wait_idle(page);
	await page.keyboard.press('Delete');
	const after = await h.wait_idle(page);
	expect(await names()).toBe('C');
	expect(after.history).toBe(before.history + 1);
	await h.check_undo_redo(page, before, after);

	//one layer
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	await page.evaluate(() => window.__select(['B']));
	await page.keyboard.press('Delete');
	await h.wait_idle(page);
	expect(await names()).toBe('ACD');

	//locked layer: nothing is deleted
	await page.evaluate(() => { window.AppConfig.layers.find((layer) => layer.name == 'D').locked = true; });
	await page.evaluate(() => window.__select(['A', 'D']));
	await page.keyboard.press('Delete');
	await h.wait_idle(page);
	expect(await names()).toBe('ACD');
	expect(await h.get_alert_errors(page)).toEqual(['Layer is locked.']);
	expect(report.errors).toEqual([]);
});
