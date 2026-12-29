/*
 * Blend modes that canvas does not have (CUSTOM_BLEND_MODES): layer, group, clip group and layer with style against
 * per-pixel reference with half transparent pixels, screen with render cache, merge, composition dialog.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const clamp = (value) => Math.min(1, Math.max(0, value));
const burn = (b, s) => b >= 1 ? 1 : (s <= 0 ? 0 : clamp(1 - (1 - b) / s));
const dodge = (b, s) => b <= 0 ? 0 : (s >= 1 ? 1 : clamp(b / (1 - s)));

//b - color below, s - color of layer
const MODES = {
	'linear-burn': (b, s) => clamp(b + s - 1),
	'vivid-light': (b, s) => s <= 0.5 ? burn(b, 2 * s) : dodge(b, 2 * s - 1),
	'linear-light': (b, s) => clamp(b + 2 * s - 1),
	'pin-light': (b, s) => s <= 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1),
	'hard-mix': (b, s) => Math.round((b + s) * 255) >= 255 ? 1 : 0,
	'subtract': (b, s) => clamp(b - s),
	'divide': (b, s) => s <= 0 ? 1 : clamp(b / s),
};

//modes of canvas, clipped layers do not use them directly
const ALL_MODES = {
	...MODES,
	'source-over': (b, s) => s,
	'multiply': (b, s) => b * s,
	'screen': (b, s) => b + s - b * s,
	'lighten': (b, s) => Math.max(b, s),
	'difference': (b, s) => Math.abs(b - s),
};

//grid of cells: every color below with every color of layer
const BELOW = [[0, 0, 0, 255], [255, 255, 255, 255], [100, 180, 30, 255], [128, 64, 220, 255], [204, 102, 51, 128], [0, 0, 0, 0]];
const LAYER = [[0, 0, 0, 255], [255, 255, 255, 255], [155, 75, 225, 255], [60, 128, 200, 255], [102, 204, 153, 128], [0, 0, 0, 0]];
const CELL = 20;

/** Porter-Duff "over" with blended color where both have pixels, returns colors multiplied by alpha, 0-255 */
function get_expected(below, layer, opacity, blend, is_clipped) {
	const ab = below[3] / 255;
	const as = layer[3] / 255 * opacity;
	if (is_clipped) {
		return [...[0, 1, 2].map((c) => below[3] * ((1 - as) * below[c] / 255 + as * blend(below[c] / 255, layer[c] / 255))), below[3]];
	}
	const color = [0, 1, 2].map((c) => {
		const b = below[c] / 255;
		const s = layer[c] / 255;
		return 255 * ((1 - as) * ab * b + (1 - ab) * as * s + as * ab * blend(b, s));
	});
	return [...color, 255 * (ab + as - ab * as)];
}

async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async ({ BELOW, LAYER, CELL }) => {
		var size = BELOW.length * CELL;
		var make = (get_color) => {
			var canvas = document.createElement('canvas');
			canvas.width = canvas.height = size;
			var ctx = canvas.getContext('2d');
			var image = ctx.createImageData(size, size);
			for (var y = 0; y < size; y++) {
				for (var x = 0; x < size; x++) {
					image.data.set(get_color(Math.floor(x / CELL), Math.floor(y / CELL)), (y * size + x) * 4);
				}
			}
			ctx.putImageData(image, 0, 0);
			return canvas;
		};
		var layers = window.Layers;
		window.AppConfig.WIDTH = window.AppConfig.HEIGHT = size;
		layers.Base_gui.prepare_canvas();
		window.__insert = (settings, image) => layers.insert({ type: 'image', x: 0, y: 0, width: size, height: size,
			data: image == 'below' ? make((x) => BELOW[x]) : make((x, y) => LAYER[y]), ...settings }, false);
		window.__find = (id) => window.AppConfig.layers.find((layer) => layer.id == id);
		//center of every cell
		window.__cells = () => {
			var canvas = document.createElement('canvas');
			canvas.width = canvas.height = size;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			layers.convert_layers_to_canvas(ctx, null, false);
			return LAYER.map((_, y) => BELOW.map((_, x) =>
				[...ctx.getImageData(x * CELL + CELL / 2, y * CELL + CELL / 2, 1, 1).data]));
		};
		await window.__insert({ id: 50, name: 'Below' }, 'below');
		await window.__insert({ id: 51, name: 'Layer' });
		for (var layer of window.AppConfig.layers.slice()) {
			if (layer.id != 50 && layer.id != 51) {
				layer.visible = false;
			}
		}
	}, { BELOW, LAYER, CELL });
	await h.wait_idle(page);
	return report;
}

function check(cells, mode, opacity, name, is_clipped = false) {
	let max = 0;
	let info = '';
	cells.forEach((row, y) => row.forEach((color, x) => {
		const expected = get_expected(BELOW[x], LAYER[y], opacity, ALL_MODES[mode], is_clipped);
		const actual = [...color.slice(0, 3).map((value) => value * color[3] / 255), color[3]];
		const difference = Math.max(...actual.map((value, c) => Math.abs(value - expected[c])));
		if (difference > max) {
			max = difference;
			info = JSON.stringify({ below: BELOW[x], layer: LAYER[y], actual, expected });
		}
	}));
	expect.soft(max, name + ' ' + mode + ' ' + opacity + ' ' + info).toBeLessThanOrEqual(3);
}

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}

test('layer, group, clip group and layer with style match reference', async ({ page }) => {
	const report = await setup(page);
	const get_cells = (id, mode, opacity) => page.evaluate(({ id, mode, opacity }) => {
		window.__find(id).composition = mode;
		window.__find(id).opacity = opacity * 100;
		return window.__cells();
	}, { id, mode, opacity });

	for (const mode in MODES) {
		for (const opacity of [1, 0.4]) {
			check(await get_cells(51, mode, opacity), mode, opacity, 'layer');
		}
	}

	//opaque overlay of other color would hide everything, transparent one changes nothing
	await page.evaluate(() => {
		window.__find(51).styles = { color_overlay: { color: '#ff0000', opacity: 0 } };
	});
	for (const mode in MODES) {
		check(await get_cells(51, mode, 0.4), mode, 0.4, 'style');
	}

	//layer clipped to it has the same pixels, so they do not change where it is opaque or transparent
	await page.evaluate(async () => {
		await window.__insert({ id: 52, name: 'Clipped', clipped: true });
	});
	for (const mode in MODES) {
		check(await get_cells(51, mode, 0.4), mode, 0.4, 'clip group with style');
	}
	await page.evaluate(() => {
		window.__find(51).styles = null;
	});
	for (const mode in MODES) {
		check(await get_cells(51, mode, 0.4), mode, 0.4, 'clip group');
	}

	//clipped layer has blend mode too: like group of both layers, alpha of the bottom one does not change
	await page.evaluate(() => {
		window.__find(51).clipped = true;
		window.__find(52).visible = false;
	});
	for (const mode in ALL_MODES) {
		for (const opacity of [1, 0.4]) {
			check(await get_cells(51, mode, opacity), mode, opacity, 'clipped', true);
		}
	}
	await page.evaluate(() => {
		window.__find(51).clipped = false;
	});

	await page.evaluate(async () => {
		window.__find(52).visible = false;
		await window.Layers.insert({ id: 60, name: 'Group', type: 'group', composition: 'source-over', color: null,
			x: null, y: null, width: null, height: null, rotate: null, parent_id: 0 }, false);
		window.__find(51).parent_id = 60;
		window.__find(51).composition = 'source-over';
		window.__find(51).opacity = 100;
	});
	for (const mode in MODES) {
		check(await get_cells(60, mode, 0.4), mode, 0.4, 'group');
	}
	await finish(page, report);
});

test('screen with render cache equals direct rendering', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(async (modes) => {
		var layers = window.Layers;
		await window.__insert({ id: 53, name: 'Top', x: 30, y: 20, opacity: 50 });
		await window.__insert({ id: 54, name: 'Top 2', x: -30, y: 10, opacity: 50 });
		var result = {};
		var frame = async (enabled) => {
			layers.renderer.render_cache_enabled = enabled;
			layers.invalidate_render_cache();
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			var canvas = document.getElementById('canvas_minipaint');
			return [canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data, layers.renderer.render_cache != null];
		};
		//mode of layer that is below active, active, above active
		for (var active of [50, 51, 53]) {
			await layers.select(active);
			for (var mode of modes) {
				window.__find(51).composition = mode;
				var [cached, used] = await frame(true);
				var [direct] = await frame(false);
				var max = 0;
				for (var i = 0; i < cached.length; i++) {
					max = Math.max(max, Math.abs(cached[i] - direct[i]));
				}
				result[active + ' ' + mode] = [used, max <= 5 ? 'same' : max];
			}
		}
		return result;
	}, Object.keys(MODES));
	for (const name in result) {
		expect.soft(result[name], name).toEqual([true, 'same']);
	}
	await finish(page, report);
});

test('composition dialog, undo, merge', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.select(51));
	const run_target = (target) => page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	const before = await h.wait_idle(page);
	await run_target('layer/composition.composition');
	const select = page.locator('#pop_data_composition');
	await expect(select).toBeVisible();
	const values = await select.locator('option').evaluateAll((options) => options.map((option) => option.value));
	expect(values).toEqual(expect.arrayContaining(Object.keys(MODES)));
	await select.selectOption('divide');
	await page.locator('#popups .popup [data-id="popup_ok"]').click();
	const after = await h.wait_idle(page);
	expect(await page.evaluate(() => window.__find(51).composition)).toBe('divide');
	await h.check_undo_redo(page, before, after);

	await run_target('layer/merge.merge');
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.__find(51) == null)).toBe(true);
	check(await page.evaluate(() => window.__cells()), 'divide', 1, 'merged');
	await finish(page, report);
});
