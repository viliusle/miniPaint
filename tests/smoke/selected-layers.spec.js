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
	//details panel can be collapsed: events of field
	await page.evaluate(() => {
		var input = document.getElementById('detail_opacity');
		input.dispatchEvent(new Event('focus'));
		input.value = '40';
		input.dispatchEvent(new Event('change'));
	});
	//preview
	expect(await get(page, 'opacity')).toEqual({ A: 40, B: 40, C: 100, D: 40 });
	await page.evaluate(() => document.getElementById('detail_opacity').dispatchEvent(new Event('blur')));
	var after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await get(page, 'opacity')).toEqual({ A: 40, B: 40, C: 100, D: 40 });
	await h.check_undo_redo(page, before, after);

	//reset
	await page.evaluate(() => document.getElementById('reset_opacity').click());
	await h.wait_idle(page);
	expect(await get(page, 'opacity')).toEqual({ A: 100, B: 100, C: 100, D: 100 });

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
	const canvas = await page.locator('#canvas_minipaint').boundingBox();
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

test('layer details: box of selected layers, only basic fields, units', async ({ page }) => {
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
		await window.__select(['A', 'B']);
		window.Layers.render();
	});
	await h.wait_idle(page);
	//details panel can be collapsed: events of field
	const field = (key) => page.evaluate((key) => {
		var input = document.getElementById('detail_' + key);
		return { value: input.value, placeholder: input.placeholder, disabled: input.disabled };
	}, key);
	const type = async (key, value) => {
		await page.evaluate(([key, value]) => {
			var input = document.getElementById('detail_' + key);
			input.dispatchEvent(new Event('focus'));
			input.value = value;
			input.dispatchEvent(new Event('change'));
			input.dispatchEvent(new Event('blur'));
		}, [key, value]);
		return h.wait_idle(page);
	};
	const geometry = async () => {
		var x = await get(page, 'x');
		var rotate = await get(page, 'rotate');
		return { A: [x.A, rotate.A], B: [x.B, rotate.B] };
	};

	//X: box around both layers, B is rotated
	const box = await page.evaluate(() => window.Layers.Base_gui.GUI_tools.tools_modules.transform.object.get_layers_box());
	expect((await field('x')).value).toBe(String(Math.round(box.x)));
	var before = await h.wait_idle(page);
	var after = await type('x', String(Math.round(box.x) + 40));
	expect(after.history).toBe(before.history + 1);
	expect(await geometry()).toEqual({ A: [50, 0], B: [140, 30] });
	await h.check_undo_redo(page, before, after);

	//only basic fields: no rotation, color, text and parameters of layer kind
	const visible = () => page.evaluate(() => ({
		rotate: document.getElementById('detail_rotate').closest('.row').style.display != 'none',
		color: document.getElementById('detail_color').closest('.row').style.display != 'none',
		text: document.getElementById('text_detail_params').style.display != 'none',
		params: document.getElementById('parameters_container').children.length > 0,
	}));
	await page.evaluate(async () => {
		for (var name of ['S1', 'S2']) {
			await window.Layers.insert({ name: name, type: 'rectangle', render_function: ['rectangle', 'render'], x: 200,
				y: 150, width: 50, height: 40, color: '#ff0000', params: { border_size: 4, border: '#000000', fill: '#00ff00' } });
		}
	});
	await h.wait_idle(page);
	expect(await visible()).toEqual({ rotate: true, color: true, text: false, params: true });
	await page.evaluate(() => window.__select(['S2', 'S1']));
	await h.wait_idle(page);
	expect(await visible()).toEqual({ rotate: false, color: false, text: false, params: false });
	await page.evaluate(() => window.__select(['A', 'B']));
	await h.wait_idle(page);

	//not changed text: nothing
	before = await h.wait_idle(page);
	expect((await type('x', (await field('x')).value)).history).toBe(before.history);

	//reset X: box to 0
	await page.evaluate(() => document.getElementById('reset_x').click());
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Layers.Base_gui.GUI_tools.tools_modules.transform.object
		.get_layers_box().x)).toBeCloseTo(0, 0);

	//one layer in centimeters: undo restores value in pixels
	await page.evaluate(async () => {
		window.Layers.Base_gui.GUI_details.Helper.setCookie('default_units', 'centimeters');
		await window.__select(['C']);
	});
	before = await h.wait_idle(page);
	after = await type('x', '1');
	expect((await get(page, 'x')).C).toBe(29);
	await h.check_undo_redo(page, before, after);
	await page.evaluate(() => window.Layers.Base_gui.GUI_details.Helper.setCookie('default_units', 'pixels'));

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});
