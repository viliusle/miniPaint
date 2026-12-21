/*
 * Masks on layers without own pixels (shapes, text, groups: mask has own position in document and moves with layer),
 * and several selected layers (delete, duplicate, group, merge, move, drag in layers panel).
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const GRAY = [128, 128, 128, 255];
const GREEN = [0, 255, 0, 255];
const RED = [255, 0, 0, 255];

/**
 * opens app with gray background (id 10), red image (id 11) at 20,20 and green rectangle shape (id 12) at 100,80
 * 120x90, shape is active
 */
async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		var layers = window.Layers;
		window.__fill = function (width, height, color) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, width, height);
			return canvas;
		};
		window.__color = function (x, y) {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			layers.convert_layers_to_canvas(ctx, null, false);
			return Array.from(ctx.getImageData(x, y, 1, 1).data);
		};
		window.__layer = (id) => window.AppConfig.layers.find((layer) => layer.id == id);
		await layers.insert({ id: 10, name: 'Background', type: 'image', data: window.__fill(400, 300, '#808080') });
		await layers.insert({ id: 11, name: 'Red', type: 'image', data: window.__fill(60, 40, '#ff0000'), x: 20, y: 20 });
		await layers.insert({ id: 12, name: 'Shape', type: 'rectangle', render_function: ['rectangle', 'render'],
			is_vector: true, x: 100, y: 80, width: 120, height: 90, rotate: 0, color: null,
			params: { border_size: 0, border: false, fill: true, border_color: '#000000', fill_color: '#00ff00', radius: 0 } });
	});
	await h.wait_idle(page);
	return report;
}

async function finish(page, report, allowed = []) {
	expect(report.errors).toEqual([]);
	const alerts = (await h.get_alert_errors(page)).filter((text) => !allowed.some((item) => text.includes(item)));
	expect(alerts).toEqual([]);
}

async function run_target(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	await page.waitForTimeout(100);
	return h.wait_idle(page);
}

const color = (page, x, y) => page.evaluate(({ x, y }) => window.__color(x, y), { x, y });

async function select_rect(page, x, y, width, height) {
	await page.evaluate((r) => window.Selection.select_rect(r.x, r.y, r.width, r.height), { x, y, width, height });
	return h.wait_idle(page);
}

/** screen position of document point */
function point(page, x, y) {
	return page.evaluate(([x, y]) => {
		var canvas_el = document.getElementById('canvas_minipaint');
		var border = canvas_el.getBoundingClientRect();
		var rect = { left: border.left + canvas_el.clientLeft, top: border.top + canvas_el.clientTop, x: border.left + canvas_el.clientLeft, y: border.top + canvas_el.clientTop };
		return [rect.left + x * window.AppConfig.ZOOM, rect.top + y * window.AppConfig.ZOOM];
	}, [x, y]);
}

async function drag(page, from, to) {
	await page.mouse.move(...await point(page, ...from));
	await page.mouse.down();
	await page.mouse.move(...await point(page, ...to), { steps: 6 });
	await page.mouse.up();
	return h.wait_idle(page);
}

test('mask on shape: hide, from selection, moves with layer, resize, JSON', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	expect(await color(page, 150, 120)).toEqual(GREEN);

	//hide all: shape is not visible, mask is edited
	const hidden = await run_target(page, 'layer/mask.add_hidden');
	expect(await color(page, 150, 120)).toEqual(GRAY);
	expect(await page.evaluate(() => window.Layers.is_mask_edit())).toBe(true);
	await h.check_undo_redo(page, before, hidden);
	await run_target(page, 'layer/mask.delete');
	expect(await color(page, 150, 120)).toEqual(GREEN);

	//from selection: only left part visible
	await select_rect(page, 100, 80, 60, 90);
	await run_target(page, 'layer/mask.add');
	expect(await color(page, 130, 120)).toEqual(GREEN);
	expect(await color(page, 190, 120)).toEqual(GRAY);

	//moved shape: mask moves too
	const masked = await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	for (var i = 0; i < 5; i++) {
		await page.keyboard.press('ArrowRight');
	}
	const moved = await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.layer.x)).toBe(150);
	expect(await color(page, 180, 120)).toEqual(GREEN);
	expect(await color(page, 240, 120)).toEqual(GRAY);
	await h.check_undo_redo(page, masked, moved);

	//document resize scales mask
	await page.evaluate(() => window.Layers.Base_gui.modules['image/resize'].do_resize({ width: 200, height: 150, mode: 'Basic', layers: 'All' }));
	await h.wait_idle(page);
	expect(await color(page, 90, 60)).toEqual(GREEN);
	expect(await color(page, 120, 60)).toEqual(GRAY);

	//JSON keeps mask and its position
	const saved = await h.wait_idle(page);
	await page.evaluate(async () => {
		var json = window.Layers.Base_gui.modules['file/save'].export_as_json();
		await window.Layers.Base_gui.modules['file/open'].load_json(json);
	});
	const loaded = await h.wait_idle(page);
	expect(loaded.document.layers).toEqual(saved.document.layers);
	expect(await color(page, 90, 60)).toEqual(GREEN);
	expect(await color(page, 120, 60)).toEqual(GRAY);
	await finish(page, report);
});

test('brush and effect on mask of shape and text', async ({ page }) => {
	const report = await setup(page);
	await run_target(page, 'layer/mask.add');
	await page.evaluate(async () => {
		await window.Layers.Base_gui.GUI_tools.activate_tool('brush');
		window.AppConfig.COLOR = '#000000';
		window.AppConfig.TOOL.attributes.size = 20;
		window.AppConfig.TOOL.attributes.smoothing.value = 0;
	});
	const before = await h.wait_idle(page);
	const painted = await drag(page, [110, 120], [200, 120]);
	//stroke hides shape, shape pixels are not changed, no new layer
	expect(await color(page, 150, 120)).toEqual(GRAY);
	expect(await color(page, 150, 160)).toEqual(GREEN);
	expect(painted.document.layers.length).toBe(before.document.layers.length);
	expect(await page.evaluate(() => [window.AppConfig.layer.id, window.AppConfig.layer.type])).toEqual([12, 'rectangle']);
	await h.check_undo_redo(page, before, painted);

	//effect changes mask
	const effect_before = await h.wait_idle(page);
	await run_target(page, 'effects/common/invert.invert');
	await h.confirm_popups(page);
	const inverted = await h.wait_idle(page);
	expect(await color(page, 150, 120)).toEqual(GREEN);
	expect(await color(page, 150, 160)).toEqual(GRAY);
	await h.check_undo_redo(page, effect_before, inverted);

	//text layer: mask hides it, brush on mask works
	await page.evaluate(async () => {
		await window.Layers.insert({ id: 20, name: 'Text', type: 'text', render_function: ['text', 'render'], is_vector: true,
			x: 20, y: 200, width: 300, height: 80, rotate: 0,
			params: { boundary: 'box', kerning: 'metrics', text_direction: 'ltr', wrap_direction: 'ttb', halign: 'left', valign: 'top', wrap: 'letter' },
			data: [[{ text: 'MMMMMMMM', meta: { family: 'Arial', size: 60, fill_color: '#ff0000' } }]] });
	});
	await page.waitForTimeout(300);
	const text_before = await h.wait_idle(page);
	const has_red = () => page.evaluate(() => {
		var canvas = document.createElement('canvas');
		canvas.width = 400;
		canvas.height = 300;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		var data = ctx.getImageData(0, 200, 400, 100).data;
		for (var i = 0; i < data.length; i += 4) {
			if (data[i] > 200 && data[i + 1] < 50) return true;
		}
		return false;
	});
	expect(await has_red()).toBe(true);
	const text_hidden = await run_target(page, 'layer/mask.add_hidden');
	expect(await has_red()).toBe(false);
	await h.check_undo_redo(page, text_before, text_hidden);
	await page.evaluate(() => window.AppConfig.COLOR = '#ffffff');
	await page.evaluate(() => window.AppConfig.TOOL.attributes.size = 200);
	await drag(page, [20, 240], [350, 240]);
	expect(await has_red()).toBe(true);
	expect(await page.evaluate(() => window.AppConfig.layer.type)).toBe('text');
	await finish(page, report);
});

test('mask on groups: isolated and pass through, preview equals result, move and crop', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		window.Layers.set_extra_selection([11]);
	});
	await run_target(page, 'layer/group.group');
	const group_id = await page.evaluate(() => window.AppConfig.layer.id);
	expect(await page.evaluate(() => window.AppConfig.layer.type)).toBe('group');
	await select_rect(page, 0, 0, 140, 300);
	const before = await h.wait_idle(page);
	const masked = await run_target(page, 'layer/mask.add');
	//pass through group: right side of shape hidden, left side and red layer visible
	expect(await color(page, 120, 120)).toEqual(GREEN);
	expect(await color(page, 180, 120)).toEqual(GRAY);
	expect(await color(page, 30, 30)).toEqual(RED);
	await h.check_undo_redo(page, before, masked);

	//isolated group gives same result
	await page.evaluate((id) => {
		window.__layer(id).composition = 'source-over';
		window.Layers.render();
	}, group_id);
	await h.wait_idle(page);
	expect(await color(page, 120, 120)).toEqual(GREEN);
	expect(await color(page, 180, 120)).toEqual(GRAY);

	//screen (render cache) equals export
	const screen = () => page.evaluate(async () => {
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var zoom = window.AppConfig.ZOOM;
		return [[120, 120], [180, 120]].map(([x, y]) => Array.from(window.Layers.ctx.getImageData(Math.round(x * zoom), Math.round(y * zoom), 1, 1).data));
	});
	expect(await screen()).toEqual([GREEN, GRAY]);

	//painting on group mask: preview equals result
	await page.evaluate(async () => {
		await window.Layers.Base_gui.GUI_tools.activate_tool('brush');
		window.AppConfig.COLOR = '#ffffff';
		window.AppConfig.TOOL.attributes.size = 30;
		window.AppConfig.TOOL.attributes.smoothing.value = 0;
	});
	const paint_before = await h.wait_idle(page);
	await page.mouse.move(...await point(page, 150, 100));
	await page.mouse.down();
	await page.mouse.move(...await point(page, 210, 100), { steps: 6 });
	await page.waitForTimeout(200);
	const preview = await page.evaluate(async () => {
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var zoom = window.AppConfig.ZOOM;
		return Array.from(window.Layers.ctx.getImageData(Math.round(180 * zoom), Math.round(100 * zoom), 1, 1).data);
	});
	await page.mouse.up();
	const painted = await h.wait_idle(page);
	expect(await color(page, 180, 100)).toEqual(GREEN);
	expect(preview).toEqual(GREEN);
	expect(await page.evaluate(() => window.AppConfig.layer.type)).toBe('group');
	await h.check_undo_redo(page, paint_before, painted);

	//move tool moves group mask with its layers
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	await page.evaluate(() => window.AppConfig.TOOL.attributes.auto_select = false);
	const move_before = await h.wait_idle(page);
	const moved = await drag(page, [120, 140], [150, 140]);
	expect(await color(page, 150, 140)).toEqual(GREEN);
	expect(await color(page, 210, 140)).toEqual(GRAY);
	await h.check_undo_redo(page, move_before, moved);

	//crop: mask stays on same pixels
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('crop'));
	const crop_before = await h.wait_idle(page);
	await page.evaluate(async () => {
		var crop = window.Layers.Base_gui.GUI_tools.tools_modules.crop.object;
		crop.selection = { x: 50, y: 0, width: 300, height: 300 };
		await crop.on_params_update();
	});
	const cropped = await h.wait_idle(page);
	expect(await color(page, 100, 140)).toEqual(GREEN);
	expect(await color(page, 160, 140)).toEqual(GRAY);
	await h.check_undo_redo(page, crop_before, cropped);
	await finish(page, report);
});

test('several selected layers: delete, duplicate, group, merge, drag in panel', async ({ page }) => {
	const report = await setup(page);
	const ids = () => page.evaluate(() => window.Layers.get_sorted_layers().map((layer) => layer.id + (layer.parent_id ? '<' + layer.parent_id : '')));
	const before = await h.wait_idle(page);
	expect(await ids()).toEqual(['12', '11', '10']);

	//Ctrl + click in layers panel
	await page.locator('#layers .item[data-id="11"] .layer_name').click({ modifiers: ['Control'] });
	expect(await page.evaluate(() => window.Layers.get_selected_layers().map((layer) => layer.id))).toEqual([12, 11]);

	//duplicate: copies above originals, copies are selected
	await run_target(page, 'layer/duplicate.duplicate');
	expect(await ids()).toEqual(['13', '12', '14', '11', '10']);
	expect(await page.evaluate(() => window.Layers.get_selected_layers().map((layer) => layer.id).sort())).toEqual([13, 14]);

	//delete selected copies in one step
	const duplicated = await h.wait_idle(page);
	const deleted = await run_target(page, 'layer/delete.delete');
	expect(deleted.history).toBe(duplicated.history + 1);
	expect(await ids()).toEqual(['12', '11', '10']);
	await h.check_undo_redo(page, duplicated, deleted);

	//group selected layers
	await page.evaluate(async () => {
		await window.Layers.select(12);
		window.Layers.set_extra_selection([10]);
	});
	const grouped = await run_target(page, 'layer/group.group');
	const group_id = await page.evaluate(() => window.AppConfig.layer.id);
	const tree = await page.evaluate(() => {
		var layers = window.Layers;
		var list = (group) => layers.get_children(group).map((layer) => layers.is_group(layer)
			? layer.id + '(' + list(layer) + ')' : String(layer.id)).join(' ');
		return list(null);
	});
	expect(tree).toBe(group_id + '(12 10) 11');
	await h.check_undo_redo(page, deleted, grouped);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//merge selected: image of red and green, gray is not included
	await page.evaluate(async () => {
		await window.Layers.select(12);
		window.Layers.set_extra_selection([11]);
	});
	const merge_before = await h.wait_idle(page);
	const merged = await run_target(page, 'layer/merge.merge');
	expect(await page.evaluate(() => [window.AppConfig.layer.type, window.AppConfig.layers.length])).toEqual(['image', 2]);
	expect(await color(page, 30, 30)).toEqual(RED);
	expect(await color(page, 150, 120)).toEqual(GREEN);
	expect(await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		var ctx = document.createElement('canvas').getContext('2d');
		ctx.drawImage(layer.link, -300, -250);
		return ctx.getImageData(0, 0, 1, 1).data[3];
	})).toBe(0);
	await h.check_undo_redo(page, merge_before, merged);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//move tool moves all selected layers in one step
	await page.evaluate(async () => {
		await window.Layers.select(12);
		window.Layers.set_extra_selection([11]);
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
		window.AppConfig.TOOL.attributes.auto_select = false;
	});
	const move_before = await h.wait_idle(page);
	const moved = await drag(page, [150, 120], [160, 130]);
	expect(moved.history).toBe(move_before.history + 1);
	expect(await page.evaluate(() => [11, 12].map((id) => [window.__layer(id).x, window.__layer(id).y]))).toEqual([[30, 30], [110, 90]]);
	await h.check_undo_redo(page, move_before, moved);

	//drag in layers panel: both selected layers go below background, same sequence
	const drag_before = await h.wait_idle(page);
	const source = page.locator('#layers .item[data-id="12"] .layer_name');
	const target = page.locator('#layers .item[data-id="10"] .layer_name');
	const from = await source.boundingBox();
	const to = await target.boundingBox();
	await page.mouse.move(from.x + 10, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(to.x + 10, to.y + to.height * 0.9, { steps: 8 });
	await page.mouse.up();
	const dragged = await h.wait_idle(page);
	expect(await ids()).toEqual(['10', '12', '11']);
	expect(dragged.history).toBe(drag_before.history + 1);
	await h.check_undo_redo(page, drag_before, dragged);
	await finish(page, report);
});
