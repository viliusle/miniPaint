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
	const box = await h.get_canvas_box(page);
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

			//fuzziness: selection fades with difference of color
			var fuzziness = 40 + round * 20;
			var fuzzy = expected.map((v, i) => {
				var difference = Math.max(...[0, 1, 2, 3].map((c) => Math.abs(pixels[i * 4 + c] - color[c])));
				var part = 1 - (difference - tolerance) / (fuzziness + 1);
				return Math.round(255 * Math.max(0, Math.min(1, part)));
			});
			if (JSON.stringify(grid(M.from_color(pixels, W, H, color, tolerance, null, fuzziness))) != JSON.stringify(fuzzy)) {
				errors.push(round + ' color fuzziness');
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
	const box = await h.get_canvas_box(page);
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
	const box = await h.get_canvas_box(page);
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

test('color range: fuzziness makes soft layer mask', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 30;
		canvas.height = 10;
		var ctx = canvas.getContext('2d');
		['#ffffff', '#cdcdcd', '#000000'].forEach((color, i) => {
			ctx.fillStyle = color;
			ctx.fillRect(i * 10, 0, 10, 10);
		});
		await window.Layers.insert({ name: 'gray', type: 'image', data: canvas, width: 30, height: 10 });
		//document must not follow size of layer
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 300;
		window.AppConfig.COLOR = '#ffffff';
	});
	const start = await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.modules['edit/selection'].color_range());
	await page.locator('#pop_data_fuzziness').waitFor();
	await page.evaluate(() => {
		for (var [name, value] of [['tolerance', 0], ['fuzziness', 99]]) {
			var input = document.getElementById('pop_data_' + name);
			input.value = value;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		}
	});
	await h.confirm_popups(page);
	//difference is 50 of 100
	expect(await value_at(page, 5, 5)).toBe(255);
	expect(Math.abs(await value_at(page, 15, 5) - 128)).toBeLessThanOrEqual(1);
	expect(await value_at(page, 25, 5)).toBe(0);

	//only transparency changes, colors stay
	await page.evaluate(() => window.Layers.Base_gui.modules['layer/mask'].add_hidden());
	const end = await h.wait_idle(page);
	const pixels = await page.evaluate(() => {
		var data = window.Selection.get_document_pixels(window.AppConfig.layer).data;
		return [5, 15, 25].map((x) => Array.from(data.slice((5 * window.AppConfig.WIDTH + x) * 4, (5 * window.AppConfig.WIDTH + x) * 4 + 4)));
	});
	expect(pixels[0][3]).toBe(0);
	[205, 205, 205, 127].forEach((value, i) => expect(Math.abs(pixels[1][i] - value)).toBeLessThanOrEqual(2));
	expect(pixels[2]).toEqual([0, 0, 0, 255]);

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

test('transform, border, smooth match reference', async ({ page }) => {
	const report = await h.open_app(page);

	const result = await page.evaluate(() => {
		var M = window.Selection.Mask;
		var W = 61, H = 47;
		var seed = 4242;
		function random() {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed / 0x7fffffff;
		}
		function random_mask(x, y, w, h, binary) {
			var mask = M.create_mask(x, y, w, h);
			for (var i = 0; i < mask.data.length; i++) {
				var r = random();
				mask.data[i] = r < 0.4 ? 0 : (r < 0.7 || binary ? 255 : Math.floor(random() * 256));
			}
			return M.trim(mask);
		}
		function grid(mask) {
			var result = [];
			for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) result.push(M.get_value(mask, x, y));
			return result;
		}
		function reference(fn) {
			var result = [];
			for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) result.push(fn(x, y));
			return result;
		}
		var errors = [];
		var check = (name, mask, expected) => {
			if (JSON.stringify(grid(mask)) != JSON.stringify(expected)) errors.push(name);
			if (mask != null && M.trim(mask) !== mask) errors.push(name + ': not trimmed');
		};

		for (var round = 0; round < 10; round++) {
			var a = random_mask(Math.floor(random() * 30), Math.floor(random() * 20), 5 + Math.floor(random() * 30),
				5 + Math.floor(random() * 25), false);
			var value = (x, y) => M.get_value(a, x, y);
			//moves, flips and right angle rotations keep values exactly
			var dx = Math.floor(random() * 30) - 15, dy = Math.floor(random() * 20) - 10;
			check(round + ' move', M.transform(a, new DOMMatrix().translateSelf(dx, dy), W, H),
				reference((x, y) => value(x - dx, y - dy)));
			var c2 = 20 + Math.floor(random() * 40); //2 * center
			check(round + ' flip h', M.transform(a, new DOMMatrix([-1, 0, 0, 1, c2, 0]), W, H),
				reference((x, y) => value(c2 - 1 - x, y)));
			check(round + ' flip v', M.transform(a, new DOMMatrix([1, 0, 0, -1, 0, c2]), W, H),
				reference((x, y) => value(x, c2 - 1 - y)));
			var cx = 20 + Math.floor(random() * 20) + (round % 2) / 2, cy = 15 + Math.floor(random() * 15) + (round % 2) / 2;
			var rotate = new DOMMatrix().translateSelf(cx, cy).rotateSelf(90).translateSelf(-cx, -cy);
			check(round + ' rotate', M.transform(a, rotate, W, H),
				reference((x, y) => value(y + cx - cy, cx + cy - x - 1)));

			//smooth: brute force majority of (2r+1)^2 square, outside of document = nearest pixel
			var r = 1 + round % 4, size = r * 2 + 1;
			var clamped = (x, y) => value(Math.min(W - 1, Math.max(0, x)), Math.min(H - 1, Math.max(0, y)));
			check(round + ' smooth', M.smooth(a, r, W, H), reference((x, y) => {
				var sum = 0;
				for (var j = -r; j <= r; j++) for (var i = -r; i <= r; i++) sum += clamped(x + i, y + j);
				return Math.min(255, Math.max(0, Math.round((sum / (size * size) - 127.5) * size + 127.5)));
			}));
		}

		var rect = M.from_rect(10, 10, 20, 10, W, H);
		var bounds = (mask) => mask && [mask.x, mask.y, mask.width, mask.height];
		var inside = (mask, points) => points.map(([x, y]) => M.get_value(mask, x, y) >= M.OUTLINE_THRESHOLD);
		//scale: outline scales exactly
		var larger = M.transform(rect, new DOMMatrix().scaleSelf(2, 2), W * 2, H * 2);
		var smaller = M.transform(rect, new DOMMatrix().scaleSelf(0.5, 0.5), W, H);
		//rotation by 45 degrees keeps area
		var rotated = M.transform(rect, new DOMMatrix().translateSelf(20, 15).rotateSelf(45).translateSelf(-20, -15), W, H);
		var area = rotated.data.reduce((sum, v) => sum + v, 0) / 255;

		//border: band on both sides of edge, edge of document is edge too
		var border = M.border(rect, 6, W, H);
		var full = M.from_rect(0, 0, W, H, W, H);
		var full_border = M.border(full, 6, W, H);

		return {
			errors,
			larger: inside(larger, [[20, 20], [19, 20], [59, 39], [60, 39], [40, 30]]),
			smaller: [bounds(smaller), M.is_rect(smaller)],
			area: Math.round(area),
			border: [border.data.length > 0, inside(border, [[10, 12], [9, 12], [7, 12], [6, 12], [12, 15], [13, 15], [20, 15], [5, 15], [29, 19], [30, 20]])],
			full_border: [bounds(full_border), inside(full_border, [[0, 20], [W - 1, 20], [30, 0], [30, H - 1], [30, 20]])],
			smooth: [
				M.smooth(full, 5, W, H) === full || M.is_rect(M.smooth(full, 5, W, H)),
				bounds(M.smooth(full, 5, W, H)),
				M.smooth(M.from_rect(5, 5, 1, 1, W, H), 2, W, H),
				inside(M.smooth(rect, 3, W, H), [[20, 10], [20, 9], [10, 15], [9, 15], [10, 10], [29, 19]]),
			],
		};
	});

	expect(result.errors).toEqual([]);
	expect(result.larger).toEqual([true, false, true, false, true]);
	expect(result.smaller).toEqual([[5, 5, 10, 5], true]);
	expect(Math.abs(result.area - 200)).toBeLessThanOrEqual(4);
	expect(result.border).toEqual([true, [true, true, true, false, true, false, false, false, true, true]]);
	expect(result.full_border).toEqual([[0, 0, 61, 47], [true, true, true, true, false]]);
	expect(result.smooth).toEqual([true, [0, 0, 61, 47], null, [true, false, true, false, false, false]]);
	expect(report.errors).toEqual([]);
});

test('selection follows flip, crop, rotate and resize', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const bounds = () => page.evaluate(() => window.Selection.get_bounds());
	const modules = (name) => 'window.Layers.Base_gui.modules["' + name + '"]';
	//top layer is active: 60,50 160x120
	await page.evaluate(() => window.Selection.select_rect(70, 60, 20, 10));
	const start = await h.wait_idle(page);
	expect([start.document.width, start.document.height]).toEqual([400, 300]);

	//flip: around layer center x = 140
	await page.evaluate(modules('image/flip') + '.horizontal()');
	await h.wait_idle(page);
	expect(await bounds()).toEqual({ x: 190, y: 60, width: 20, height: 10 });

	//crop 40,30 200x140: moved by crop position
	await page.evaluate(async () => {
		var tool = window.Layers.Base_gui.GUI_tools.tools_modules.crop.object;
		await window.Layers.Base_gui.GUI_tools.activate_tool('crop');
		tool.Base_selection.set_selection(40, 30, 200, 140);
		await tool.on_params_update();
	});
	await h.wait_idle(page);
	expect(await bounds()).toEqual({ x: 150, y: 30, width: 20, height: 10 });

	//rotate right around layer center (100, 80); layer 120x160 does not fit, document grows by 20 and rotated layer
	//starts at its top (it is already there)
	await page.evaluate(modules('image/rotate') + '.right()');
	const rotated = await h.wait_idle(page);
	expect([rotated.document.width, rotated.document.height]).toEqual([200, 160]);
	expect(await bounds()).toEqual({ x: 140, y: 130, width: 10, height: 20 });

	//resize document to 50%
	await page.evaluate(modules('image/resize') + '.do_resize({ width_percent: 50, height_percent: 50, mode: "Basic", layers: "All" })');
	await h.wait_idle(page);
	expect(await bounds()).toEqual({ x: 70, y: 65, width: 5, height: 10 });
	expect(await page.evaluate(() => window.Selection.Mask.is_rect(window.Selection.get_mask()))).toBe(true);
	const end = await h.wait_idle(page);

	await h.check_undo_redo(page, start, end);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('crop with rotated layer keeps the same image', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	//top layer 60,50 160x120 rotated, partly outside of crop area
	await page.evaluate(() => {
		window.AppConfig.layer.rotate = 30;
		window.AppConfig.need_render = true;
	});
	const before = await h.wait_idle(page);
	const before_pixels = await page.evaluate(() => {
		window.__read = (x, y) => {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			var ctx = canvas.getContext('2d');
			window.Layers.convert_layers_to_canvas(ctx, null, false);
			return Array.from(ctx.getImageData(x, y, 150, 100).data);
		};
		return window.__read(100, 80);
	});
	await page.evaluate(async () => {
		var tool = window.Layers.Base_gui.GUI_tools.tools_modules.crop.object;
		await window.Layers.Base_gui.GUI_tools.activate_tool('crop');
		tool.Base_selection.set_selection(100, 80, 150, 100);
		await tool.on_params_update();
	});
	const after = await h.wait_idle(page);
	expect([after.document.width, after.document.height]).toEqual([150, 100]);
	const after_pixels = await page.evaluate(() => window.__read(0, 0));
	var max = 0;
	for (var i = 0; i < before_pixels.length; i++) {
		max = Math.max(max, Math.abs(before_pixels[i] - after_pixels[i]));
	}
	expect(max).toBeLessThanOrEqual(3);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('selection outline is dragged with selection tools; border and smooth commands', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const bounds = () => page.evaluate(() => window.Selection.get_bounds());
	await page.evaluate(() => window.Selection.select_rect(100, 80, 40, 30));
	const start = await h.wait_idle(page);

	//rectangle tool: drag inside moves outline, click inside deselects
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('selection'));
	await drag(page, [[110, 90], [130, 100], [150, 110]]);
	expect(await bounds()).toEqual({ x: 140, y: 100, width: 40, height: 30 });
	expect(await page.evaluate(() => window.State.action_history[window.State.action_history_index - 1].action_description))
		.toBe('Move Selection');

	//Shift pressed during drag keeps direction
	const box = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	await page.mouse.move(box.x + 150 * zoom, box.y + 110 * zoom);
	await page.mouse.down();
	await page.keyboard.down('Shift');
	await page.mouse.move(box.x + 170 * zoom, box.y + 115 * zoom, { steps: 3 });
	await page.mouse.up();
	await page.keyboard.up('Shift');
	await h.wait_idle(page);
	expect(await bounds()).toEqual({ x: 160, y: 100, width: 40, height: 30 });

	//drag outside of selection makes new one
	await drag(page, [[10, 10], [30, 20], [50, 40]]);
	expect(await bounds()).toEqual({ x: 10, y: 10, width: 40, height: 30 });

	//freehand lasso
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('lasso'));
	await drag(page, [[20, 20], [40, 40], [60, 60]]);
	expect(await bounds()).toEqual({ x: 50, y: 50, width: 40, height: 30 });

	//polygonal lasso: click inside starts outline
	await set_attribute(page, 'lasso', 'type', 'Polygonal');
	for (const point of [[60, 60], [70, 60], [70, 70], [60, 70]]) await click(page, point);
	await page.keyboard.press('Enter');
	await h.wait_idle(page);
	expect(await bounds()).toEqual({ x: 60, y: 60, width: 10, height: 10 });
	await set_attribute(page, 'lasso', 'type', 'Freehand');

	//magic wand: drag inside moves, click inside selects by color. Background layer: white rectangle 40,40 120x80.
	await page.evaluate(() => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'Smoke background');
		return window.Layers.select(layer.id);
	});
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('magic_wand'));
	await set_attribute(page, 'magic_wand', 'anti_aliasing', false);
	await drag(page, [[65, 65], [55, 55], [45, 45]]);
	expect(await bounds()).toEqual({ x: 40, y: 40, width: 10, height: 10 });
	await click(page, [45, 45]);
	await h.wait_idle(page);
	expect(await bounds()).toEqual({ x: 40, y: 40, width: 120, height: 80 });

	//border and smooth
	const menu = 'window.Layers.Base_gui.modules["edit/selection"]';
	await page.evaluate(menu + '.border()');
	await h.confirm_popups(page);
	expect(await bounds()).toEqual({ x: 35, y: 35, width: 130, height: 90 });
	expect(await value_at(page, 100, 80)).toBe(0);
	expect(await value_at(page, 40, 80)).toBe(255);
	await page.evaluate(() => window.Selection.select_rect(40, 40, 120, 80));
	await page.evaluate(menu + '.smooth()');
	await h.confirm_popups(page);
	expect(await value_at(page, 100, 40)).toBe(255);
	expect(await value_at(page, 40, 40)).toBe(0);
	const end = await h.wait_idle(page);

	await h.check_undo_redo(page, start, end);
	expect(report.errors).toEqual([]);
});
