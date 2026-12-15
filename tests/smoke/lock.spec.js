/*
 * Layer lock: locked layer (or layer in locked group) is not changed by tools and commands, name and visibility can be
 * changed, document-wide commands ignore the lock, lock is one history step, JSON and PSD files keep it.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');
const { readPsd, initializeCanvas } = require('ag-psd');

//layer images are skipped, there is no canvas in node
initializeCanvas(
	() => { throw new Error('No canvas'); },
	(width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
);

/**
 * opens app with test layers, top one ("Smoke top", 160x120 at 60,50) is active
 */
async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => {
		window.__top = () => window.AppConfig.layers.find((layer) => layer.name == 'Smoke top');
	});
	return report;
}

/**
 * drags on canvas over the top test layer with tool
 */
async function drag_with_tool(page, tool) {
	await page.evaluate((tool) => window.Layers.Base_gui.GUI_tools.activate_tool(tool), tool);
	await h.wait_idle(page);
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const point = await page.evaluate(() => ({ width: window.AppConfig.WIDTH, height: window.AppConfig.HEIGHT }));
	//doc -> screen, canvas shows whole document
	const at = (x, y) => [box.x + x * box.width / point.width, box.y + y * box.height / point.height];
	await page.mouse.move(...at(100, 90));
	await page.mouse.down();
	for (let i = 1; i <= 8; i++) {
		await page.mouse.move(...at(100 + i * 8, 90 + i * 5));
	}
	await page.mouse.up();
	await page.keyboard.press('Escape');
	await h.confirm_popups(page);
	return h.wait_idle(page);
}

async function menu(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	await h.confirm_popups(page);
	return h.wait_idle(page);
}

test('locked layer is not changed by tools and commands', async ({ page }) => {
	const report = await setup(page);
	const start = await h.wait_idle(page);

	//lock button in layers panel
	await page.locator('#layers .item.active #lock').click();
	const locked = await h.wait_idle(page);
	expect(locked.history).toBe(start.history + 1);
	expect(await page.evaluate(() => window.__top().locked)).toBe(true);
	await expect(page.locator('#layers .item.active')).toHaveClass(/\blocked\b/);
	expect(await page.evaluate(() => window.State.action_history[window.State.action_history_index - 1].action_description))
		.toBe('Lock Layer');

	for (const tool of ['erase', 'blur', 'smudge', 'select', 'transform', 'fill', 'magic_erase']) {
		const state = await drag_with_tool(page, tool);
		expect(state.document, 'tool: ' + tool).toEqual(locked.document);
	}
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	for (const target of ['layer/delete.delete', 'image/flip.vertical', 'layer/clear.clear', 'effects/blueprint.blueprint',
		'layer/style.stroke', 'layer/merge.merge']) {
		const state = await menu(page, target);
		expect(state.document, target).toEqual(locked.document);
	}
	//keyboard move
	await page.keyboard.press('ArrowRight');
	await page.keyboard.up('ArrowRight');
	expect((await h.wait_idle(page)).document).toEqual(locked.document);

	const alerts = await h.get_alert_errors(page);
	expect(alerts.length).toBeGreaterThan(0);
	expect(alerts.every((text) => text.includes('Layer is locked.')), alerts.join('\n')).toBe(true);

	//visibility and name can be changed
	await page.locator('#layers .item.active #visibility').click();
	expect(await page.evaluate(() => window.__top().visible)).toBe(false);
	await page.evaluate(() => window.State.undo_action());
	await page.locator('#layers .item.active #layer_name').dblclick();
	await page.locator('#pop_data_name').fill('Renamed');
	await page.locator('#popups [data-id="popup_ok"]').click();
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.layer.name)).toBe('Renamed');
	expect(report.errors).toEqual([]);
});

test('unlock, undo and redo of lock', async ({ page }) => {
	const report = await setup(page);
	const start = await h.wait_idle(page);
	await menu(page, 'layer/lock.toggle');
	const locked = await h.wait_idle(page);
	expect(await page.evaluate(() => window.__top().locked)).toBe(true);
	await h.check_undo_redo(page, start, locked);

	await menu(page, 'layer/lock.toggle');
	expect(await page.evaluate(() => window.__top().locked)).toBe(false);
	await expect(page.locator('#layers .item.active')).not.toHaveClass(/\blocked\b/);
	await drag_with_tool(page, 'select');
	expect(await page.evaluate(() => window.__top().x)).not.toBe(60);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('several selected layers are locked together, move tool does not move them', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => {
		var ids = window.AppConfig.layers.filter((layer) => layer.name.startsWith('Smoke')).map((layer) => layer.id);
		window.Layers.set_extra_selection(ids);
	});
	await page.locator('#layers .item.active #lock').click();
	const locked = await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.name.startsWith('Smoke'))
		.every((layer) => layer.locked === true))).toBe(true);
	expect(await page.evaluate(() => window.State.action_history[window.State.action_history_index - 1].action_description))
		.toBe('Lock Layers');
	const state = await drag_with_tool(page, 'select');
	expect(state.document).toEqual(locked.document);
	expect(report.errors).toEqual([]);
});

test('locked group locks its layers, document-wide commands ignore locks', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		var top = window.__top();
		await window.Layers.insert({ id: 50, type: 'group', name: 'Group', composition: 'pass-through', color: null,
			x: null, y: null, width: null, height: null, rotate: null, parent_id: 0, order: top.order, locked: true }, false);
		top.parent_id = 50;
		window.Layers.select(top.id);
		window.Layers.render();
		window.Layers.refresh_gui();
	});
	const locked = await h.wait_idle(page);
	expect(await page.evaluate(() => window.Layers.is_locked(window.__top()))).toBe(true);
	await expect(page.locator('#layers .item[data-id="' + await page.evaluate(() => window.__top().id) + '"]'))
		.toHaveClass(/\blocked_by_group\b/);
	const state = await drag_with_tool(page, 'erase');
	expect(state.document).toEqual(locked.document);
	expect(await h.get_alert_errors(page)).toContain('Layer is locked.');

	//flatten changes whole document
	const flat = await menu(page, 'layer/flatten.flatten');
	expect(flat.document.layers.length).toBe(1);
	expect(report.errors).toEqual([]);
});

test('JSON and PSD files keep lock', async ({ page }) => {
	const report = await setup(page);
	await menu(page, 'layer/lock.toggle');

	const json = JSON.parse(await page.evaluate(() => window.FileSave.export_as_json()));
	expect(json.layers.find((layer) => layer.name == 'Smoke top').locked).toBe(true);

	const data = await page.evaluate(async () => {
		var { blob } = await window.FileSave.encode_psd();
		var bytes = new Uint8Array(await blob.arrayBuffer());
		var text = '';
		for (var i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return btoa(text);
	});
	const psd = readPsd(Buffer.from(data, 'base64'), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
	expect(psd.children.find((layer) => layer.name == 'Smoke top').protected).toMatchObject({ all: true });

	//opened over document with locked layer of same id
	await page.evaluate(async (data) => {
		var bytes = Uint8Array.from(atob(data), (item) => item.charCodeAt(0));
		await window.FileOpen.open_psd(bytes.buffer);
	}, data);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'Smoke top').locked)).toBe(true);
	expect(await page.evaluate(() => window.AppConfig.layers.find((layer) => layer.name == 'Smoke background').locked)).toBe(false);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('lock button does not cover other buttons of layer row', async ({ page }) => {
	const report = await setup(page);
	//image layer with mask, adjustment layer with mask
	await menu(page, 'layer/mask.add');
	await menu(page, 'layer/adjustment.levels');
	await menu(page, 'layer/mask.add');

	const items = page.locator('#layers .item');
	for (let i = 0; i < await items.count(); i++) {
		const item = items.nth(i);
		await item.hover();
		const lock = await item.locator('#lock').boundingBox();
		for (const id of ['#layer_mask', '#layer_adjustment', '#delete', '#visibility']) {
			const other = item.locator(id);
			if (await other.count() == 0) {
				continue;
			}
			const box = await other.boundingBox();
			const overlap = lock.x < box.x + box.width && box.x < lock.x + lock.width
				&& lock.y < box.y + box.height && box.y < lock.y + lock.height;
			expect(overlap, 'row ' + i + ': lock over ' + id).toBe(false);
		}
	}
	//still clickable
	await page.locator('#layers .item.adjustment #layer_adjustment').click({ timeout: 5000 });
	await h.confirm_popups(page);
	expect(report.errors).toEqual([]);
});
