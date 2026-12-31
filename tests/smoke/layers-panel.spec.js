/*
 * Layers panel: buttons, rows, thumbnails, rename, collapsed groups and effects (also in JSON file).
 * Drag and drop: group.spec.js, masks: mask.spec.js, lock: lock.spec.js.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers');

const GROUP = { type: 'group', composition: 'pass-through', color: null, x: null, y: null, width: null, height: null, rotate: null };
const STYLES = { stroke: { size: 3, position: 'outside', color: '#000000', opacity: 100 } };
const FILTERS = [{ id: 5, name: 'blur', params: { value: 2 } }];

async function setup(page) {
	await page.setViewportSize({ width: 1400, height: 1400 });
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => {
		window.__find = (name) => window.AppConfig.layers.find((layer) => layer.name == name);
	});
	return report;
}

/**
 * groups: Outer (Inner (Smoke top)), top layer has style and filter
 */
async function add_groups(page) {
	await page.evaluate(async ({ GROUP, STYLES, FILTERS }) => {
		var top = window.__find('Smoke top');
		await window.Layers.insert({ ...GROUP, id: 50, name: 'Outer', parent_id: 0, order: 50 }, false);
		await window.Layers.insert({ ...GROUP, id: 51, name: 'Inner', parent_id: 50, order: 51 }, false);
		top.parent_id = 51;
		top.styles = STYLES;
		top.filters = FILTERS;
		await window.Layers.select(top.id);
		window.Layers.refresh_gui();
	}, { GROUP, STYLES, FILTERS });
	return h.wait_idle(page);
}

const row = (page, name) => page.locator('#layers .item', { has: page.locator('.layer_name', { hasText: new RegExp('^' + name + '$') }) });
const is_collapsed = (page) => page.evaluate(() => [window.__find('Outer').params.collapsed === true,
	window.__find('Inner').params.collapsed === true, window.__find('Smoke top').effects_collapsed]);

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}

test('every button has icon and title, fits into panel', async ({ page }) => {
	const report = await setup(page);
	await add_groups(page);
	const panel = await page.locator('#layers_base').boundingBox();
	const buttons = page.locator('#layers_base .layers_toolbar button');
	expect(await buttons.count()).toBe(9);
	for (const button of await buttons.all()) {
		expect(await button.getAttribute('title')).toBeTruthy();
		const box = await button.boundingBox();
		expect(box.width).toBeGreaterThan(15);
		expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
	}
	//all icons exist
	const missing = await page.evaluate(async () => {
		var urls = new Set();
		for (var element of document.querySelectorAll('#layers_base *')) {
			for (var pseudo of ['::before', '::after']) {
				var match = getComputedStyle(element, pseudo).maskImage.match(/url\("(.*)"\)/);
				if (match) urls.add(match[1]);
			}
		}
		var result = [];
		for (var url of urls) if (!(await fetch(url)).ok) result.push(url);
		return urls.size < 12 ? ['only ' + urls.size] : result;
	});
	expect(missing).toEqual([]);

	const before = await h.wait_idle(page);
	await page.locator('#layer_delete').click();
	const after = await h.wait_idle(page);
	expect(after.document.layers.length).toBe(before.document.layers.length - 1);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

test('click on thumbnail selects layer, thumbnail follows pixels', async ({ page }) => {
	const report = await setup(page);
	await row(page, 'Smoke background').locator('.layer_thumbnail').click();
	await expect(row(page, 'Smoke background')).toHaveClass(/\bactive\b/);

	const get_pixel = () => row(page, 'Smoke background').locator('.layer_thumbnail').evaluate((canvas) =>
		[...canvas.getContext('2d').getImageData(3, 22, 1, 1).data]);
	const before = await get_pixel();
	expect(before[3]).toBe(255);
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'effects/black_and_white.black_and_white',
		{ target: 'effects/black_and_white.black_and_white', parameter: null }));
	await h.confirm_popups(page);
	await h.wait_idle(page);
	expect(await get_pixel()).not.toEqual(before);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);
	expect(await get_pixel()).toEqual(before);
	await finish(page, report);
});

test('rename in the list', async ({ page }) => {
	const report = await setup(page);
	const input = page.locator('#layers .layer_rename');
	const before = await h.wait_idle(page);

	await row(page, 'Smoke top').locator('.layer_name').dblclick();
	await expect(input).toBeFocused();
	await input.fill('No');
	await page.keyboard.press('Escape');
	await expect(row(page, 'Smoke top')).toHaveCount(1);
	//keys are not shortcuts, empty name is not saved
	await row(page, 'Smoke top').locator('.layer_name').dblclick();
	await page.keyboard.press('Delete');
	await page.keyboard.press('Enter');
	expect(await h.wait_idle(page)).toEqual(before);

	//list is rendered while user is typing
	await row(page, 'Smoke top').locator('.layer_name').dblclick();
	await input.fill('New <b>');
	await page.evaluate(() => window.Layers.refresh_gui());
	await expect(input).toHaveValue('New <b>');
	await page.keyboard.press('Enter');
	const after = await h.wait_idle(page);
	expect(after.history).toBe(before.history + 1);
	expect(await page.evaluate(() => window.AppConfig.layer.name)).toBe('New -b-');
	await h.check_undo_redo(page, before, after);

	//click on other layer saves name and selects that layer
	await row(page, 'New -b-').locator('.layer_name').dblclick();
	await input.fill('Other');
	await row(page, 'Smoke background').locator('.layer_name').click();
	await expect(row(page, 'Other')).toHaveCount(1);
	await expect(row(page, 'Smoke background')).toHaveClass(/\bactive\b/);
	await finish(page, report);
});

test('collapse groups and effects', async ({ page }) => {
	const report = await setup(page);
	const before = await add_groups(page);
	const effects = page.locator('#layers .filter');
	await expect(effects).toHaveCount(2);
	await row(page, 'Smoke top').locator('#layer_effects').click();
	await expect(effects).toHaveCount(0);
	await row(page, 'Smoke top').locator('#layer_effects').click();
	await expect(effects).toHaveCount(2);
	//not undoable, image is the same
	const after = await h.wait_idle(page);
	expect(after.history).toBe(before.history);
	expect(after.document.pixels).toBe(before.document.pixels);

	//Alt: all groups, top one becomes active
	await row(page, 'Inner').locator('#layer_group').click({ modifiers: ['Alt'] });
	await expect(row(page, 'Inner')).toHaveCount(0);
	await expect(row(page, 'Outer')).toHaveClass(/\bactive\b/);
	expect(await is_collapsed(page)).toEqual([true, true, false]);
	await row(page, 'Outer').locator('#layer_group').click({ modifiers: ['Alt'] });
	await expect(row(page, 'Smoke top')).toHaveCount(1);
	expect(await is_collapsed(page)).toEqual([false, false, false]);
	await finish(page, report);
});

test('JSON keeps collapsed groups and effects, opens older files', async ({ page }) => {
	const report = await setup(page);
	await add_groups(page);
	await row(page, 'Smoke top').locator('#layer_effects').click();
	await row(page, 'Inner').locator('#layer_group').click({ modifiers: ['Alt'] });
	const before = await h.wait_idle(page);
	const json = await page.evaluate(() => window.FileSave.export_as_json());
	const open = async (text) => {
		await page.evaluate((text) => window.FileOpen.load_json(text), text);
		return h.wait_idle(page);
	};

	expect((await open(json)).document).toEqual(before.document);
	expect(await is_collapsed(page)).toEqual([true, true, true]);
	await expect(page.locator('#layers .item')).toHaveCount(before.document.layers.filter((layer) => !['Inner', 'Smoke top'].includes(layer.name)).length);

	//file of version without this state
	const old = JSON.parse(json);
	for (const layer of old.layers) {
		delete layer.effects_collapsed;
		if (layer.type == 'group') layer.params = {};
	}
	await open(JSON.stringify(old));
	expect(await is_collapsed(page)).toEqual([false, false, false]);
	await expect(page.locator('#layers .filter')).toHaveCount(2);
	await finish(page, report);
});

test('thumbnails scroll under toolbar', async ({ page }) => {
	const report = await setup(page);
	await page.setViewportSize({ width: 1400, height: 900 });
	await page.evaluate(async () => {
		for (var i = 0; i < 40; i++) {
			await window.Layers.insert({ name: 'Empty ' + i }, false);
		}
	});
	await h.wait_idle(page);
	//every canvas is scrolled to the middle of toolbar, element on top there must be from toolbar
	const result = await page.evaluate(() => {
		const head = document.querySelector('.layers_head');
		let scroller = head.parentElement;
		while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
			scroller = scroller.parentElement;
		}
		const center = (element) => {
			const box = element.getBoundingClientRect();
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};
		const canvas = document.querySelectorAll('#layers canvas.layer_thumbnail')[5];
		scroller.scrollTop += center(canvas).y - center(head).y;
		const point = center(canvas);
		return {
			distance: Math.abs(point.y - center(head).y),
			covered: head.contains(document.elementFromPoint(point.x, point.y)),
		};
	});
	expect(result.distance).toBeLessThan(3);
	expect(result.covered).toBe(true);
	await finish(page, report);
});
