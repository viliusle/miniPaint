/*
 * Keyboard shortcuts (core/base-shortcuts.js, Help > Keyboard Shortcuts), History panel, layout of panels
 * (core/gui/gui-panels.js) and themes.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const get_tool = (page) => page.evaluate(() => window.AppConfig.TOOL.name);
const get_history = (page) => page.evaluate(() => window.State.action_history_index);
const menu = (page, target, parameter = null) => page.evaluate(({ target, parameter }) => {
	window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target, parameter });
}, { target, parameter });
const panel = (page, name) => page.locator('[data-panel="' + name + '"]');
const get_docked = (page) => page.locator('.sidebar_right > [data-panel]').evaluateAll((items) => items.map((item) => item.dataset.panel));

async function drag(page, locator, x, y) {
	const box = await locator.boundingBox();
	await page.mouse.move(box.x + 40, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + 60, box.y + box.height / 2 + 10);
	await page.mouse.move(x, y, { steps: 4 });
	await page.mouse.up();
}

async function open_shortcuts(page) {
	await page.keyboard.press('Control+Alt+Shift+K');
	await expect(page.locator('#shortcuts_list')).toBeVisible();
}

function get_keys(page, command) {
	return page.locator('#shortcuts_list tr[data-command="' + command + '"] .key:not(.add)');
}

//shortcuts

test('default shortcuts are valid', async ({ page }) => {
	const report = await h.open_app(page);
	const { unknown, total, duplicates } = await page.evaluate(() => {
		var defaults = window.Shortcuts.get_default_keys();
		var keys = Object.values(defaults).flat();
		var modules = window.Layers.Base_gui.modules;
		//every menu command must have module and method
		var unknown = [...window.Shortcuts.commands.values()].filter((command) => {
			if (command.target == undefined) return false;
			var [module, method] = command.target.split('.');
			return modules[module] == undefined || modules[module][method] == undefined;
		}).map((command) => command.id);
		return { unknown, total: keys.length, duplicates: keys.filter((key, index) => keys.indexOf(key) != index) };
	});
	expect(unknown).toEqual([]);
	expect(duplicates).toEqual([]);

	//all commands from config exist
	const fs = require('fs');
	const path = require('path');
	const code = fs.readFileSync(path.join(__dirname, '../../src/js/config-shortcuts.js'), 'utf8').replace(/\r/g, '');
	const defined = new Function(code.substring(code.indexOf('const shortcutsDefinition'), code.indexOf('/**\n * Keys that can not'))
		+ 'return shortcutsDefinition;')();
	expect(total).toBe(Object.values(defined).flat().length);
	expect(report.errors).toEqual([]);
});

test('tools are selected with Photoshop keys', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const keys = { v: 'select', m: 'selection', l: 'lasso', w: 'magic_wand', 'Shift+W': 'object_select', b: 'brush', 'Shift+B': 'pencil', i: 'pick_color', e: 'erase',
		'Shift+E': 'magic_erase', g: 'gradient', 'Shift+G': 'fill', t: 'text', s: 'clone', j: 'heal', 'Shift+J': 'remove', c: 'crop',
		o: 'dodge_burn', 'Control+t': 'transform', 'Alt+t': 'transform' };
	for (const key in keys) {
		await page.keyboard.press(key);
		await expect.poll(() => get_tool(page), key).toBe(keys[key]);
	}
	const steps = await get_history(page);
	await page.keyboard.press('b');
	await page.keyboard.press('b');
	await expect.poll(() => get_tool(page)).toBe('brush');
	expect(await get_history(page), 'same tool is not selected again').toBe(steps + 1);
	await expect(page.locator('#tools_container #brush')).toHaveAttribute('title', 'Brush (B)');

	await page.keyboard.press('u');
	await expect.poll(() => get_tool(page)).toBe('rectangle');
	expect(report.errors).toEqual([]);
});

test('shortcuts of commands', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const before = await h.wait_idle(page);

	//Ctrl+J: whole layer in same place, or selected pixels
	await page.keyboard.press('Control+j');
	let state = await h.wait_idle(page);
	expect(state.document.layers.length).toBe(before.document.layers.length + 1);
	expect(state.document.layers.at(-1)).toMatchObject({ x: 60, y: 50, width: 160, height: 120 });
	await page.keyboard.press('Control+z');
	expect((await h.wait_idle(page)).document).toEqual(before.document);

	await page.keyboard.press('Control+a');
	await page.keyboard.press('Control+j');
	state = await h.wait_idle(page);
	expect(state.document.selection).toBe(null);
	expect(state.document.layers.length).toBe(before.document.layers.length + 1);

	//redo with both keys
	await page.keyboard.press('Control+z');
	await h.wait_idle(page);
	await page.keyboard.press('Control+Shift+z');
	expect((await h.wait_idle(page)).document).toEqual(state.document);

	//brush size and hardness
	await page.keyboard.press('e');
	await expect.poll(() => get_tool(page)).toBe('erase');
	const get_attributes = () => page.evaluate(() => {
		var { size, hardness } = window.AppConfig.TOOL.attributes;
		return [size, hardness.value];
	});
	expect(await get_attributes()).toEqual([30, 100]);
	await page.keyboard.press(']');
	await page.keyboard.press('Shift+[');
	expect(await get_attributes()).toEqual([35, 75]);
	for (let i = 0; i < 6; i++) await page.keyboard.press('[');
	expect(await get_attributes()).toEqual([9, 75]);
	await expect(page.locator('#action_attributes #size input')).toHaveValue('9');

	//zoom
	await page.keyboard.press('Control+1');
	await expect.poll(() => page.evaluate(() => window.AppConfig.ZOOM)).toBe(1);
	await page.keyboard.press('Control+-');
	await expect.poll(() => page.evaluate(() => window.AppConfig.ZOOM)).toBe(0.9);
	expect(report.errors).toEqual([]);
});

test('shortcuts are ignored in inputs, dialogs and while painting', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.keyboard.press('b');
	await expect.poll(() => get_tool(page)).toBe('brush');

	await page.locator('#action_attributes #size input').focus();
	await page.keyboard.press('v');
	await page.locator('#canvas_minipaint').hover();
	await page.mouse.down();
	await page.mouse.move(500, 400);
	await page.keyboard.press('v');
	await page.keyboard.press('Control+z');
	await page.mouse.up();
	await h.wait_idle(page);
	expect(await get_tool(page)).toBe('brush');

	await page.keyboard.press('Control+Alt+i');
	await expect(page.locator('#popups .popup h2')).toHaveText('Resize');
	const steps = await get_history(page);
	await page.evaluate(() => document.activeElement.blur());
	await page.keyboard.press('v');
	await page.keyboard.press('n');
	await page.keyboard.press('Control+Alt+c');
	await expect(page.locator('#popups .popup')).toHaveCount(1);
	expect(await get_tool(page)).toBe('brush');
	expect(await get_history(page)).toBe(steps);

	await page.keyboard.press('Escape');
	await page.keyboard.press('v');
	await expect.poll(() => get_tool(page)).toBe('select');
	expect(report.errors).toEqual([]);
});

test('keys of other keyboard layouts', async ({ page }) => {
	await h.open_app(page);
	const keys = await page.evaluate(() => [
		{ key: 'и', code: 'KeyB' }, //Russian
		{ key: 'a', code: 'KeyQ' }, //French
		{ key: '∆', code: 'KeyJ', altKey: true, metaKey: true }, //Alt on Mac
		{ key: '&', code: 'Digit1', ctrlKey: true },
		{ key: 'End', code: 'Numpad1' },
		{ key: 'ü', code: 'BracketLeft' }, //German
		{ key: '+', code: 'NumpadAdd', ctrlKey: true },
		{ key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true, altKey: true },
		{ key: 'Shift', code: 'ShiftLeft', shiftKey: true },
	].map((init) => window.Shortcuts.get_event_key(new KeyboardEvent('keydown', init))));
	expect(keys).toEqual(['B', 'A', 'Ctrl+Alt+J', 'Ctrl+1', 'End', '[', 'Ctrl+=', 'Ctrl+Alt+Shift+S', null]);
});

test('shortcuts can be changed', async ({ page }) => {
	const report = await h.open_app(page);
	await open_shortcuts(page);

	//filter
	await page.locator('#shortcuts_filter').fill('lasso');
	await expect(page.locator('#shortcuts_list tr:visible')).toHaveCount(1);
	await page.locator('#shortcuts_filter').fill('');

	//key of other command
	await get_keys(page, 'tool/lasso').click();
	await page.keyboard.press('b');
	await expect(get_keys(page, 'tool/lasso')).toHaveText(['B']);
	await expect(get_keys(page, 'tool/brush')).toHaveCount(0);
	//second key
	await page.locator('tr[data-command="image/palette.palette"] .key.add').click();
	await page.keyboard.press('Control+Alt+x');
	await expect(get_keys(page, 'image/palette.palette')).toHaveText(['Ctrl+Alt+X']);
	//removed, canceled and not allowed keys
	await get_keys(page, 'tool/crop').click();
	await page.keyboard.press('Backspace');
	await expect(get_keys(page, 'tool/crop')).toHaveCount(0);
	await get_keys(page, 'tool/text').click();
	await page.keyboard.press('Enter');
	await page.keyboard.press('Escape');
	await expect(get_keys(page, 'tool/text')).toHaveText(['T']);
	await expect(page.locator('#popups .popup')).toHaveCount(1);
	await page.locator('#popups [data-id="popup_ok"]').click();

	const check = async () => {
		await page.keyboard.press('b');
		await expect.poll(() => get_tool(page)).toBe('lasso');
		await page.keyboard.press('v');
		await expect.poll(() => get_tool(page)).toBe('select');
		await page.keyboard.press('l');
		await page.keyboard.press('c');
		await page.waitForTimeout(200);
		expect(await get_tool(page)).toBe('select');
		await expect(page.locator('#tools_container #lasso')).toHaveAttribute('title', 'Lasso Selection (B)');
		await page.locator('#main_menu .menu_bar a', { hasText: 'Image' }).click();
		await expect(page.locator('#main_menu .menu_dropdown a', { hasText: 'Color Palette' })).toContainText('Ctrl+Alt+X');
		await page.keyboard.press('Escape');
	};
	await check();
	await page.reload();
	await page.waitForFunction(() => window.Shortcuts && document.body.classList.contains('loaded'));
	await check();

	//cancel does not change anything, reset does
	for (const button of ['popup_cancel', 'popup_ok']) {
		await open_shortcuts(page);
		await page.locator('#shortcuts_reset').click();
		await page.locator('#popups [data-id="' + button + '"]').click();
		expect(await page.evaluate(() => window.Shortcuts.get_label('tool/lasso'))).toBe(button == 'popup_ok' ? 'L' : 'B');
	}
	expect(await page.evaluate(() => localStorage.getItem('shortcuts'))).toBe(null);
	expect(report.errors).toEqual([]);
});

//history panel

test('history panel shows steps and returns to them', async ({ page }) => {
	const report = await h.open_app(page);
	const list = page.locator('#history_list .item');
	await expect(list).toHaveText(['Initial State']);

	await h.add_test_layers(page);
	const states = [await h.wait_idle(page)];
	await menu(page, 'effects/sharpen.sharpen');
	await h.confirm_popups(page);
	states.push(await h.wait_idle(page));
	await menu(page, 'effects/common/sepia.sepia');
	await h.confirm_popups(page);
	states.push(await h.wait_idle(page));
	await menu(page, 'image/flip.horizontal');
	states.push(await h.wait_idle(page));
	await page.keyboard.press('v');
	await expect(list.last()).toHaveText('Tool: Select object tool');
	const start = states[0].history;
	const texts = (await list.allInnerTexts()).slice(start + 1);
	expect(texts).toEqual(['Sharpen', 'Sepia', 'Flip Layer', 'Tool: Select object tool']);

	for (const index of [0, 3, 1, 2]) {
		await list.nth(start + index).click();
		const state = await h.wait_idle(page);
		expect(state.document).toEqual(states[index].document);
		expect(state.history).toBe(start + index);
		await expect(page.locator('#history_list .item.active')).toHaveCount(1);
		await expect(list.nth(start + index)).toHaveClass(/active/);
		await expect(page.locator('#history_list .item.undone')).toHaveCount(4 - index);
	}

	//fast undo and redo are not mixed
	await page.evaluate(() => Promise.all([window.State.undo_action(), window.State.undo_action(), window.State.redo_action(),
		window.State.redo_action()]));
	const state = await h.wait_idle(page);
	expect(state.document).toEqual(states[2].document);
	expect(state.history).toBe(start + 2);

	//new step removes undone ones
	await page.keyboard.press('n');
	await expect(list).toHaveCount(start + 4);

	//everything is undone
	await list.first().click();
	await h.wait_idle(page);
	expect(await get_history(page)).toBe(0);
	expect(report.errors).toEqual([]);
});

test('freed steps are removed from history', async ({ page }) => {
	await h.open_app(page);
	await h.add_test_layers(page);
	for (let i = 0; i < 3; i++) await page.keyboard.press('n');
	await h.wait_idle(page);
	const result = await page.evaluate(async () => {
		var before = window.State.action_history.length;
		await window.State.undo_action();
		window.State.action_history.forEach((action) => { action.database_estimate = 0; action.memory_estimate = 10; });
		await window.State.free(15, 0);
		var first = [before - window.State.action_history.length, before - window.State.action_history_index];
		await window.State.free(1000000, 0);
		return { first, left: [window.State.action_history.length, window.State.action_history_index] };
	});
	expect(result).toEqual({ first: [2, 3], left: [0, 0] });
});

//panels

test('panels: collapse, order, float, hide, remembered layout', async ({ page }) => {
	const report = await h.open_app(page);
	const reload = async () => {
		await page.reload();
		await page.waitForFunction(() => window.Shortcuts && document.body.classList.contains('loaded'));
	};
	const default_order = ['preview', 'colors', 'layers', 'history', 'actions']; //actions are hidden
	expect(await get_docked(page)).toEqual(default_order);

	//collapse
	await panel(page, 'layers').locator('h2').click();
	await expect(page.locator('#layers_base')).toBeHidden();

	//other place in sidebar
	await panel(page, 'history').locator('h2').scrollIntoViewIfNeeded();
	const layers = await panel(page, 'layers').boundingBox();
	await drag(page, panel(page, 'history').locator('h2'), layers.x + 50, layers.y + 3);
	const order = ['preview', 'colors', 'history', 'layers', 'actions'];
	expect(await get_docked(page)).toEqual(order);
	await expect(page.locator('#history_list')).toBeVisible();

	//over canvas
	await drag(page, panel(page, 'layers').locator('h2'), 500, 300);
	await expect(page.locator('#floating_panels > [data-panel="layers"]')).toBeVisible();
	const position = await panel(page, 'layers').boundingBox();
	expect(Math.abs(position.x - 460)).toBeLessThan(5);
	await expect(page.locator('#layers_base')).toBeHidden();
	await panel(page, 'layers').locator('h2').click();
	await expect(page.locator('#layers_base')).toBeVisible();

	//tools ignore floating panel
	const before = await get_history(page);
	await page.locator('#insert_layer').click();
	await expect.poll(() => get_history(page)).toBe(before + 1);
	await page.evaluate(() => window.State.undo_action()); //no question on exit

	await reload();
	expect(await get_docked(page)).toEqual(order.filter((name) => name != 'layers'));
	expect(await panel(page, 'layers').boundingBox()).toMatchObject({ x: position.x, y: position.y });

	//back to sidebar, last place
	const last = await panel(page, 'history').boundingBox();
	await drag(page, panel(page, 'layers').locator('h2'), last.x + 60, last.y + 300);
	expect(await get_docked(page)).toEqual(['preview', 'colors', 'history', 'actions', 'layers']);

	//menu
	await page.locator('#main_menu .menu_bar a', { hasText: 'View' }).click();
	await page.locator('#main_menu .menu_dropdown a', { hasText: 'Panels' }).click();
	await expect(page.locator('#main_menu a[aria-checked="true"]')).toHaveCount(5); //4 panels and status bar
	await page.locator('#main_menu .menu_dropdown a[aria-checked]', { hasText: 'Preview' }).click();
	await expect(panel(page, 'preview')).toBeHidden();
	await page.keyboard.press('F7');
	await expect(panel(page, 'layers')).toBeHidden();
	await reload();
	await expect(panel(page, 'preview')).toBeHidden();
	await menu(page, 'view/panels.reset');
	expect(await get_docked(page)).toEqual(default_order);
	await expect(page.locator('#canvas_preview')).toBeVisible();
	await expect(page.locator('#layers_base')).toBeVisible();
	expect(report.errors).toEqual([]);
});

test('panels: width, hide all, canvas uses free space', async ({ page }) => {
	const report = await h.open_app(page);
	const get_width = () => page.evaluate(() => document.getElementById('main_wrapper').clientWidth);
	const width = await get_width();

	const resizer = await page.locator('#sidebar_resizer').boundingBox();
	await page.mouse.move(resizer.x + 2, 300);
	await page.mouse.down();
	await page.mouse.move(resizer.x - 98, 300, { steps: 3 });
	await page.mouse.up();
	expect(await get_width()).toBe(width - 100);
	expect(await page.evaluate(() => document.getElementById('canvas_minipaint_overlay').width)).toBe(width - 100);
	await page.locator('#sidebar_resizer').dblclick();
	expect(await get_width()).toBe(width);

	//Tab is for keyboard navigation until canvas is clicked
	await page.keyboard.press('Tab');
	await expect(page.locator('.sidebar_right')).toBeVisible();
	await page.evaluate(() => document.activeElement.blur());
	await page.keyboard.press('v');
	await page.mouse.click(600, 400);
	await page.keyboard.press('Tab');
	await expect(page.locator('.sidebar_right')).toBeHidden();
	await expect(page.locator('#tools_container')).toBeHidden();
	expect(await get_width()).toBe(1400);
	await page.keyboard.press('Tab');
	await expect(page.locator('.sidebar_right')).toBeVisible();
	expect(await get_width()).toBe(width);

	//small screen has no floating panels
	await drag(page, panel(page, 'colors').locator('h2'), 500, 300);
	await expect(page.locator('#floating_panels > [data-panel="colors"]')).toBeVisible();
	await page.setViewportSize({ width: 600, height: 800 });
	await expect.poll(async () => (await get_docked(page)).length).toBe(5);
	await page.setViewportSize({ width: 1400, height: 900 });
	await expect(page.locator('#floating_panels > [data-panel="colors"]')).toBeVisible();
	expect(report.errors).toEqual([]);
});

test('panels: long layers list scrolls inside of its panel', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		for (var i = 0; i < 40; i++) {
			await window.Layers.insert({ name: 'Layer ' + i }, false);
		}
	});
	const sizes = () => page.evaluate(() => {
		var sidebar = document.querySelector('.sidebar_right');
		var list = document.getElementById('layers_base');
		return { sidebar: sidebar.scrollHeight - sidebar.clientHeight, list: list.scrollHeight - list.clientHeight };
	});
	//sidebar does not scroll, so preview and history stay visible
	await expect(page.locator('#layers .item')).toHaveCount(41);
	const size = await sizes();
	expect(size.sidebar).toBe(0);
	expect(size.list).toBeGreaterThan(0);
	await page.locator('#layers_base').hover();
	await page.mouse.wheel(0, 2000);
	await expect.poll(() => page.evaluate(() => document.getElementById('layers_base').scrollTop)).toBeGreaterThan(0);
	await expect(page.locator('#canvas_preview')).toBeInViewport();
	await expect(page.locator('#insert_layer')).toBeInViewport();
	await expect(panel(page, 'history').locator('h2')).toBeInViewport();

	//collapsed layers panel is small
	await panel(page, 'layers').locator('h2').click();
	expect((await panel(page, 'layers').boundingBox()).height).toBeLessThan(40);
	expect(report.errors).toEqual([]);
});

//status bar

test('preview: proportions, moving visible area, zoom', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const preview = page.locator('#canvas_preview');
	const view = page.locator('#canvas_preview_view');
	const get_ratio = async () => {
		const box = await preview.boundingBox();
		return box.width / box.height;
	};
	const set_size = (width, height) => page.evaluate(({ width, height }) => {
		window.Layers.Base_gui.set_size(width, height);
		window.Layers.render();
	}, { width, height });
	const get_start = () => page.evaluate(() => window.Layers.get_world_coords(0, 0));
	const get_zoom = () => page.evaluate(() => window.AppConfig.ZOOM);

	//same proportions as document
	await set_size(400, 800);
	await expect.poll(get_ratio).toBeCloseTo(0.5, 1);
	await set_size(1000, 800);
	await expect.poll(get_ratio).toBeCloseTo(1.25, 1);

	//uses width of panel
	const small = (await preview.boundingBox()).width;
	const set_width = (width) => page.evaluate((width) => {
		var panels = window.Layers.Base_gui.GUI_panels;
		panels.layout.width = width;
		panels.update();
	}, width);
	await set_width(400);
	await expect.poll(async () => (await preview.boundingBox()).width).toBeGreaterThan(small);
	await set_width(200);
	await expect.poll(async () => (await preview.boundingBox()).width).toBe(small);

	//visible area is shown only when there is something to move
	await page.locator('#zoom_fit').click();
	await expect(view).toBeHidden();
	await page.evaluate(() => window.Layers.Base_gui.GUI_preview.zoom(400));
	await expect(view).toBeVisible();

	//click outside of visible area moves its center there
	const box = await preview.boundingBox();
	const x = box.x + box.width / 2;
	const y = box.y + box.height / 2;
	await page.evaluate(() => window.Layers.Base_gui.GUI_preview.zoom_to_position(0, 0));
	await expect.poll(async () => (await get_start()).x).toBeCloseTo(0, 0);
	await page.mouse.move(x, y);
	await page.mouse.down();
	const get_center = async () => {
		const start = await get_start();
		return page.evaluate((start) => start.x + window.AppConfig.visible_width / window.AppConfig.ZOOM / 2, start);
	};
	await expect.poll(async () => Math.abs(await get_center() - 500)).toBeLessThan(5);
	await page.mouse.up();

	//grabbed area does not jump, and follows pointer also outside of preview
	const start = await get_start();
	await page.mouse.move(x + 5, y + 5);
	await page.mouse.down();
	await page.waitForTimeout(100);
	expect((await get_start()).x).toBeCloseTo(start.x, 0);
	await page.mouse.move(x + 15, y + 5);
	await expect.poll(async () => Math.abs((await get_start()).x - start.x - 10 / box.width * 1000)).toBeLessThan(2);
	await page.mouse.move(x - 400, y + 5);
	await expect.poll(async () => (await get_start()).x).toBeCloseTo(0, 0);
	await page.mouse.up();
	await page.mouse.move(x, y);
	await page.waitForTimeout(100);
	expect((await get_start()).x).toBeCloseTo(0, 0);

	//slider: 100% is in the middle, also zooms out
	const range = page.locator('#zoom_range');
	await range.fill('0');
	expect(await get_zoom()).toBe(1);
	await range.press('ArrowRight');
	expect(await get_zoom()).toBeGreaterThan(1);
	await range.press('ArrowLeft');
	await range.press('ArrowLeft');
	expect(await get_zoom()).toBeLessThan(1);
	await range.fill('-100');
	expect(await get_zoom()).toBe(0.05);
	await page.locator('#zoom_100').click();
	await expect(page.locator('#zoom_100')).toHaveText('100%');
	expect(await range.inputValue()).toBe('0');

	//collapsed panel is not rendered, it is updated when opened
	const title = panel(page, 'preview').locator('h2');
	const get_pixel = () => page.evaluate(() => [...document.getElementById('canvas_preview').getContext('2d').getImageData(3, 3, 1, 1).data]);
	await title.click();
	await expect(preview).toBeHidden();
	const before = await get_pixel();
	expect(before[3]).toBe(255);
	await page.evaluate(() => {
		window.AppConfig.layers.forEach((layer) => layer.visible = false);
		window.Layers.render();
	});
	await page.waitForTimeout(200);
	expect(await get_pixel()).toEqual(before);
	await title.click();
	await expect.poll(async () => (await get_pixel())[3]).toBe(0);
	expect(report.errors).toEqual([]);
});

test('status bar: zoom, size, mouse position, selection', async ({ page }) => {
	const report = await h.open_app(page);
	const zoom = page.locator('#status_zoom');
	const size = page.locator('#status_size');
	const position = page.locator('#status_position');
	const selection = page.locator('#status_selection');
	const { width, height } = await page.evaluate(() => ({ width: window.AppConfig.WIDTH, height: window.AppConfig.HEIGHT }));
	await expect(size).toHaveText(width + ' × ' + height + ' px');
	await expect(selection).toBeHidden();

	//first pixel is 0, 0, same position as tools use
	await menu(page, 'view/zoom.original');
	await expect(zoom).toHaveText('100%');
	const canvas = await h.get_canvas_box(page);
	await page.mouse.move(canvas.x + 1, canvas.y + 1);
	const get_mouse = () => page.evaluate(() => {
		var { x, y } = window.AppConfig.mouse;
		return 'X: ' + Math.floor(x) + '  Y: ' + Math.floor(y);
	});
	expect(await position.textContent()).toBe('X: 1  Y: 1');
	expect(await position.textContent()).toBe(await get_mouse());
	await page.mouse.move(canvas.x + 300, canvas.y + 200);
	expect(await position.textContent()).toBe(await get_mouse());

	//zoom with mouse wheel, mouse does not move
	const before = await position.textContent();
	await page.mouse.move(canvas.x + 10, canvas.y + 10);
	await page.mouse.wheel(0, -100);
	await expect(zoom).toHaveText('150%');
	await expect(position).not.toHaveText(before);
	await page.mouse.move(5, 300);
	await expect(position).toHaveText('');

	//click: 100%, then fit
	await zoom.click();
	await expect(zoom).toHaveText('100%');
	await zoom.click();
	await expect(zoom).not.toHaveText('100%');
	expect(await page.evaluate(() => document.activeElement.id)).not.toBe('status_zoom');

	//selection and size, also with undo and without moving the mouse
	await page.evaluate(() => window.Layers.Selection.select_rect(10, 10, 200, 150));
	await expect(selection).toHaveText(/200 × 150 px/);
	await page.evaluate(() => window.State.undo_action());
	await expect(selection).toBeHidden();
	await size.click();
	await expect(page.locator('#popups')).toContainText('Canvas Size');
	await page.locator('#pop_data_w').fill('500');
	await page.keyboard.press('Enter');
	await expect(size).toHaveText('500 × ' + height + ' px');
	await page.evaluate(() => window.State.undo_action());
	await expect(size).toHaveText(width + ' × ' + height + ' px');
	expect(report.errors).toEqual([]);
});

test('status bar: units, hide, small screen', async ({ page }) => {
	const report = await h.open_app(page);
	const bar = page.locator('#status_bar');
	const get_height = () => page.evaluate(() => document.getElementById('main_wrapper').clientHeight);
	const height = await get_height();

	await page.keyboard.press('F8');
	await expect(bar).toBeHidden();
	expect(await get_height()).toBe(height + 22);
	expect(await page.evaluate(() => document.getElementById('canvas_minipaint_overlay').height)).toBe(height + 22);
	await page.reload();
	await page.waitForFunction(() => window.Shortcuts && document.body.classList.contains('loaded'));
	await expect(bar).toBeHidden();
	await page.keyboard.press('F8');
	await expect(bar).toBeVisible();
	expect(await get_height()).toBe(height);

	await page.evaluate(() => {
		var settings = window.Layers.Base_gui.Tools_settings;
		settings.save_setting('default_units', 'inches');
		settings.save_setting('default_units_short', '"');
		window.Layers.Base_gui.GUI_status_bar.update_units();
		window.Layers.Base_gui.set_size(720, 360);
		window.Layers.render();
	});
	await expect(page.locator('#status_size')).toHaveText('10 × 5 "');

	await page.setViewportSize({ width: 400, height: 700 });
	await expect(page.locator('#status_size')).toBeVisible();
	await expect(page.locator('#status_position')).toBeHidden();
	expect(report.errors).toEqual([]);
});

//themes

test('themes', async ({ page }) => {
	const report = await h.open_app(page);
	await expect(page.locator('body')).toHaveClass(/theme-dark/);
	const themes = await page.evaluate(() => window.AppConfig.themes);
	const colors = new Set();
	for (const theme of themes) {
		await page.evaluate((theme) => window.Layers.Base_gui.change_theme(theme), theme);
		colors.add(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
		await expect(page.locator('body')).toHaveClass(new RegExp('theme-' + theme));
	}
	expect(colors.size).toBe(themes.length);
	expect(report.errors).toEqual([]);
});
