/*
 * Layer masks: Layer > Mask commands, painting tools and effects editing the mask (layer pixels must stay
 * unchanged), geometry changes transforming the mask, JSON save/open, duplicate, merge, render cache.
 * Mask values are compared exactly where results are exact.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//top test layer is at 60, 50, size 160x120 (active). Selection in document coordinates.
const RECT = { x: 100, y: 80, width: 60, height: 50 };
//same in top layer pixels
const LAYER_RECT = { x: 40, y: 30, width: 60, height: 50 };

async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	//layers loaded from <img> become canvas on first edit, which can change semi transparent pixels by 1 level
	await page.evaluate(async () => {
		for (var layer of window.AppConfig.layers) {
			if (layer.type == 'image' && layer.link instanceof HTMLImageElement) {
				var canvas = document.createElement('canvas');
				canvas.width = layer.width_original;
				canvas.height = layer.height_original;
				canvas.getContext('2d').drawImage(layer.link, 0, 0);
				await window.Layers.update_layer_image(canvas, layer.id);
			}
		}
	});
	await h.wait_idle(page);
	return report;
}

async function run_target(page, target, parameter = null) {
	await page.evaluate(({ target, parameter }) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: parameter });
	}, { target, parameter });
	await h.confirm_popups(page);
	return h.wait_idle(page);
}

async function select_rect(page, rect = RECT) {
	await page.evaluate((r) => window.Selection.select_rect(r.x, r.y, r.width, r.height), rect);
	return h.wait_idle(page);
}

/**
 * saves images to compare later: 'mask' (values), 'link' (active layer pixels), 'document' (rendered)
 */
async function save(page, name, what) {
	await page.evaluate(({ name, what }) => {
		window.__saved = window.__saved || {};
		var config = window.AppConfig;
		var layer = config.layer;
		var canvas = document.createElement('canvas');
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (what == 'document') {
			canvas.width = config.WIDTH;
			canvas.height = config.HEIGHT;
			window.Layers.convert_layers_to_canvas(ctx, null, false);
		}
		else {
			var source = what == 'mask' ? layer.mask : layer.link;
			if (source == null) {
				window.__saved[name] = null;
				return;
			}
			canvas.width = source.width;
			canvas.height = source.height;
			ctx.drawImage(source, 0, 0);
		}
		window.__saved[name] = { width: canvas.width, height: canvas.height,
			data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
	}, { name, what });
}

/**
 * compares saved images. channel: null = all channels, 3 = alpha only. Returns count of different values
 * (more than tolerance) and max difference.
 */
async function compare(page, a, b, options = {}) {
	return page.evaluate(({ a, b, options }) => {
		a = window.__saved[a];
		b = window.__saved[b];
		if (a == null || b == null) return { missing: true };
		if (a.width != b.width || a.height != b.height) return { size: true };
		var result = { different: 0, max: 0 };
		for (var i = 0; i < a.data.length; i++) {
			if (options.channel != null && i % 4 != options.channel) continue;
			var value_b = options.invert ? 255 - b.data[i] : b.data[i];
			var diff = Math.abs(a.data[i] - value_b);
			result.max = Math.max(result.max, diff);
			if (diff > (options.tolerance || 0)) result.different++;
		}
		return result;
	}, { a, b, options });
}

/**
 * returns mask value at layer pixel
 */
async function mask_value(page, x, y) {
	return page.evaluate(({ x, y }) => {
		var mask = window.AppConfig.layer.mask;
		var canvas = document.createElement('canvas');
		canvas.width = 1;
		canvas.height = 1;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(mask, -x, -y);
		return ctx.getImageData(0, 0, 1, 1).data[3];
	}, { x, y });
}

/**
 * adds mask to active layer: hard edged, visible inside RECT
 */
async function add_rect_mask(page) {
	await select_rect(page);
	return run_target(page, 'layer/mask.add');
}

test('add mask: reveal all, hide all, from selection; edit target', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await save(page, 'doc_before', 'document');

	//reveal all: same image
	let after = await run_target(page, 'layer/mask.add');
	expect(after.document.layers[1].mask).toMatch(/^160,120,true,/);
	expect(await page.evaluate(() => window.Layers.is_mask_edit()), 'new mask is edited').toBe(true);
	await save(page, 'doc', 'document');
	expect(await compare(page, 'doc_before', 'doc')).toEqual({ different: 0, max: 0 });
	expect(await mask_value(page, 0, 0)).toBe(255);
	expect(await mask_value(page, 159, 119)).toBe(255);
	await h.check_undo_redo(page, before, after);

	//layer name click edits pixels, \ key toggles
	await page.locator('#layers .item.active .layer_name').click();
	expect(await page.evaluate(() => window.Layers.is_mask_edit())).toBe(false);
	await page.keyboard.press('\\');
	expect(await page.evaluate(() => window.Layers.is_mask_edit())).toBe(true);
	await page.locator('#layers canvas.layer_mask').click();
	expect(await page.evaluate(() => window.Layers.is_mask_edit())).toBe(false);

	//second mask is refused
	await run_target(page, 'layer/mask.add');
	expect(await h.get_alert_errors(page)).toEqual(['Layer already has a mask.']);
	await run_target(page, 'layer/mask.delete');
	const without_mask = await h.wait_idle(page);
	expect(without_mask.document).toEqual(before.document);

	//hide all: top layer invisible
	after = await run_target(page, 'layer/mask.add_hidden');
	expect(await mask_value(page, 80, 60)).toBe(0);
	await page.evaluate(() => window.AppConfig.layer.visible = false);
	await save(page, 'doc_hidden_layer', 'document');
	await page.evaluate(() => window.AppConfig.layer.visible = true);
	await save(page, 'doc', 'document');
	expect(await compare(page, 'doc_hidden_layer', 'doc')).toEqual({ different: 0, max: 0 });
	await run_target(page, 'layer/mask.delete');

	//from selection: mask = selection, selection is cleared
	const before_selection = await select_rect(page);
	after = await run_target(page, 'layer/mask.add');
	expect(after.document.selection).toBe(null);
	expect(await mask_value(page, LAYER_RECT.x, LAYER_RECT.y)).toBe(255);
	expect(await mask_value(page, LAYER_RECT.x + LAYER_RECT.width - 1, LAYER_RECT.y + LAYER_RECT.height - 1)).toBe(255);
	expect(await mask_value(page, LAYER_RECT.x - 1, LAYER_RECT.y)).toBe(0);
	expect(await mask_value(page, LAYER_RECT.x, LAYER_RECT.y + LAYER_RECT.height)).toBe(0);
	await h.check_undo_redo(page, before_selection, after);

	//hide selection
	await run_target(page, 'layer/mask.delete');
	await select_rect(page);
	await run_target(page, 'layer/mask.add_hidden');
	expect(await mask_value(page, LAYER_RECT.x, LAYER_RECT.y)).toBe(0);
	expect(await mask_value(page, LAYER_RECT.x - 1, LAYER_RECT.y)).toBe(255);

	expect(report.errors).toEqual([]);
});

test('mask commands: invert, disable, apply, delete', async ({ page }) => {
	const report = await setup(page);
	await save(page, 'doc_original', 'document');
	await add_rect_mask(page);
	await save(page, 'mask', 'mask');
	await save(page, 'link', 'link');
	await save(page, 'doc_masked', 'document');

	//invert: exact
	let before = await h.wait_idle(page);
	let after = await run_target(page, 'layer/mask.invert');
	await save(page, 'mask_inverted', 'mask');
	expect(await compare(page, 'mask', 'mask_inverted', { channel: 3, invert: true })).toEqual({ different: 0, max: 0 });
	await h.check_undo_redo(page, before, after);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//disable: rendered without mask
	before = await h.wait_idle(page);
	after = await run_target(page, 'layer/mask.toggle_enabled');
	expect(after.document.layers[1].mask).toMatch(/^160,120,false,/);
	await save(page, 'doc', 'document');
	expect(await compare(page, 'doc_original', 'doc')).toEqual({ different: 0, max: 0 });
	await h.check_undo_redo(page, before, after);
	await run_target(page, 'layer/mask.toggle_enabled');

	//shift+click on mask thumbnail toggles too
	await page.locator('#layers canvas.layer_mask').click({ modifiers: ['Shift'] });
	expect((await h.wait_idle(page)).document.layers[1].mask).toMatch(/^160,120,false,/);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//apply: pixels multiplied by mask, same image
	before = await h.wait_idle(page);
	after = await run_target(page, 'layer/mask.apply');
	expect(after.document.layers[1].mask).toBe(null);
	await save(page, 'doc', 'document');
	expect(await compare(page, 'doc_masked', 'doc', { tolerance: 1 })).toMatchObject({ different: 0 });
	await h.check_undo_redo(page, before, after);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//delete: original image
	before = await h.wait_idle(page);
	after = await run_target(page, 'layer/mask.delete');
	await save(page, 'doc', 'document');
	expect(await compare(page, 'doc_original', 'doc')).toEqual({ different: 0, max: 0 });
	await save(page, 'link_after', 'link');
	expect(await compare(page, 'link', 'link_after')).toEqual({ different: 0, max: 0 });
	await h.check_undo_redo(page, before, after);

	//commands on layer without mask, or not image layer
	await run_target(page, 'layer/mask.invert');
	expect(await h.get_alert_errors(page)).toContain('Layer has no mask.');
	expect(report.errors).toEqual([]);
});

//tools editing mask: layer pixels must stay unchanged, mask changes

const TOOLS = ['brush', 'pencil', 'erase', 'fill', 'gradient', 'clone', 'blur', 'sharpen', 'desaturate',
	'bulge_pinch', 'magic_erase', 'remove', 'heal', 'smudge', 'dodge_burn'];
//tools that may not change gray mask with hard edge (desaturate: mask is already gray, dodge of midtones: black and white
//do not change)
const MAY_NOT_CHANGE = ['desaturate', 'sharpen', 'dodge_burn'];

for (const name of TOOLS) {
	test('tool on mask: ' + name, async ({ page }) => {
		const report = await setup(page);
		await add_rect_mask(page);
		await page.evaluate((name) => window.Layers.Base_gui.GUI_tools.activate_tool(name), name);
		const before = await h.wait_idle(page);
		await save(page, 'link_before', 'link');
		await save(page, 'mask_before', 'mask');
		await save(page, 'doc_before', 'document');
		const layers_count = before.document.layers.length;

		const box = await page.locator('#canvas_minipaint').boundingBox();
		const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
		const point = (x, y) => [box.x + x * zoom, box.y + y * zoom];
		if (name == 'clone') {
			await page.mouse.click(...point(80, 60), { button: 'right' });
		}
		await page.mouse.move(...point(110, 100));
		await page.mouse.down();
		for (let i = 1; i <= 10; i++) {
			await page.mouse.move(...point(110 + i * 9, 100 + i * 4));
		}
		await page.mouse.up();
		await h.confirm_popups(page);
		const after = await h.wait_idle(page);
		expect(report.errors, 'JS errors').toEqual([]);
		expect(await h.get_alert_errors(page), 'error notifications').toEqual([]);

		await save(page, 'link_after', 'link');
		await save(page, 'mask_after', 'mask');
		expect(await compare(page, 'link_before', 'link_after'), 'layer pixels unchanged').toEqual({ different: 0, max: 0 });
		expect(after.document.layers.length, 'no new layers').toBe(layers_count);
		expect(await page.evaluate(() => window.Layers.is_mask_edit()), 'mask is still edited').toBe(true);
		if (!MAY_NOT_CHANGE.includes(name)) {
			const diff = await compare(page, 'mask_before', 'mask_after', { channel: 3 });
			expect(diff.different, 'mask changed').toBeGreaterThan(0);
			expect(after.history - before.history, 'one history step').toBe(1);
		}

		await h.check_undo_redo(page, before, after);
		expect(report.errors, 'JS errors after undo/redo').toEqual([]);
	});
}

test('brush on mask: black hides, white shows, live preview, selection respected', async ({ page }) => {
	const report = await setup(page);
	await run_target(page, 'layer/mask.add');
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	await page.evaluate(() => window.AppConfig.COLOR = '#000000');
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const point = (x, y) => [box.x + x * zoom, box.y + y * zoom];
	const screen_pixel = (x, y) => page.evaluate(({ x, y }) => {
		var canvas = document.getElementById('canvas_minipaint');
		var zoom = window.AppConfig.ZOOM;
		return Array.from(canvas.getContext('2d').getImageData(Math.round(x * zoom), Math.round(y * zoom), 1, 1).data);
	}, { x, y });

	const stroke = async (y, finish = true) => {
		await page.mouse.move(...point(90, y));
		await page.mouse.down();
		await page.mouse.move(...point(190, y), { steps: 10 });
		if (finish) {
			await page.mouse.up();
			await h.wait_idle(page);
		}
	};

	//black stroke hides layer; preview during stroke shows same as result
	const visible = await screen_pixel(140, 100);
	await stroke(100, false);
	await page.waitForTimeout(200);
	const preview = await screen_pixel(140, 100);
	await page.mouse.up();
	await h.wait_idle(page);
	await page.waitForTimeout(200);
	const result = await screen_pixel(140, 100);
	expect(await mask_value(page, 80, 50), 'mask hidden under stroke').toBe(0);
	expect(await mask_value(page, 80, 10), 'mask visible away from stroke').toBe(255);
	expect(preview, 'preview equals result').toEqual(result);
	expect(result, 'stroke hides layer').not.toEqual(visible);
	expect(report.errors).toEqual([]);

	//white stroke shows again
	await page.evaluate(() => window.AppConfig.COLOR = '#ffffff');
	await stroke(100);
	expect(await mask_value(page, 80, 50), 'mask visible again').toBe(255);

	//with selection only selected part of mask changes
	await page.evaluate(() => window.AppConfig.COLOR = '#000000');
	await select_rect(page, { x: 130, y: 60, width: 20, height: 100 });
	await stroke(110);
	expect(await mask_value(page, 80, 60), 'inside selection').toBe(0);
	expect(await mask_value(page, 60, 60), 'outside selection').toBe(255);
	expect(await mask_value(page, 100, 60), 'outside selection').toBe(255);
	expect(report.errors).toEqual([]);
});

const EFFECTS = [
	//CSS filter: applied to mask pixels, not added as layer filter
	{ target: 'effects/common/invert.invert', exact_invert: true },
	//worker filter
	{ target: 'effects/mosaic.mosaic' },
	//convert_layer_to_canvas
	{ target: 'effects/vignette.vignette', reveal_all: true }, //darkens corners
];

for (const effect of EFFECTS) {
	test('effect on mask: ' + effect.target, async ({ page }) => {
		const report = await setup(page);
		if (effect.reveal_all) {
			await run_target(page, 'layer/mask.add');
		}
		else {
			await add_rect_mask(page);
		}
		const before = await h.wait_idle(page);
		await save(page, 'link_before', 'link');
		await save(page, 'mask_before', 'mask');

		const after = await run_target(page, effect.target);
		expect(report.errors).toEqual([]);
		expect(await h.get_alert_errors(page)).toEqual([]);
		await save(page, 'link_after', 'link');
		await save(page, 'mask_after', 'mask');
		expect(await compare(page, 'link_before', 'link_after'), 'layer pixels unchanged').toEqual({ different: 0, max: 0 });
		expect(after.document.layers[1].filters, 'no layer filter').toBe('[]');
		if (effect.exact_invert) {
			expect(await compare(page, 'mask_before', 'mask_after', { channel: 3, invert: true })).toEqual({ different: 0, max: 0 });
		}
		else {
			expect((await compare(page, 'mask_before', 'mask_after', { channel: 3 })).different, 'mask changed').toBeGreaterThan(0);
		}
		await h.check_undo_redo(page, before, after);
	});
}

test('effect on mask respects selection', async ({ page }) => {
	const report = await setup(page);
	await run_target(page, 'layer/mask.add');
	await select_rect(page);
	await run_target(page, 'effects/common/invert.invert');
	expect(await mask_value(page, LAYER_RECT.x, LAYER_RECT.y)).toBe(0);
	expect(await mask_value(page, LAYER_RECT.x - 1, LAYER_RECT.y)).toBe(255);
	expect(report.errors).toEqual([]);
});

test('geometry changes transform mask: flip, resize, trim, crop', async ({ page }) => {
	const report = await setup(page);
	await add_rect_mask(page);
	//edit pixels: geometry is the same
	await page.evaluate(() => window.Layers.set_mask_edit(window.AppConfig.layer.id, false));

	//flip: mask flipped with pixels
	let before = await h.wait_idle(page);
	let after = await run_target(page, 'image/flip.horizontal');
	const flipped_x = 160 - LAYER_RECT.x - LAYER_RECT.width;
	expect(await mask_value(page, flipped_x, LAYER_RECT.y)).toBe(255);
	expect(await mask_value(page, flipped_x - 1, LAYER_RECT.y)).toBe(0);
	expect(await mask_value(page, flipped_x + LAYER_RECT.width, LAYER_RECT.y)).toBe(0);
	await h.check_undo_redo(page, before, after);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//flip while mask is edited flips both too
	await page.evaluate(() => window.Layers.set_mask_edit(window.AppConfig.layer.id, true));
	await save(page, 'link_before', 'link');
	await run_target(page, 'image/flip.horizontal');
	expect(await mask_value(page, flipped_x, LAYER_RECT.y)).toBe(255);
	await save(page, 'link_after', 'link');
	expect((await compare(page, 'link_before', 'link_after')).different, 'pixels flipped').toBeGreaterThan(0);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//resize layer to half: mask too
	before = await h.wait_idle(page);
	await page.evaluate(async () => {
		var module = window.Layers.Base_gui.modules['image/resize'];
		await module.do_resize({ width: 80, height: 60, mode: 'Basic', layers: 'Active' });
	});
	after = await h.wait_idle(page);
	expect(after.document.layers[1].width).toBe(80);
	expect(after.document.layers[1].mask).toMatch(/^80,60,true,/);
	expect(await mask_value(page, LAYER_RECT.x / 2 + 1, LAYER_RECT.y / 2 + 1)).toBe(255);
	expect(await mask_value(page, LAYER_RECT.x / 2 - 2, LAYER_RECT.y / 2 + 1)).toBe(0);
	await h.check_undo_redo(page, before, after);

	expect(report.errors).toEqual([]);
});

test('JSON save and open keeps mask', async ({ page }) => {
	const report = await setup(page);
	await add_rect_mask(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	const state = await h.wait_idle(page);
	await save(page, 'doc_before', 'document');

	await page.evaluate(async () => {
		var save = window.Layers.Base_gui.modules['file/save'];
		var open = window.Layers.Base_gui.modules['file/open'];
		var json = save.export_as_json();
		await open.load_json(json);
	});
	const loaded = await h.wait_idle(page);
	await save(page, 'doc_after', 'document');
	expect(await compare(page, 'doc_before', 'doc_after')).toEqual({ different: 0, max: 0 });
	expect(loaded.document.layers.map((layer) => layer.mask)).toEqual(state.document.layers.map((layer) => layer.mask));
	expect(report.errors).toEqual([]);
});

test('duplicate keeps mask, merge down applies it, render cache matches', async ({ page }) => {
	const report = await setup(page);
	await add_rect_mask(page);
	await save(page, 'doc_masked', 'document');

	//render cache: active layer below masked layer
	const cached_equals_direct = () => page.evaluate(() => {
		var layers = window.Layers;
		var canvas = document.getElementById('canvas_minipaint');
		var read = () => {
			window.AppConfig.need_render = true;
			layers.render(true);
			return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
		};
		layers.invalidate_render_cache();
		var cached = read();
		layers.render_cache_enabled = false;
		var direct = read();
		layers.render_cache_enabled = true;
		var max = 0;
		for (var i = 0; i < cached.length; i++) max = Math.max(max, Math.abs(cached[i] - direct[i]));
		return max;
	});

	const before = await h.wait_idle(page);
	const after = await run_target(page, 'layer/duplicate.duplicate');
	expect(after.document.layers.length).toBe(3);
	expect(after.document.layers[2].mask).toBe(after.document.layers[1].mask);
	await h.check_undo_redo(page, before, after);
	expect(await cached_equals_direct()).toBeLessThanOrEqual(2);
	await page.evaluate(() => window.Layers.select(window.AppConfig.layers[0].id));
	await h.wait_idle(page);
	expect(await cached_equals_direct()).toBeLessThanOrEqual(2);
	await page.evaluate(() => window.State.undo_action()); //select
	await page.evaluate(() => window.State.undo_action()); //duplicate
	await h.wait_idle(page);

	const merged = await run_target(page, 'layer/merge.merge');
	expect(merged.document.layers.length).toBe(1);
	expect(merged.document.layers[0].mask).toBe(null);
	await save(page, 'doc_merged', 'document');
	expect(await compare(page, 'doc_masked', 'doc_merged', { tolerance: 1 })).toMatchObject({ different: 0 });
	expect(report.errors).toEqual([]);
});

test('layer via copy and cut: pixels hidden by mask are not copied, also while mask is edited', async ({ page }) => {
	const report = await setup(page);
	await add_rect_mask(page);
	expect(await page.evaluate(() => window.Layers.is_mask_edit())).toBe(true);
	await save(page, 'link', 'link');
	//selection is larger than visible part of layer (RECT), in layer pixels at 20, 10
	const SELECTION = { x: 80, y: 60, width: 100, height: 90 };
	const OFFSET = { x: SELECTION.x - 60, y: SELECTION.y - 50 };

	//expected: original pixels in selection, transparent outside of mask
	const check = (name) => page.evaluate(({ name, OFFSET, LAYER_RECT }) => {
		var original = window.__saved.link;
		var copy = window.__saved[name];
		var result = { hidden_in_original: 0, different: 0 };
		for (var y = 0; y < copy.height; y++) {
			for (var x = 0; x < copy.width; x++) {
				var lx = x + OFFSET.x;
				var ly = y + OFFSET.y;
				var i = (ly * original.width + lx) * 4;
				var j = (y * copy.width + x) * 4;
				var visible = lx >= LAYER_RECT.x && lx < LAYER_RECT.x + LAYER_RECT.width
					&& ly >= LAYER_RECT.y && ly < LAYER_RECT.y + LAYER_RECT.height;
				if (!visible) {
					if (original.data[i + 3] > 0) result.hidden_in_original++;
					if (copy.data[j + 3] != 0) result.different++;
					continue;
				}
				for (var c = 0; c < 4; c++) {
					if (Math.abs(original.data[i + c] - copy.data[j + c]) > 1) {
						result.different++;
						break;
					}
				}
			}
		}
		return result;
	}, { name, OFFSET, LAYER_RECT });

	for (const [target, name] of [['layer/duplicate.via_copy', 'Layer via Copy'], ['layer/duplicate.via_cut', 'Layer via Cut']]) {
		await select_rect(page, SELECTION);
		const before = await h.wait_idle(page);
		const after = await run_target(page, target);
		expect(after.document.layers.length, name).toBe(3);
		await save(page, 'copy', 'link');
		const result = await check('copy');
		expect(result.hidden_in_original, 'test needs hidden pixels').toBeGreaterThan(0);
		expect(result.different, name).toBe(0);
		await h.check_undo_redo(page, before, after);
		await page.evaluate(() => window.State.undo_action());
		await h.wait_idle(page);
	}
	expect(report.errors).toEqual([]);
});
