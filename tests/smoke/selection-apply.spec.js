/*
 * Tools and effects respect pixel selection: pixels outside of selection must not change.
 * Effects: every effect menu target (and other pixel changing modules) with rectangle selection, document pixels
 * outside of selection compared exactly. Painting tools: drag from inside to outside of selection, whole document
 * compared exactly outside of selection, also during the stroke (live preview), then undo/redo.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//selection in document coordinates; top test layer is at 60, 50, size 160x120
const RECT = { x: 100, y: 80, width: 60, height: 50 };

//modules that change active layer pixels, besides effects/*
const PIXEL_TARGETS = [
	'image/auto_adjust.auto_adjust',
	'image/decrease_colors.decrease_colors',
	'tools/color_zoom.color_zoom',
	'tools/replace_color.replace_color',
	'tools/restore_alpha.restore_alpha',
	'tools/content_fill.content_fill',
];
//effects that change only edges or transparent pixels: selection over edge of top layer circle
const EDGE_RECT = { x: 170, y: 85, width: 50, height: 50 };
const TARGET_RECTS = {
	'effects/common/shadow.shadow': EDGE_RECT,
	'tools/restore_alpha.restore_alpha': EDGE_RECT,
	'tools/content_fill.content_fill': EDGE_RECT,
	'effects/vignette.vignette': { x: 100, y: 140, width: 80, height: 30 }, //darkens far from layer center
};
const SKIP_TARGETS = {
	'effects/browser.browser': 'opens list of effects, each is tested separately',
	'effects/borders.borders': 'layer filter drawn around layer, not pixel change',
};

/**
 * saves pixels of active layer (layer = true) or of whole document, to compare later
 */
async function save_pixels(page, name, layer) {
	await page.evaluate(({ name, layer }) => {
		window.__pixels = window.__pixels || {};
		var config = window.AppConfig;
		var canvas = document.createElement('canvas');
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (layer) {
			canvas.width = config.layer.width_original;
			canvas.height = config.layer.height_original;
			ctx.drawImage(config.layer.link, 0, 0);
		}
		else {
			canvas.width = config.WIDTH;
			canvas.height = config.HEIGHT;
			window.Layers.convert_layers_to_canvas(ctx, null, false);
		}
		window.__pixels[name] = { width: canvas.width, height: canvas.height,
			data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
	}, { name, layer });
}

/**
 * compares saved pixels: returns count of changed pixels outside and inside of rect
 */
async function compare_pixels(page, a, b, rect) {
	return page.evaluate(({ a, b, rect }) => {
		a = window.__pixels[a];
		b = window.__pixels[b];
		if (a.width != b.width || a.height != b.height) return { size: true };
		var result = { outside: 0, inside: 0 };
		for (var y = 0; y < a.height; y++) {
			for (var x = 0; x < a.width; x++) {
				var i = (y * a.width + x) * 4;
				if (a.data[i] == b.data[i] && a.data[i + 1] == b.data[i + 1] && a.data[i + 2] == b.data[i + 2]
					&& a.data[i + 3] == b.data[i + 3]) continue;
				var inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
				result[inside ? 'inside' : 'outside']++;
			}
		}
		return result;
	}, { a, b, rect });
}

/**
 * makes image layers canvas backed: first edit of layer loaded from <img> converts it to canvas, which can change
 * semi transparent pixels by 1 level (premultiplied alpha), also outside of selection
 */
async function use_canvas_layers(page) {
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
}

async function select_rect(page, rect = RECT) {
	await page.evaluate((r) => window.Selection.select_rect(r.x, r.y, r.width, r.height), rect);
	return h.wait_idle(page);
}

//effects

const targets = h.get_menu_targets()
	.filter((item) => item.target.startsWith('effects/') || PIXEL_TARGETS.includes(item.target));

test('effect targets found', () => {
	expect(targets.length).toBeGreaterThan(30);
	for (var target of PIXEL_TARGETS) {
		expect(targets.some((item) => item.target == target), target).toBe(true);
	}
});

for (const item of targets) {
	const run = SKIP_TARGETS[item.target] ? test.skip : test;

	run('effect in selection: ' + item.path + ' [' + item.target + ']', async ({ page }) => {
		const report = await h.open_app(page);
		await h.add_test_layers(page);
	await use_canvas_layers(page);
		await use_canvas_layers(page);
		const rect = TARGET_RECTS[item.target] || RECT;
		const before = await select_rect(page, rect);
		await save_pixels(page, 'before', false);
		const filters = await page.evaluate(() => (window.AppConfig.layer.filters || []).length);

		await page.evaluate((item) => {
			window.Layers.Base_gui.GUI_menu.emit('select_target', item.target, {
				target: item.target,
				parameter: item.parameter,
			});
		}, item);
		await h.confirm_popups(page);
		const after = await h.wait_idle(page);
		expect(report.errors, 'JS errors').toEqual([]);

		await save_pixels(page, 'after', false);
		const diff = await compare_pixels(page, 'before', 'after', rect);
		expect(diff.outside, 'changed pixels outside of selection').toBe(0);
		expect(diff.inside, 'effect changed something').toBeGreaterThan(0);
		//layer filters can not be limited to selection, so effect must be applied to pixels
		expect(await page.evaluate(() => (window.AppConfig.layer.filters || []).length), 'layer filters').toBe(filters);
		expect(after.document.selection, 'selection stays').toBe(before.document.selection);

		await h.check_undo_redo(page, before, after);
		expect(report.errors, 'JS errors after undo/redo').toEqual([]);
	});
}

//painting tools

const TOOLS = ['brush', 'pencil', 'erase', 'fill', 'gradient', 'clone', 'blur', 'sharpen', 'desaturate',
	'bulge_pinch', 'magic_erase', 'remove', 'heal', 'smudge', 'dodge_burn'];

for (const name of TOOLS) {
	test('tool in selection: ' + name, async ({ page }) => {
		const report = await h.open_app(page);
		await h.add_test_layers(page);
	await use_canvas_layers(page);
		await use_canvas_layers(page);
		await page.evaluate((name) => window.Layers.Base_gui.GUI_tools.activate_tool(name), name);
		const before = await select_rect(page);
		await save_pixels(page, 'before', false);

		const box = await page.locator('#canvas_minipaint').boundingBox();
		const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
		const point = (x, y) => [box.x + x * zoom, box.y + y * zoom];
		if (name == 'clone') {
			//source
			await page.mouse.click(...point(80, 60), { button: 'right' });
		}
		await page.mouse.move(...point(110, 100));
		await page.mouse.down();
		for (let i = 1; i <= 10; i++) {
			await page.mouse.move(...point(110 + i * 9, 100 + i * 4));
		}

		//live preview during stroke
		await save_pixels(page, 'stroke', false);
		const during = await compare_pixels(page, 'before', 'stroke', RECT);
		expect(during.outside, 'changed pixels outside of selection during stroke').toBe(0);

		await page.mouse.up();
		await h.confirm_popups(page);
		const after = await h.wait_idle(page);
		expect(report.errors, 'JS errors').toEqual([]);
		expect(await h.get_alert_errors(page), 'error notifications').toEqual([]);

		await save_pixels(page, 'after', false);
		const diff = await compare_pixels(page, 'before', 'after', RECT);
		expect(diff.outside, 'changed pixels outside of selection').toBe(0);
		expect(diff.inside, 'tool changed something').toBeGreaterThan(0);
		expect(after.history - before.history, 'one history step').toBe(1);

		await h.check_undo_redo(page, before, after);
		expect(report.errors, 'JS errors after undo/redo').toEqual([]);
	});
}

test('brush strokes in selection: painted into active image layer, or new image layer', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await use_canvas_layers(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	await select_rect(page);
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const stroke = async (x, y) => {
		await page.mouse.move(box.x + x * zoom, box.y + y * zoom);
		await page.mouse.down();
		await page.mouse.move(box.x + (x + 30) * zoom, box.y + (y + 10) * zoom, { steps: 5 });
		await page.mouse.up();
		return h.wait_idle(page);
	};
	const layers = (state) => state.document.layers.map((layer) => layer.type);

	//active layer is image: strokes go into it
	const first = await stroke(110, 90);
	expect(layers(first)).toEqual(['image', 'image']);
	const second = await stroke(115, 110);
	expect(layers(second)).toEqual(['image', 'image']);
	expect(second.history - first.history).toBe(1);

	//active layer is vector: stroke becomes new image layer, next stroke goes into it
	await page.evaluate(() => window.Selection.deselect());
	await stroke(20, 200);
	const vector = await page.evaluate(() => window.AppConfig.layer.type);
	expect(vector).toBe('brush');
	await select_rect(page);
	const third = await stroke(120, 95);
	expect(layers(third)).toEqual(['image', 'image', 'brush', 'image']);
	const fourth = await stroke(110, 105);
	expect(layers(fourth)).toEqual(['image', 'image', 'brush', 'image']);
	const bounds = await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		return { x: layer.x, y: layer.y, width: layer.width, height: layer.height };
	});
	expect(bounds).toEqual(RECT);
	expect(report.errors).toEqual([]);
});

test('changes through soft selection on scaled and rotated layer', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await use_canvas_layers(page);
	await page.evaluate(async () => {
		var layer = window.AppConfig.layer;
		layer.width = 200;
		layer.height = 90;
		layer.rotate = 20;
		window.Selection.select_rect(80, 60, 120, 80);
		await window.Selection.feather(10);
	});
	const before = await h.wait_idle(page);

	const result = await page.evaluate(async () => {
		var layer = window.AppConfig.layer;
		var width = layer.width_original, height = layer.height_original;
		function read(source) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			ctx.drawImage(source, 0, 0);
			return ctx.getImageData(0, 0, width, height).data;
		}
		var old = read(layer.link);
		var mask = read(window.Selection.get_layer_mask(layer));

		var red = document.createElement('canvas');
		red.width = width;
		red.height = height;
		var ctx = red.getContext('2d');
		ctx.fillStyle = 'rgba(255, 0, 0, 0.8)';
		ctx.fillRect(0, 0, width, height);
		await window.Layers.update_layer_image(red, layer.id);
		var result = read(window.AppConfig.layer.link);

		//premultiplied: result = old * (1 - m) + new * m
		var max_error = 0, outside_changed = 0, partial = 0;
		for (var i = 0; i < result.length; i += 4) {
			var m = mask[i + 3] / 255;
			if (m > 0 && m < 1) partial++;
			var new_alpha = 204;
			var expected_alpha = old[i + 3] * (1 - m) + new_alpha * m;
			var expected = [0, 1, 2].map((c) => (old[i + c] * old[i + 3] * (1 - m) + (c == 0 ? 255 : 0) * new_alpha * m) / 255);
			if (m == 0) {
				if (result[i] != old[i] || result[i + 1] != old[i + 1] || result[i + 2] != old[i + 2] || result[i + 3] != old[i + 3])
					outside_changed++;
				continue;
			}
			max_error = Math.max(max_error, Math.abs(result[i + 3] - expected_alpha));
			for (var c = 0; c < 3; c++) {
				max_error = Math.max(max_error, Math.abs(result[i + c] * result[i + 3] / 255 - expected[c]));
			}
		}
		return { max_error, outside_changed, partial };
	});
	expect(result.partial, 'feathered selection has soft edge').toBeGreaterThan(100);
	expect(result.outside_changed).toBe(0);
	expect(result.max_error).toBeLessThanOrEqual(3);

	const after = await h.wait_idle(page);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('geometry changes ignore selection', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await use_canvas_layers(page);
	await select_rect(page);
	await save_pixels(page, 'before', true);
	await page.evaluate(() => window.Layers.Base_gui.modules['image/flip'].vertical());
	await h.wait_idle(page);
	await save_pixels(page, 'after', true);
	const diff = await compare_pixels(page, 'before', 'after',
		{ x: RECT.x - 60, y: RECT.y - 50, width: RECT.width, height: RECT.height });
	expect(diff.outside).toBeGreaterThan(1000);
	expect(report.errors).toEqual([]);
});
