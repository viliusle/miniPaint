/*
 * Guides: drag new guide out of ruler, move it with Select object tool, drop outside of document to delete.
 * Every drag is one undo step, tools do not get events of guide dragging.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//page position of document point
async function to_page(page, x, y) {
	return page.evaluate(([x, y]) => {
		var gui = window.Layers.Base_gui;
		var start = window.Layers.get_world_coords(0, 0);
		var zoom = window.AppConfig.ZOOM;
		return {
			x: gui.canvas_offset.x + (x - start.x) * zoom,
			y: gui.canvas_offset.y + (y - start.y) * zoom,
		};
	}, [x, y]);
}

async function drag(page, from, to) {
	//Shift: no snapping
	await page.keyboard.down('Shift');
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 3 });
	await page.mouse.move(to.x, to.y, { steps: 3 });
	await page.mouse.up();
	await page.keyboard.up('Shift');
}

const get_guides = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.AppConfig.guides)));

test('guides can be dragged from ruler, moved and deleted', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(async () => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', 'view/ruler.ruler', { target: 'view/ruler.ruler' });
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
	});
	const before = await h.wait_idle(page);

	//new horizontal guide from top ruler
	const ruler = await page.locator('#ruler_top').boundingBox();
	await drag(page, { x: ruler.x + 100, y: ruler.y + 7 }, await to_page(page, 50, 100));
	expect(await get_guides(page)).toEqual([{ x: null, y: 100 }]);
	const created = await h.wait_idle(page);
	expect(created.history).toBe(before.history + 1);

	//move it with Select object tool: layers stay where they are
	await drag(page, await to_page(page, 50, 100), await to_page(page, 50, 150));
	expect(await get_guides(page)).toEqual([{ x: null, y: 150 }]);
	const moved = await h.wait_idle(page);
	expect(moved.history).toBe(created.history + 1);
	expect(moved.document).toEqual(before.document);

	//vertical guide from left ruler
	const ruler_left = await page.locator('#ruler_left').boundingBox();
	await drag(page, { x: ruler_left.x + 7, y: ruler_left.y + 100 }, await to_page(page, 80, 50));
	expect(await get_guides(page)).toEqual([{ x: null, y: 150 }, { x: 80, y: null }]);

	//drop back on ruler: deleted
	await drag(page, await to_page(page, 50, 150), { x: ruler.x + 100, y: ruler.y + 7 });
	expect(await get_guides(page)).toEqual([{ x: 80, y: null }]);

	//undo: each drag is one step
	await page.evaluate(() => window.State.undo_action());
	expect(await get_guides(page)).toEqual([{ x: null, y: 150 }, { x: 80, y: null }]);
	await page.evaluate(async () => {
		await window.State.undo_action();
		await window.State.undo_action();
	});
	expect(await get_guides(page)).toEqual([{ x: null, y: 100 }]);
	await page.evaluate(() => window.State.redo_action());
	expect(await get_guides(page)).toEqual([{ x: null, y: 150 }]);

	const after = await h.wait_idle(page);
	expect(after.document).toEqual(before.document);
	expect(report.errors, 'JS errors').toEqual([]);
});

test('guides are not moved by other tools', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(async () => {
		window.AppConfig.guides = [{ x: null, y: 100 }];
		await window.Layers.Base_gui.GUI_tools.activate_tool('selection');
	});
	await drag(page, await to_page(page, 50, 100), await to_page(page, 150, 200));
	expect(await get_guides(page)).toEqual([{ x: null, y: 100 }]);
	expect(report.errors, 'JS errors').toEqual([]);
});

test('new file clears guides, undo restores them and redo clears them again', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const guides = [{ x: null, y: 100 }, { x: 120, y: null }];
	await page.evaluate((guides) => {
		window.AppConfig.guides = guides;
	}, guides);
	await page.evaluate(async () => {
		await window.Layers.Base_gui.modules['file/new'].new_handler({
			width: 120,
			height: 80,
			resolution_type: 'Custom',
			transparency: false,
		});
	});
	await h.wait_idle(page);
	expect(await get_guides(page)).toEqual([]);

	await page.evaluate(() => window.State.undo_action());
	expect(await get_guides(page)).toEqual(guides);
	await page.evaluate(() => window.State.redo_action());
	expect(await get_guides(page)).toEqual([]);
	expect(report.errors, 'JS errors').toEqual([]);
});
