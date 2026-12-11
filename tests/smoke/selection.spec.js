/*
 * Pixel selection stored as 8-bit mask (core/base-selection-mask.js, libs/selection-mask.js):
 * mask operations against per-pixel reference, outline (marching ants) edges, tool, and image changes
 * through the selection (delete, copy to new layer) with undo/redo.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

test('mask operations match per-pixel reference', async ({ page }) => {
	const report = await h.open_app(page);

	const result = await page.evaluate(() => {
		var M = window.Selection.Mask;
		var W = 61, H = 47;
		var seed = 12345;
		function random() {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed / 0x7fffffff;
		}
		function random_mask(x, y, w, h) {
			var mask = M.create_mask(x, y, w, h);
			for (var i = 0; i < mask.data.length; i++) {
				var r = random();
				mask.data[i] = r < 0.4 ? 0 : (r < 0.7 ? 255 : Math.floor(random() * 256));
			}
			return mask;
		}
		function grid(mask) {
			var result = [];
			for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) result.push(M.get_value(mask, x, y));
			return result;
		}
		function trimmed(mask) {
			//empty is null, otherwise bounds touch non zero values on every side
			if (mask == null) return true;
			var d = mask.data, w = mask.width, h = mask.height;
			var row = (y) => d.subarray(y * w, y * w + w).some((v) => v);
			var col = (x) => { for (var y = 0; y < h; y++) if (d[y * w + x]) return true; return false; };
			return row(0) && row(h - 1) && col(0) && col(w - 1);
		}

		var errors = [];
		for (var round = 0; round < 20; round++) {
			var a = random_mask(Math.floor(random() * 30), Math.floor(random() * 20), 5 + Math.floor(random() * 30), 5 + Math.floor(random() * 25));
			var b = random_mask(Math.floor(random() * 30), Math.floor(random() * 20), 5 + Math.floor(random() * 30), 5 + Math.floor(random() * 25));
			var ga = grid(a), gb = grid(b);
			var cases = {
				replace: [M.combine(a, b, 'replace'), gb],
				add: [M.combine(a, b, 'add'), ga.map((v, i) => Math.max(v, gb[i]))],
				subtract: [M.combine(a, b, 'subtract'), ga.map((v, i) => Math.round(v * (255 - gb[i]) / 255))],
				intersect: [M.combine(a, b, 'intersect'), ga.map((v, i) => Math.min(v, gb[i]))],
				invert: [M.invert(a, W, H), ga.map((v) => 255 - v)],
			};
			for (var name in cases) {
				var [mask, expected] = cases[name];
				if (JSON.stringify(grid(mask)) != JSON.stringify(expected)) errors.push(round + ' ' + name + ': values');
				if (!trimmed(mask)) errors.push(round + ' ' + name + ': not trimmed');
			}

			//outline: set of unit pixel edges must equal edges between inside (>= threshold) and outside
			var inside = (x, y) => M.get_value(a, x, y) >= M.OUTLINE_THRESHOLD;
			var expected_edges = new Set();
			for (var y = -1; y <= H; y++) {
				for (var x = -1; x <= W; x++) {
					if (inside(x, y) != inside(x + 1, y)) expected_edges.add('v' + (x + 1) + ',' + y);
					if (inside(x, y) != inside(x, y + 1)) expected_edges.add('h' + x + ',' + (y + 1));
				}
			}
			var edges = new Set();
			var segments = M.get_outline_segments(a);
			for (var i = 0; i < segments.length; i += 4) {
				var [x1, y1, x2, y2] = segments.slice(i, i + 4);
				if (y1 == y2) for (var x = x1; x < x2; x++) edges.add('h' + x + ',' + y1);
				else for (var y = y1; y < y2; y++) edges.add('v' + x1 + ',' + y);
			}
			if (JSON.stringify([...edges].sort()) != JSON.stringify([...expected_edges].sort())) {
				errors.push(round + ' outline');
			}
		}

		//rectangle: clipped, 4 merged segments
		var rect = M.from_rect(50, 40, -30, 100, 100, 100);
		var rect_info = [rect.x, rect.y, rect.width, rect.height, M.get_outline_segments(rect).length / 4, M.is_rect(rect)];

		return { errors, rect_info, empty: [M.from_rect(10, 10, 0, 5, 100, 100), M.combine(rect, rect, 'subtract')] };
	});

	expect(result.errors).toEqual([]);
	expect(result.rect_info).toEqual([20, 40, 30, 60, 4, true]);
	expect(result.empty).toEqual([null, null]);
	expect(report.errors).toEqual([]);
});

test('rectangle tool, marching ants, select all, invert, deselect', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const start = await h.wait_idle(page);

	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('selection'));
	await h.wait_idle(page);

	//drag from document point (100, 80) to (150, 120)
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	await page.mouse.move(box.x + 100 * zoom, box.y + 80 * zoom);
	await page.mouse.down();
	await page.mouse.move(box.x + 130 * zoom, box.y + 100 * zoom, { steps: 3 });
	await page.mouse.move(box.x + 150 * zoom, box.y + 120 * zoom, { steps: 3 });
	await page.mouse.up();
	const selected = await h.wait_idle(page);
	expect(selected.document.selection).not.toBeNull();
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 100, y: 80, width: 50, height: 40 });

	//marching ants drawn on own canvas
	const ants_pixels = () => page.evaluate(() => {
		var canvas = document.getElementById('canvas_minipaint_selection');
		var data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
		var count = 0;
		for (var i = 3; i < data.length; i += 4) if (data[i] > 0) count++;
		return count;
	});
	expect(await ants_pixels()).toBeGreaterThan(100);

	//selection stays when tool changes
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 100, y: 80, width: 50, height: 40 });

	//invert, select all, deselect with shortcuts
	await page.locator('#canvas_minipaint').hover();
	await page.keyboard.press('Control+Shift+I');
	await page.waitForTimeout(100);
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 0, y: 0, width: 400, height: 300 });
	expect(await page.evaluate(() => window.Selection.get_value(120, 90))).toBe(0);
	await page.keyboard.press('Control+A');
	await page.waitForTimeout(100);
	expect(await page.evaluate(() => window.Selection.get_value(120, 90))).toBe(255);
	await page.keyboard.press('Control+D');
	const deselected = await h.wait_idle(page);
	expect(deselected.document.selection).toBeNull();
	await page.waitForTimeout(100);
	expect(await ants_pixels()).toBe(0);
	expect(deselected.document.layers).toEqual(start.document.layers); //Ctrl+D did not duplicate layer

	//every step is undoable
	await h.check_undo_redo(page, start, deselected);
	expect(report.errors).toEqual([]);
});

test('delete and copy selected pixels of moved and scaled layers', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);

	await page.evaluate(() => window.Selection.select_rect(100, 80, 50, 40));
	const before = await h.wait_idle(page);

	//copy to new layer
	await page.evaluate(() => window.Layers.Base_gui.modules['layer/new'].new_selection());
	const copied = await h.wait_idle(page);
	const copy = await page.evaluate(() => {
		var config = window.AppConfig;
		var layer = config.layer;
		var source = config.layers.find((item) => item.name == 'Smoke top');
		//copy pixels must equal source layer pixels at same document position
		var a = window.Layers.convert_layer_to_canvas(layer.id, true).getContext('2d').getImageData(0, 0, 50, 40).data;
		var b = window.Layers.convert_layer_to_canvas(source.id, true).getContext('2d').getImageData(100 - source.x, 80 - source.y, 50, 40).data;
		return { x: layer.x, y: layer.y, width: layer.width, height: layer.height, same: a.every((v, i) => v == b[i]) };
	});
	expect(copy).toEqual({ x: 100, y: 80, width: 50, height: 40, same: true });
	expect(copied.document.selection).toBeNull();
	await h.check_undo_redo(page, before, copied);
	await page.evaluate(async () => { await window.State.undo_action(); });
	const restored = await h.wait_idle(page);
	expect(restored.document).toEqual(before.document);

	//delete from scaled layer: top layer at 60,50 is 160x120, shown 2x wider (320x120).
	//selection 100..150 x 80..120 -> layer pixels 20..45 x 30..70
	//(test setup, not undoable)
	await page.evaluate(() => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'Smoke top');
		layer.width = 320;
		window.AppConfig.need_render = true;
	});
	const scaled = await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.modules['edit/selection'].delete());
	const deleted = await h.wait_idle(page);
	const alpha = await page.evaluate(() => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'Smoke top');
		var ctx = window.Layers.convert_layer_to_canvas(layer.id, true).getContext('2d');
		var at = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
		return { inside: [at(20, 30), at(40, 40), at(44, 69), at(30, 60)], outside: [at(19, 29), at(46, 50), at(32, 29), at(32, 70)].map((v) => v > 0) };
	});
	expect(alpha.inside).toEqual([0, 0, 0, 0]);
	expect(alpha.outside).toEqual([true, true, true, true]);
	expect(deleted.document.selection).toEqual(scaled.document.selection); //selection stays
	await h.check_undo_redo(page, scaled, deleted);
	expect(report.errors).toEqual([]);
});

test('color, expand, contract, feather match reference', async ({ page }) => {
	const report = await h.open_app(page);

	const result = await page.evaluate(() => {
		var M = window.Selection.Mask;
		var W = 53, H = 41;
		var seed = 777;
		function random() {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed / 0x7fffffff;
		}
		function grid(mask) {
			var result = [];
			for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) result.push(M.get_value(mask, x, y));
			return result;
		}
		var errors = [];

		for (var round = 0; round < 10; round++) {
			//pixels: few colors in blobs, so contiguous areas exist
			var pixels = new Uint8ClampedArray(W * H * 4);
			var palette = [[255, 0, 0, 255], [250, 10, 5, 255], [0, 0, 255, 255], [0, 0, 0, 0]];
			for (var y = 0; y < H; y++) {
				for (var x = 0; x < W; x++) {
					var c = palette[(Math.floor(x / 7 + random() * 1.5) + Math.floor(y / 5)) % palette.length];
					pixels.set(c, (y * W + x) * 4);
				}
			}
			var color = palette[round % palette.length];
			var tolerance = round % 2 ? 0 : 20;
			var similar = (i) => [0, 1, 2, 3].every((c) => Math.abs(pixels[i * 4 + c] - color[c]) <= tolerance);

			//global
			var expected = [];
			for (var i = 0; i < W * H; i++) expected.push(similar(i) ? 255 : 0);
			if (JSON.stringify(grid(M.from_color(pixels, W, H, color, tolerance, null))) != JSON.stringify(expected)) {
				errors.push(round + ' color global');
			}

			//contiguous: BFS reference from random matching seed
			var start = -1;
			for (var tries = 0; tries < 1000 && start == -1; tries++) {
				var i = Math.floor(random() * W * H);
				if (similar(i)) start = i;
			}
			var filled = new Array(W * H).fill(0);
			var queue = [start];
			filled[start] = 255;
			while (queue.length) {
				var i = queue.shift();
				var x = i % W, y = Math.floor(i / W);
				for (var [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
					var n = ny * W + nx;
					if (nx < 0 || ny < 0 || nx >= W || ny >= H || filled[n] || !similar(n)) continue;
					filled[n] = 255;
					queue.push(n);
				}
			}
			var contiguous = M.from_color(pixels, W, H, color, tolerance, { x: start % W, y: Math.floor(start / W) });
			if (JSON.stringify(grid(contiguous)) != JSON.stringify(filled)) errors.push(round + ' color contiguous');

			//expand / contract against brute force distance
			var base = M.from_color(pixels, W, H, palette[0], 20, null);
			var inside = grid(base).map((v) => v >= M.OUTLINE_THRESHOLD);
			var radius = 1 + (round % 4);
			var distance = (i, to_inside) => {
				var x = i % W, y = Math.floor(i / W), best = Infinity;
				for (var yy = -1; yy <= H; yy++) {
					for (var xx = -1; xx <= W; xx++) {
						var out_of_doc = xx < 0 || yy < 0 || xx >= W || yy >= H;
						if (out_of_doc && to_inside) continue;
						var value = out_of_doc ? false : inside[yy * W + xx];
						if (value == to_inside) best = Math.min(best, Math.hypot(xx - x, yy - y));
					}
				}
				return best;
			};
			var original = grid(base);
			var clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
			var expanded = original.map((v, i) => Math.max(v, clamp((radius + 1 - distance(i, true)) * 255)));
			var contracted = original.map((v, i) => v == 0 ? 0 : Math.min(v, clamp((distance(i, false) - radius) * 255)));
			if (JSON.stringify(grid(M.expand(base, radius, W, H))) != JSON.stringify(expanded)) errors.push(round + ' expand');
			if (JSON.stringify(grid(M.contract(base, radius, W, H))) != JSON.stringify(contracted)) errors.push(round + ' contract');
		}

		//feather: soft symmetric edge, center stays selected, total amount kept (away from document edges)
		var rect = M.from_rect(30, 30, 40, 40, 100, 100);
		var soft = M.feather(rect, 8, 100, 100);
		var sum = (mask) => mask.data.reduce((a, b) => a + b, 0);
		var feather = {
			center: M.get_value(soft, 50, 50),
			edge: M.get_value(soft, 30, 50),
			outside: M.get_value(soft, 29, 50) > 0 && M.get_value(soft, 29, 50) < 128,
			far: M.get_value(soft, 17, 50), //blur reaches 3 box radii = 12 px
			kept: Math.abs(sum(soft) - sum(rect)) / sum(rect) < 0.01,
		};
		return { errors, feather };
	});

	expect(result.errors).toEqual([]);
	expect(result.feather.center).toBe(255);
	expect(result.feather.edge).toBeGreaterThan(100);
	expect(result.feather.edge).toBeLessThan(160);
	expect(result.feather.outside).toBe(true);
	expect(result.feather.far).toBe(0);
	expect(result.feather.kept).toBe(true);
	expect(report.errors).toEqual([]);
});

/**
 * drags mouse between document points, with optional modifier keys held
 */
async function drag(page, points, modifiers = []) {
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const at = (p) => [box.x + p[0] * zoom, box.y + p[1] * zoom];
	for (const key of modifiers) await page.keyboard.down(key);
	await page.mouse.move(...at(points[0]));
	await page.mouse.down();
	for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 3 });
	await page.mouse.up();
	for (const key of modifiers) await page.keyboard.up(key);
	return h.wait_idle(page);
}

async function click(page, point) {
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	await page.mouse.click(box.x + point[0] * zoom, box.y + point[1] * zoom);
}

function set_attribute(page, tool, key, value) {
	return page.evaluate(([tool, key, value]) => {
		var item = window.AppConfig.TOOLS.find((t) => t.name == tool);
		if (typeof item.attributes[key] == 'object') item.attributes[key].value = value;
		else item.attributes[key] = value;
	}, [tool, key, value]);
}

const value_at = (page, x, y) => page.evaluate(([x, y]) => window.Selection.get_value(x, y), [x, y]);

test('ellipse, modes with modifier keys, lasso, polygonal lasso', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const start = await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('selection'));

	//ellipse 100..200 x 50..150
	await set_attribute(page, 'selection', 'shape', 'Ellipse');
	await drag(page, [[100, 50], [150, 100], [200, 150]]);
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 100, y: 50, width: 100, height: 100 });
	expect(await value_at(page, 150, 100)).toBe(255);
	expect(await value_at(page, 102, 52)).toBe(0); //corner of bounds is outside of ellipse

	//Shift adds rectangle, Alt subtracts, Shift+Alt intersects
	await set_attribute(page, 'selection', 'shape', 'Rectangle');
	await drag(page, [[250, 20], [300, 60]], ['Shift']);
	expect(await value_at(page, 260, 30)).toBe(255);
	expect(await value_at(page, 150, 100)).toBe(255);
	await drag(page, [[140, 90], [160, 110]], ['Alt']);
	expect(await value_at(page, 150, 100)).toBe(0);
	expect(await value_at(page, 130, 100)).toBe(255);
	await drag(page, [[0, 0], [140, 300]], ['Shift', 'Alt']);
	expect(await value_at(page, 130, 100)).toBe(255);
	expect(await value_at(page, 170, 100)).toBe(0);
	expect(await value_at(page, 260, 30)).toBe(0);

	//mode attribute
	await set_attribute(page, 'selection', 'mode', 'Add');
	await drag(page, [[250, 20], [300, 60]]);
	expect(await value_at(page, 260, 30)).toBe(255);
	expect(await value_at(page, 130, 100)).toBe(255);
	await set_attribute(page, 'selection', 'mode', 'Replace');

	//freehand lasso: triangle. Corner pixels may be in or out (anti-aliasing off, pixel center rule).
	await set_attribute(page, 'lasso', 'anti_aliasing', false);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('lasso'));
	await drag(page, [[50, 50], [150, 50], [100, 150], [50, 50]]);
	const triangle = await page.evaluate(() => window.Selection.get_bounds());
	for (const [key, value] of Object.entries({ x: 50, y: 50, width: 100, height: 100 })) {
		expect(Math.abs(triangle[key] - value), key).toBeLessThanOrEqual(1);
	}
	expect(await value_at(page, 100, 70)).toBe(255);
	expect(await value_at(page, 60, 140)).toBe(0);

	//polygonal lasso: square by clicks, closed by click on first point
	await set_attribute(page, 'lasso', 'type', 'Polygonal');
	for (const point of [[200, 100], [300, 100], [300, 200], [200, 200], [200, 100]]) {
		await click(page, point);
	}
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 200, y: 100, width: 100, height: 100 });
	expect(await value_at(page, 100, 70)).toBe(0);

	//Enter closes, Escape cancels
	//Shift on first point: add mode
	await page.keyboard.down('Shift');
	await click(page, [10, 10]);
	await page.keyboard.up('Shift');
	for (const point of [[60, 10], [60, 60]]) await click(page, point);
	await page.keyboard.press('Enter');
	await h.wait_idle(page);
	expect(await value_at(page, 50, 20)).toBe(255);
	expect(await value_at(page, 250, 150)).toBe(255);
	for (const point of [[300, 10], [350, 10], [350, 60]]) await click(page, point);
	await page.keyboard.press('Escape');
	expect(await value_at(page, 340, 20)).toBe(0);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('lasso')); //preview is cleared
	const end = await h.wait_idle(page);

	await h.check_undo_redo(page, start, end);
	expect(report.errors).toEqual([]);
});

test('magic wand, color range, menu modify commands', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	//background layer is active: white rectangle 40,40 120x80
	await page.evaluate(() => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'Smoke background');
		return window.Layers.select(layer.id);
	});
	const start = await h.wait_idle(page);

	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('magic_wand'));
	await set_attribute(page, 'magic_wand', 'anti_aliasing', false);
	await click(page, [50, 50]);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 40, y: 40, width: 120, height: 80 });

	//all layers: top layer covers part of white rectangle
	await set_attribute(page, 'magic_wand', 'sample_all_layers', true);
	await click(page, [50, 50]);
	await h.wait_idle(page);
	expect(await value_at(page, 50, 50)).toBe(255);
	expect(await value_at(page, 150, 110)).toBe(0);
	await set_attribute(page, 'magic_wand', 'sample_all_layers', false);

	//not contiguous, black circle and nothing else; W shortcut
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	await page.locator('#canvas_minipaint').hover();
	await page.keyboard.press('w');
	expect(await page.evaluate(() => window.AppConfig.TOOL.name)).toBe('magic_wand');
	await set_attribute(page, 'magic_wand', 'contiguous', false);
	await set_attribute(page, 'magic_wand', 'tolerance', 0);
	await click(page, [280, 180]);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 220, y: 120, width: 120, height: 120 });

	//menu: expand, contract, feather
	const modules = 'window.Layers.Base_gui.modules["edit/selection"]';
	const bounds = () => page.evaluate(() => window.Selection.get_bounds());
	await page.evaluate(modules + '.expand()');
	await h.confirm_popups(page);
	expect(await bounds()).toEqual({ x: 215, y: 115, width: 130, height: 130 });
	await page.evaluate(modules + '.contract()');
	await h.confirm_popups(page);
	expect(await bounds()).toEqual({ x: 220, y: 120, width: 120, height: 120 });
	await page.evaluate(modules + '.feather()');
	await h.confirm_popups(page);
	expect((await bounds()).width).toBeGreaterThan(120);
	expect(await value_at(page, 280, 180)).toBe(255);

	//color range: white
	await page.evaluate(() => { window.AppConfig.COLOR = '#ffffff'; });
	await page.evaluate(modules + '.color_range()');
	await h.confirm_popups(page);
	expect(await value_at(page, 50, 50)).toBe(255);
	expect(await value_at(page, 280, 180)).toBe(0);
	const end = await h.wait_idle(page);

	await h.check_undo_redo(page, start, end);
	expect(report.errors).toEqual([]);
});

test('quick mask: selection edited as layer', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => window.Selection.select_rect(100, 80, 50, 40));
	const start = await h.wait_idle(page);

	await page.locator('#canvas_minipaint').hover();
	await page.keyboard.press('q');
	const entered = await h.wait_idle(page);
	expect(entered.document.selection).toBeNull();
	expect(entered.document.layers.length).toBe(start.document.layers.length + 1);
	expect(await page.evaluate(() => window.Selection.get_quick_mask_layer().name)).toBe('Quick Mask');

	//without changes, selection is restored exactly
	await page.keyboard.press('q');
	const exited = await h.wait_idle(page);
	expect(exited.document).toEqual(start.document);

	//paint white on new layer above: selects
	await page.keyboard.press('q');
	await h.wait_idle(page);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 20;
		canvas.height = 20;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, 20, 20);
		await window.Layers.insert({ name: 'White', type: 'image', data: canvas.toDataURL(), x: 10, y: 10 });
	});
	await h.wait_idle(page);
	await page.keyboard.press('q');
	const result = await h.wait_idle(page);
	expect(result.document.layers).toEqual(start.document.layers);
	expect(await page.evaluate(() => window.Selection.get_bounds())).toEqual({ x: 10, y: 10, width: 140, height: 110 });
	expect(await value_at(page, 15, 15)).toBe(255);
	expect(await value_at(page, 50, 50)).toBe(0);
	expect(await value_at(page, 120, 100)).toBe(255);

	await h.check_undo_redo(page, start, result);
	expect(report.errors).toEqual([]);
});

test('magic eraser equals magic wand + delete, respects selection, works on scaled layer', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const start = await h.wait_idle(page);
	//pixels of active layer ("Smoke top" at 60,50)
	const layer_pixels = () => page.evaluate(() => {
		var layer = window.AppConfig.layer;
		var data = window.Layers.convert_layer_to_canvas(layer.id, true, false).getContext('2d')
			.getImageData(0, 0, layer.width_original, layer.height_original).data;
		var hash = 2166136261;
		for (var i = 0; i < data.length; i++) hash = Math.imul(hash ^ data[i], 16777619);
		return hash >>> 0;
	});
	const alpha_at = (x, y) => page.evaluate(([x, y]) => {
		var layer = window.AppConfig.layer;
		return window.Layers.convert_layer_to_canvas(layer.id, true, false).getContext('2d').getImageData(x, y, 1, 1).data[3];
	}, [x, y]);

	//wand + delete, center of radial gradient: document 130,100 = layer 70,50
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('magic_wand'));
	await click(page, [130, 100]);
	await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.modules['edit/selection'].delete());
	await h.wait_idle(page);
	const expected = await layer_pixels();
	expect(await alpha_at(70, 50)).toBe(0);
	await page.evaluate(async () => { await window.State.undo_action(); await window.State.undo_action(); });
	expect((await h.wait_idle(page)).document).toEqual(start.document);

	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('magic_erase'));
	await click(page, [130, 100]);
	const erased = await h.wait_idle(page);
	expect(await layer_pixels()).toBe(expected);
	expect(erased.document.selection).toBeNull();
	await h.check_undo_redo(page, start, erased);
	await page.evaluate(async () => { await window.State.undo_action(); });
	await h.wait_idle(page);

	//with selection: only selected part (document x < 130) is erased, selection stays
	await page.evaluate(() => window.Selection.select_rect(0, 0, 130, 300));
	const selected = await h.wait_idle(page);
	await click(page, [125, 100]);
	const limited = await h.wait_idle(page);
	expect(await alpha_at(64, 50)).toBe(0); //document 124
	expect(await alpha_at(72, 50)).toBeGreaterThan(0); //document 132
	expect(limited.document.selection).toEqual(selected.document.selection);
	await h.check_undo_redo(page, selected, limited);
	await page.evaluate(async () => { await window.State.undo_action(); await window.State.undo_action(); });
	await h.wait_idle(page);

	//scaled layer (shown 2x wider): document 200,100 = layer 70,50
	await page.evaluate(() => {
		window.AppConfig.layer.width = 320;
		window.AppConfig.need_render = true;
	});
	await click(page, [200, 100]);
	await h.wait_idle(page);
	expect(await alpha_at(70, 50)).toBe(0);
	expect(await alpha_at(35, 60)).toBeGreaterThan(0); //inside of circle, other color
	expect(report.errors).toEqual([]);
});
