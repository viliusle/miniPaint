/*
 * Recorded actions (core/base-actions.js, Actions panel): every command is recorded, played on new document and must give
 * the same document. Undo while recording, canceled dialogs, units, failed steps, files with wrong data.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const menu = (page, target, parameter = null) => page.evaluate(({ target, parameter }) => {
	window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target, parameter });
}, { target, parameter });
const popup = (page) => page.locator('#popups .popup');
const ok = (page) => popup(page).locator('[data-id="popup_ok"]').click();
const steps = (page) => page.locator('#actions_list li .step_name');
const get_actions = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('actions')) || []);
const messages = (page) => page.locator('.ajs-message').allInnerTexts();

async function record(page) {
	await menu(page, 'tools/record_action.record_action');
	await expect(page.locator('#action_record')).toHaveAttribute('aria-pressed', 'true');
}

async function stop(page) {
	await page.locator('#action_record').click();
	await expect(page.locator('#action_record')).toHaveAttribute('aria-pressed', 'false');
}

async function play(page) {
	await page.locator('#action_play').click();
	await page.waitForFunction(() => !window.Recorder.is_playing());
	return h.wait_idle(page);
}

/** new document, random effects are always the same. Pages of one test share actions and layout of panels. */
async function open_document(page) {
	await page.addInitScript(() => {
		Math.random = () => 0.3;
	});
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	return report;
}

//what must be done before command can change something
const select_part = () => window.Selection.select_rect(70, 60, 60, 50);
const add_mask = () => window.Layers.Base_gui.modules['layer/mask'].add();
const PREPARE = {
	'edit/selection.delete': select_part,
	'edit/selection.deselect': select_part,
	'edit/selection.reselect': async () => {
		await window.Selection.select_rect(70, 60, 60, 50);
		await window.Selection.deselect();
	},
	'edit/selection.border': select_part,
	'edit/selection.smooth': select_part,
	'edit/selection.feather': select_part,
	'edit/selection.expand': select_part,
	'edit/selection.contract': select_part,
	'edit/selection.path_to_selection': () => window.Layers.insert({
		type: 'pen', render_function: ['pen', 'render'], params: {}, name: 'Path', x: 50, y: 50, width: 100, height: 100, color: '#000000',
		data: { closed: true, points: [[0, 0], [100, 0], [100, 100]].map(([x, y]) => ({ x, y, cp1: null, cp2: null, smooth: false })) },
	}),
	'layer/new.new_selection': select_part,
	'layer/duplicate.via_cut': select_part,
	'layer/mask.edit': add_mask,
	'layer/mask.toggle_enabled': add_mask,
	'layer/mask.invert': add_mask,
	'layer/mask.apply': add_mask,
	'layer/mask.delete': add_mask,
	'layer/group.ungroup': () => window.Layers.Base_gui.modules['layer/group'].group(),
	'layer/adjustment.edit': () => window.Layers.insert({ type: 'adjustment', name: 'Exposure', x: null, y: null, width: null,
		height: null, color: null, data: { kind: 'exposure', exposure: 0, offset: 0, gamma: 1 } }),
	'layer/style.clear': () => {
		window.AppConfig.layer.styles = { stroke: { enabled: true, size: 3, color: '#ff0000', opacity: 100, position: 'outside' } };
	},
};
//values that change something
const VALUES = {
	'image/resize.resize': { width: 200 },
	'image/size.size': { w: 300, h: 200 },
	'image/skew.skew': { skew_x: 20 },
	'image/rotate.rotate': { rotate: 30 },
	'layer/composition.composition': { composition: 'multiply' },
	'layer/rename.rename': { name: 'Other name' },
	'edit/selection.color_range': { tolerance: 100 },
	'image/adjust.levels': { gamma: 2, in_white: 200 },
	'layer/adjustment.brightness_contrast': { brightness: 50, legacy: true },
	'layer/adjustment.levels': { gamma: 2, in_white: 200 },
	'layer/adjustment.exposure': { exposure: 1.5 },
	'layer/adjustment.vibrance': { saturation: -60 },
	'layer/adjustment.hue_saturation': { hue: 90 },
	'layer/adjustment.color_balance': { midtones_red: 70, preserve_luminosity: false },
	'layer/adjustment.black_white': { reds: 200, tint: true, tint_color: '#ff0000' },
	'layer/adjustment.channel_mixer': { red: 20, blue: 90 },
	'layer/adjustment.selective_color': { cyan: 80 },
	'layer/adjustment.gradient_map': { stop_color: '#00ff00', reverse: true },
	'layer/adjustment.edit': { exposure: 2 },
	'layer/style.drop_shadow': { color: '#0000ff', distance: 20 },
	'layer/style.inner_glow': { size: 20, composition: 'multiply' },
	'layer/style.bevel': { style: 'Pillow Emboss', size: 9 },
	'layer/style.stroke': { size: 8, color: '#00ff00' },
};
//point is added by click
const CURVES = /\.curves$/;
//layers that are selected or active before command
const DISTRIBUTE = /^layer\/align\.distribute_/;

async function prepare(page, target) {
	if (target == 'layer/move.up' || target == 'layer/move.top') {
		await page.evaluate(() => window.Layers.select(window.AppConfig.layers[0].id));
	}
	else if (DISTRIBUTE.test(target)) {
		await page.evaluate(async () => {
			for (var [x, y] of [[5, 7], [150, 33], [290, 180]]) {
				var canvas = document.createElement('canvas');
				canvas.width = 20 + x / 10;
				canvas.height = 30 + y / 10;
				canvas.getContext('2d').fillRect(0, 0, 100, 100);
				await window.Layers.insert({ type: 'image', name: 'Box', data: canvas, x, y });
			}
			window.Layers.set_extra_selection(window.AppConfig.layers.filter((layer) => layer.name == 'Box').map((layer) => layer.id));
		});
	}
	else if (PREPARE[target]) {
		await page.evaluate(PREPARE[target]);
	}
	//name of new layer has name of tool, and tool is remembered in browser
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	await h.wait_idle(page);
}

async function set_values(page, values) {
	for (const name in values) {
		const field = popup(page).locator('#pop_data_' + name);
		const type = await field.evaluate((el) => el.tagName == 'SELECT' ? 'select' : el.type);
		if (type == 'select') {
			await field.selectOption(values[name]);
		}
		else if (type == 'range') {
			await field.evaluate((el, value) => {
				el.value = value;
				el.dispatchEvent(new Event('change'));
			}, values[name]);
		}
		else if (type == 'checkbox') {
			await field.setChecked(values[name]);
		}
		else {
			await field.fill(String(values[name]));
			await field.dispatchEvent('change');
		}
	}
}

//every command

const commands = (() => {
	const fs = require('fs');
	const path = require('path');
	const code = fs.readFileSync(path.join(__dirname, '../../src/js/core/base-actions.js'), 'utf8');
	const list = new Function('return ' + code.match(/const COMMANDS = (\{[\s\S]*?\n\});/)[1])();
	return Object.keys(list).flatMap((module) => list[module].map((method) => module + '.' + method));
})();
const PARAMETERS = { 'edit/selection.path_to_selection': 'replace' };

test('commands are in menu or have shortcut', async ({ page }) => {
	await h.open_app(page);
	const unknown = await page.evaluate((parameters) => window.Recorder.get_commands().filter((target) =>
		window.Recorder.check_step({ target, parameter: parameters[target] ?? null }) == null), PARAMETERS);
	expect(unknown).toEqual([]);
	expect(await page.evaluate(() => window.Recorder.get_commands())).toEqual(commands);
});

//they are not run by menu, or need AI model: see tests below and ai.spec.js
const OTHER = ['layer/select.select', 'image/crop.crop', 'image/remove_background.remove_background',
	'image/remove_background.select_subject', 'image/upscale.upscale'];

for (const target of commands.filter((target) => !OTHER.includes(target))) {
	test('record and play [' + target + ']', async ({ page, context }) => {
		const report = await open_document(page);
		await prepare(page, target);
		const before = await h.wait_idle(page);
		await record(page);
		await menu(page, target, PARAMETERS[target]);
		await page.waitForTimeout(100);
		if (await popup(page).count() > 0) {
			await set_values(page, VALUES[target] || {});
			if (CURVES.test(target)) {
				await page.locator('#adjustment_curve').click({ position: { x: 100, y: 60 } });
			}
			await ok(page);
		}
		const recorded = await h.wait_idle(page);
		await stop(page);
		expect(await steps(page).count()).toBe(1);
		if (target != 'layer/mask.edit') {
			expect(recorded.document).not.toEqual(before.document);
		}

		const other = await context.newPage();
		const other_report = await open_document(other);
		await prepare(other, target);
		const start = await h.wait_idle(other);
		const played = await play(other);
		expect(await h.get_alert_errors(other)).toEqual([]);
		expect(played.document).toEqual(recorded.document);
		expect(await other.evaluate(() => window.Layers.is_mask_edit(window.AppConfig.layer)))
			.toBe(await page.evaluate(() => window.Layers.is_mask_edit(window.AppConfig.layer)));
		await h.check_undo_redo(other, start, played);
		expect([...report.errors, ...other_report.errors]).toEqual([]);
	});
}

//recording

test('undone, removed and canceled steps are not in action', async ({ page }) => {
	const report = await open_document(page);
	await record(page);
	await menu(page, 'image/flip.vertical');
	await h.wait_idle(page);
	await menu(page, 'effects/sharpen.sharpen');
	await popup(page).locator('[data-id="popup_cancel"]').click();
	await menu(page, 'effects/common/blur.blur');
	await ok(page);
	await expect(steps(page)).toHaveText(['Flip: Vertical', 'Blur and Sharpen: Gaussian Blur']);
	await page.evaluate(() => window.State.undo_action());
	await expect(steps(page)).toHaveText(['Flip: Vertical']);
	await page.evaluate(() => window.State.redo_action());
	await expect(steps(page)).toHaveCount(2);
	await page.evaluate(() => window.State.undo_action());
	await menu(page, 'effects/heatmap.heatmap');
	await expect(steps(page)).toHaveText(['Flip: Vertical', 'Color: Heatmap']);
	await page.locator('#actions_list .remove_step').first().click();
	await expect(steps(page)).toHaveText(['Color: Heatmap']);
	expect((await messages(page)).join()).not.toContain('not recorded');
	await stop(page);
	expect(await get_actions(page)).toEqual([
		{ name: 'Action 1', steps: [{ target: 'effects/heatmap.heatmap', parameter: null, params: null }] },
	]);

	//nothing recorded: no action
	await record(page);
	await stop(page);
	expect((await get_actions(page)).length).toBe(1);
	expect(report.errors).toEqual([]);
});

test('other changes show a message', async ({ page }) => {
	await open_document(page);
	await page.locator('#insert_layer').click();
	await h.wait_idle(page);
	expect(await messages(page)).toEqual([]);
	await record(page);
	await page.keyboard.press('b');
	await h.wait_idle(page);
	expect(await messages(page)).toEqual([]);
	const box = await h.get_canvas_box(page);
	for (let i = 0; i < 2; i++) {
		await page.mouse.move(box.x + 30, box.y + 30 + i * 20);
		await page.mouse.down();
		await page.mouse.move(box.x + 90, box.y + 40 + i * 20, { steps: 3 });
		await page.mouse.up();
	}
	await expect(page.locator('.ajs-message.ajs-warning', { hasText: 'This change is not recorded.' })).toHaveCount(1);
	await expect(steps(page)).toHaveCount(0);
	await stop(page);
	expect(await get_actions(page)).toEqual([]);
});

test('sizes are saved in pixels, settings do not change', async ({ page }) => {
	await open_document(page);
	const settings = (values) => page.evaluate((values) => {
		var Settings = window.Layers.Base_gui.Tools_settings;
		for (var name in values) Settings.save_setting(name, values[name]);
		return Settings.get_setting('enable_autoresize');
	}, values);
	await settings({ default_units: 'inches', resolution: 100, enable_autoresize: true });
	await record(page);
	await menu(page, 'image/size.size');
	await set_values(page, { w: 5, h: 2 });
	await popup(page).locator('#pop_data_enable_autoresize').uncheck();
	await ok(page);
	await expect(steps(page)).toHaveCount(1);
	await menu(page, 'image/resize.resize');
	await set_values(page, { width: 2.5 });
	await ok(page);
	await expect(steps(page)).toHaveCount(2);
	await stop(page);
	const [action] = await get_actions(page);
	expect(action.steps[0].params).toMatchObject({ w: 500, h: 200, units: 'pixels' });
	expect(action.steps[1].params).toMatchObject({ width: 250, height: null, units: 'pixels' });

	await settings({ default_units: 'centimeters', resolution: 72, enable_autoresize: true });
	await page.evaluate(() => window.State.go_to(2));
	const state = await play(page);
	expect([state.document.width, state.document.height]).toEqual([250, 100]);
	expect(await settings({})).toBe(true);
});

const step = (target, params = null) => ({ target, parameter: null, params });
const import_action = (page, steps, name = 'Test') => page.evaluate((text) => window.Recorder.import_actions(text) != null,
	JSON.stringify({ type: 'miniPaint actions', version: 1, actions: [{ name, steps }] }));
const play_action = (page) => page.evaluate(() => window.Recorder.play(window.Recorder.actions.at(-1)));

test('adjustment layer: all sections of dialog, one step, cancel and undo remove it', async ({ page, context }) => {
	const report = await open_document(page);
	await record(page);
	await menu(page, 'layer/adjustment.levels');
	await expect(steps(page)).toHaveText(['Adjustment Layer: Levels']);
	await popup(page).locator('[data-id="popup_cancel"]').click();
	await expect(steps(page)).toHaveCount(0);

	await menu(page, 'layer/adjustment.levels');
	await set_values(page, { gamma: 2 });
	await popup(page).locator('#pop_data_channel').selectOption('Red');
	await set_values(page, { in_black: 90 });
	await ok(page);
	await h.wait_idle(page);
	await expect(steps(page)).toHaveCount(1);
	await page.evaluate(() => window.State.undo_action());
	await expect(steps(page)).toHaveCount(0);
	await page.evaluate(() => window.State.redo_action());
	await expect(steps(page)).toHaveCount(1);

	//opened from layers panel
	await page.locator('#layers #layer_adjustment').first().click();
	await popup(page).locator('#pop_data_channel').selectOption('Blue');
	await set_values(page, { out_white: 50 });
	await ok(page);
	await expect(steps(page)).toHaveCount(2);
	const recorded = await h.wait_idle(page);
	await stop(page);
	expect((await messages(page)).join()).not.toContain('not recorded');
	const [action] = await get_actions(page);
	expect(action.steps.map((item) => item.target)).toEqual(['layer/adjustment.levels', 'layer/adjustment.edit']);
	expect(action.steps[0].params.data).toMatchObject({ kind: 'levels', rgb: { gamma: 2 }, red: { in_black: 90, gamma: 1 } });

	const other = await context.newPage();
	await open_document(other);
	const played = await play(other);
	//number of layer is different, because of canceled one
	const clean = (state) => ({ ...state.document, layers: state.document.layers.map((layer) => ({ ...layer, id: 0, order: 0, name: '' })) });
	expect(clean(played)).toEqual(clean(recorded));
	expect(report.errors).toEqual([]);
});

test('LUT file is saved in action', async ({ page }) => {
	const report = await open_document(page);
	const lines = ['LUT_3D_SIZE 2'];
	for (let i = 0; i < 8; i++) {
		lines.push([1 - (i & 1), i >> 1 & 1, i >> 2].join(' '));
	}
	await record(page);
	await menu(page, 'layer/adjustment.color_lookup');
	await page.locator('#adjustment_lut_file').setInputFiles({ name: 'Red.cube', mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) });
	await expect(page.locator('#adjustment_lut_name')).toHaveText('Red');
	await ok(page);
	const recorded = await h.wait_idle(page);
	await stop(page);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	expect((await play(page)).document.pixels).toBe(recorded.document.pixels);
	//text of file is the same data
	expect(await page.evaluate(() => {
		var action = window.Recorder.actions[0];
		var [copy] = window.Recorder.import_actions(window.Recorder.export_actions([action]));
		return JSON.stringify(copy) == JSON.stringify(action);
	})).toBe(true);
	expect(report.errors).toEqual([]);
});

test('settings of adjustments and styles from file are checked', async ({ page }) => {
	const report = await open_document(page);
	const add = (kind, data, method = kind) => import_action(page, [step('layer/adjustment.' + method, { data: { kind, ...data } })]);
	for (const [kind, data, method] of [
		['levels', { rgb: { gamma: 'a' } }], ['levels', { rgb: null }], ['levels', {}, 'curves'], ['constructor', {}, 'edit'],
		['curves', { rgb: [[0, 0]] }], ['curves', { rgb: [[0, 0], [255, 999]] }], ['curves', { rgb: 'a' }],
		['gradient_map', { stops: [[0, '<b>'], [255, '#ffffff']] }], ['black_white', { tint_color: 'red' }],
		['exposure', { exposure: null }], ['color_lookup', { size: 2, table: 'AAAA' }], ['color_lookup', { size: 1000 }],
	]) {
		expect(await add(kind, data, method), JSON.stringify([kind, data])).toBe(false);
	}
	expect(await import_action(page, [step('image/flip.vertical', { data: { kind: 'levels' } })])).toBe(false);
	expect(await import_action(page, [step('image/adjust.curves', { data: { kind: 'levels' } })])).toBe(false);

	//unknown values are removed, missing ones are default
	expect(await add('exposure', { exposure: 1, other: '<b>' })).toBe(true);
	expect(await play_action(page)).toBe(true);
	expect(await page.evaluate(() => window.AppConfig.layer.data)).toEqual({ kind: 'exposure', exposure: 1, offset: 0, gamma: 1 });
	//active layer has other kind
	expect(await add('levels', {}, 'edit')).toBe(true);
	expect(await play_action(page)).toBe(false);

	//style of resized document can be bigger than range of dialog
	await page.evaluate(() => window.Layers.select(window.AppConfig.layers[0].id));
	expect(await import_action(page, [step('layer/style.stroke', { size: 300, position: 'Inside', color: '#ff0000', opacity: 100 })])).toBe(true);
	expect(await play_action(page)).toBe(true);
	expect(await page.evaluate(() => window.AppConfig.layer.styles.stroke)).toEqual({ size: 300, position: 'inside', color: '#ff0000', opacity: 100 });
	expect(await import_action(page, [step('layer/style.stroke', { color: 'red' })])).toBe(true);
	expect(await play_action(page)).toBe(false);
	expect(report.errors).toEqual([]);
});

test('selected layers are recorded by their place', async ({ page, context }) => {
	const report = await open_document(page);
	const row = (page, name) => page.locator('#layers .layer_name', { hasText: name });
	await record(page);
	await row(page, 'Smoke background').click();
	await menu(page, 'effects/common/invert.invert');
	await ok(page);
	await h.wait_idle(page);
	await row(page, 'Smoke top').click({ modifiers: ['Control'] });
	await menu(page, 'layer/group.group');
	const recorded = await h.wait_idle(page);
	await stop(page);
	expect((await messages(page)).join()).not.toContain('not recorded');
	await expect(steps(page)).toHaveText(['Select Layer', /Negative/, 'Select Layer', /Group/]);
	const [action] = await get_actions(page);
	expect([action.steps[0].params, action.steps[2].params]).toEqual([{ position: 0, selected: '' }, { position: 0, selected: '1' }]);

	const other = await context.newPage();
	await open_document(other);
	const played = await play(other);
	expect(played.document).toEqual(recorded.document);

	//there is no such layer
	for (const params of [{ position: 9 }, { position: 0, selected: '1,9' }, { position: 'length' }, null]) {
		expect(await import_action(other, [step('layer/select.select', params)])).toBe(true);
		expect(await play_action(other)).toBe(false);
	}
	expect(report.errors).toEqual([]);
});

test('crop keeps its proportions in document of other size', async ({ page, context }) => {
	const report = await open_document(page);
	await record(page);
	await page.keyboard.press('c');
	await h.wait_idle(page);
	const box = await h.get_canvas_box(page);
	const scale = await page.evaluate((width) => width / window.AppConfig.WIDTH, box.width);
	await page.mouse.move(box.x + 40 * scale, box.y + 30 * scale);
	await page.mouse.down();
	await page.mouse.move(box.x + 240 * scale, box.y + 130 * scale, { steps: 3 });
	await page.mouse.up();
	await h.wait_idle(page);
	await expect(steps(page)).toHaveCount(0);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.tools_modules.crop.object.on_params_update());
	const recorded = await h.wait_idle(page);
	await expect(steps(page)).toHaveText(['Crop']);
	await stop(page);
	expect((await messages(page)).join()).not.toContain('not recorded');

	const other = await context.newPage();
	await open_document(other);
	const start = await h.wait_idle(other);
	const played = await play(other);
	expect(played.document).toEqual(recorded.document);
	await h.check_undo_redo(other, start, played);

	const get_area = (params, width, height) => other.evaluate(([params, width, height]) =>
		window.Layers.Base_gui.modules['image/crop'].get_area(params, width, height), [params, width, height]);
	const square = { x: 50, y: 0, width: 300, height: 300, document_width: 400, document_height: 300 };
	expect(await get_area(square, 800, 600)).toEqual({ x: 100, y: 0, width: 600, height: 600 });
	expect(await get_area(square, 300, 400)).toEqual({ x: 0, y: 50, width: 300, height: 300 });
	expect(await get_area({ ...square, x: 100 }, 1000, 100)).toEqual({ x: 575, y: 0, width: 100, height: 100 });
	for (const params of [null, {}, { ...square, x: -1 }, { ...square, width: 1000 }]) {
		expect(await import_action(other, [step('image/crop.crop', params)])).toBe(true);
		expect(await play_action(other)).toBe(false);
	}
	expect(report.errors).toEqual([]);
});

//playing

test('action is one undo step and stops at failed step', async ({ page }) => {
	const report = await open_document(page);
	const before = await h.wait_idle(page);
	await page.evaluate(() => {
		var step = (target, params = null) => ({ target, parameter: null, params });
		window.Recorder.import_actions(JSON.stringify({ type: 'miniPaint actions', version: 1, actions: [
			{ name: 'Good', steps: [step('image/flip.vertical'), step('layer/move.top'), step('effects/heatmap.heatmap'),
				step('layer/new.new')] },
			{ name: 'Bad', steps: [step('image/flip.vertical'), step('layer/mask.delete'), step('effects/heatmap.heatmap')] },
		] }));
	});
	await menu(page, 'view/panels.toggle', 'actions');
	await page.locator('#actions_list .item', { hasText: 'Good' }).click();
	const good = await play(page);
	expect(good.history).toBe(before.history + 1);
	expect(good.document.layers.length).toBe(3);
	await expect(page.locator('#history_list .item.active, [data-panel="history"] .item.active')).toHaveText('Good');
	expect(await h.get_alert_errors(page)).toEqual([]);
	await h.check_undo_redo(page, before, good);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	await page.locator('#actions_list .item', { hasText: 'Bad' }).click();
	const bad = await play(page);
	expect(bad.history).toBe(before.history + 1);
	expect(bad.document.layers[1].mask).toBe(null);
	expect((await h.get_alert_errors(page)).join()).toContain('step failed: 2. Mask: Delete Mask');
	await expect(page.locator('.actions_blocker')).toHaveCount(0);
	await h.check_undo_redo(page, before, bad);
	expect(report.errors).toEqual([]);
});

test('user can not change the document while action is playing', async ({ page }) => {
	await open_document(page);
	const before = await h.wait_idle(page);
	await page.evaluate(() => {
		var flip = window.Layers.Base_gui.modules['image/flip'];
		var vertical = flip.vertical;
		flip.vertical = async function () {
			await new Promise((resolve) => {
				window.__continue = resolve;
			});
			return vertical.call(this);
		};
		window.Recorder.import_actions(JSON.stringify({ type: 'miniPaint actions', version: 1,
			actions: [{ name: 'Flip', steps: [{ target: 'image/flip.vertical' }] }] }));
		window.Recorder.play(window.Recorder.actions[0]);
	});
	await page.waitForFunction(() => window.__continue);
	await page.keyboard.press('n');
	await page.keyboard.press('Control+z');
	await page.mouse.click(600, 400);
	await menu(page, 'layer/new.new');
	expect((await h.get_state(page)).document).toEqual(before.document);
	await page.evaluate(() => window.__continue());
	await page.waitForFunction(() => !window.Recorder.is_playing());
	const after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(after.document.layers.length).toBe(2);
});

//list

test('rename, delete, export and import', async ({ page }) => {
	const report = await open_document(page);
	await record(page);
	await menu(page, 'image/flip.vertical');
	await expect(steps(page)).toHaveCount(1);
	await stop(page);

	const name = '<img src=x onerror=alert(1)> & "a"';
	await page.locator('#action_rename').click();
	await set_values(page, { name });
	await ok(page);
	await expect(page.locator('#actions_list .item')).toHaveText(name);
	await page.locator('#action_rename').click();
	await expect(page.locator('#pop_data_name')).toHaveValue(name);
	await popup(page).locator('[data-id="popup_cancel"]').click();

	const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#action_export').click()]);
	const file = await download.path();
	const actions = await get_actions(page);

	await page.locator('#action_delete').click();
	await expect(popup(page)).toContainText(name);
	await ok(page);
	await expect(page.locator('#actions_list .item')).toHaveCount(0);
	expect(await get_actions(page)).toEqual([]);

	await page.locator('#action_file').setInputFiles(file);
	await expect(page.locator('#actions_list .item')).toHaveText(name);
	expect(await get_actions(page)).toEqual(actions);
	expect(await page.locator('#actions_list img, #popups img').count()).toBe(0);
	expect(report.errors).toEqual([]);
});

test('wrong files are not imported, wrong values are not used', async ({ page }) => {
	const report = await open_document(page);
	const flip = { target: 'image/flip.vertical', parameter: null, params: null };
	const file = (steps, name = 'Test') => JSON.stringify({ type: 'miniPaint actions', version: 1, actions: [{ name, steps }] });
	const wrong = [
		'', '{', 'null', '[]', JSON.stringify({ actions: [{ name: 'a', steps: [flip] }] }),
		file([]), file(null), file([flip], ''), file([flip], { a: 1 }), file([null]),
		file([flip, { target: 'file/new.new' }]), //one wrong step is enough
		file([{ target: 'file/open.open_url' }]), file([{ target: 'image/flip.flip' }]), file([{ target: 'image/flip.constructor' }]),
		file([{ target: 'constructor.constructor' }]), file([{ target: 'image/flip' }]),
		file([{ target: 'edit/selection.path_to_selection', parameter: 'other' }]),
		file([{ ...flip, parameter: { a: 1 } }]), file([{ ...flip, params: [1] }]), file([{ ...flip, params: 'a' }]),
		file([{ ...flip, params: { a: { b: 1 } } }]), file([{ ...flip, params: { a: 'x'.repeat(2000) } }]),
	];
	const results = await page.evaluate((texts) => texts.map((text) => window.Recorder.import_actions(text)), wrong);
	expect(results).toEqual(wrong.map(() => null));
	expect(await page.evaluate(() => window.Recorder.actions)).toEqual([]);

	const before = await h.wait_idle(page);
	const run = (target, params) => page.evaluate(({ text }) => {
		var [action] = window.Recorder.import_actions(text);
		return window.Recorder.play(action);
	}, { text: file([{ target, params }]) });
	expect(await run('tools/replace_color.replace_color', { target: 'red' })).toBe(false);
	expect(await run('image/trim.trim', { target: 'Other' })).toBe(false);
	expect(await run('effects/oil.oil', { param1: 'a' })).toBe(false);
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	//out of range: nearest value
	expect(await run('effects/mosaic.mosaic', { param1: -5 })).toBe(true);
	expect(report.errors).toEqual([]);
});
