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
