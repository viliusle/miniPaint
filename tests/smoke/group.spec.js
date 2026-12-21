/*
 * Layer groups: rendering (pass through, isolated with opacity and composition, nested, clipped, with adjustment layers
 * and filters), render cache, commands (group, ungroup, move, drag and drop, duplicate, delete, merge, raster), JSON.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * opens app with opaque background (id 10) and layers A (11), B (12), C (13) that overlap. All are in root, C is active.
 */
async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(async () => {
		var make = window.__make = function (width, height, color, color2) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, width, height);
			ctx.fillStyle = color2;
			ctx.fillRect(width / 4, height / 4, width / 2, height / 2);
			return canvas;
		};
		var layers = window.Layers;
		await layers.insert({ id: 10, name: 'Background', type: 'image', data: make(400, 300, '#c08040', '#205080') });
		await layers.insert({ id: 11, name: 'A', type: 'image', data: make(200, 150, '#40a0ff', 'rgba(255,0,0,0.5)'), x: 20, y: 20 });
		await layers.insert({ id: 12, name: 'B', type: 'image', data: make(200, 150, 'rgba(0,255,0,0.6)', '#ffff00'), x: 100, y: 80, composition: 'multiply' });
		await layers.insert({ id: 13, name: 'C', type: 'image', data: make(150, 120, '#ffffff', '#000000'), x: 180, y: 130, opacity: 70 });

		window.__group = async function (settings, ids) {
			//adds group and moves layers into it, keeps order of layers
			var first = window.AppConfig.layers.find((layer) => layer.id == ids[0]);
			await layers.insert(Object.assign({ type: 'group', name: 'Group', composition: 'pass-through', color: null,
				x: null, y: null, width: null, height: null, rotate: null, parent_id: 0, order: first.order }, settings), false);
			for (var id of ids) {
				window.AppConfig.layers.find((layer) => layer.id == id).parent_id = settings.id;
			}
			layers.render();
		};
		window.__pixels = function () {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			layers.convert_layers_to_canvas(ctx, null, false);
			return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		};
		window.__difference = function (a, b) {
			var max = 0;
			for (var i = 0; i < a.length; i++) {
				max = Math.max(max, Math.abs(a[i] - b[i]));
			}
			return max;
		};
		/** reference: draws layers of group with plain canvas */
		window.__draw = function (ctx, ids) {
			for (var id of ids) {
				var layer = window.AppConfig.layers.find((item) => item.id == id);
				ctx.globalAlpha = layer.opacity / 100;
				ctx.globalCompositeOperation = layer.composition;
				ctx.drawImage(layer.link, layer.x, layer.y);
			}
			ctx.globalAlpha = 1;
			ctx.globalCompositeOperation = 'source-over';
		};
		window.__canvas = function () {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			return canvas.getContext('2d', { willReadFrequently: true });
		};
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

/** layers as "id" or "id(children)", top first */
async function get_tree(page) {
	return page.evaluate(() => {
		var layers = window.Layers;
		var list = (group) => layers.get_children(group).map((layer) => layers.is_group(layer)
			? layer.id + '(' + list(layer) + ')' : String(layer.id)).join(' ');
		return list(null);
	});
}

test('pass through group does not change image', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(async () => {
		var before = window.__pixels();
		await window.__group({ id: 20 }, [11, 12]);
		var grouped = window.__pixels();
		await window.__group({ id: 21 }, [20, 13]);
		var nested = window.__pixels();
		//hidden group hides its layers
		window.AppConfig.layers.find((layer) => layer.id == 21).visible = false;
		var hidden = window.__pixels();
		var ctx = window.__canvas();
		window.__draw(ctx, [10]);
		return {
			grouped: window.__difference(before, grouped),
			nested: window.__difference(before, nested),
			hidden: window.__difference(hidden, ctx.getImageData(0, 0, 400, 300).data),
		};
	});
	expect(result).toEqual({ grouped: 0, nested: 0, hidden: 0 });
	await finish(page, report);
});

test('opacity and composition are applied to whole group', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(async () => {
		await window.__group({ id: 20 }, [11, 12, 13]);
		var group = window.AppConfig.layers.find((layer) => layer.id == 20);
		var result = {};
		for (var composition of ['source-over', 'multiply', 'screen', 'difference']) {
			for (var opacity of [100, 40]) {
				group.composition = composition;
				group.opacity = opacity;
				var inside = window.__canvas();
				window.__draw(inside, [11, 12, 13]);
				var ctx = window.__canvas();
				window.__draw(ctx, [10]);
				ctx.globalAlpha = opacity / 100;
				ctx.globalCompositeOperation = composition;
				ctx.drawImage(inside.canvas, 0, 0);
				result[composition + opacity] = window.__difference(window.__pixels(), ctx.getImageData(0, 0, 400, 300).data);
			}
		}

		//pass through: mix of image without and with group
		group.composition = 'pass-through';
		group.opacity = 100;
		var after = window.__pixels();
		group.visible = false;
		var before = window.__pixels();
		group.visible = true;
		var max = 0;
		var min_alpha = 255;
		for (var value = 1; value < 100; value += 7) {
			group.opacity = value;
			var pixels = window.__pixels();
			for (var i = 0; i < pixels.length; i++) {
				max = Math.max(max, Math.abs(pixels[i] - (before[i] + (after[i] - before[i]) * value / 100)));
				if (i % 4 == 3) min_alpha = Math.min(min_alpha, pixels[i]);
			}
		}
		result.pass_through = max;
		result.min_alpha = min_alpha;
		return result;
	});
	expect(result.min_alpha).toBe(255);
	expect(result.pass_through).toBeLessThan(2.5);
	for (const key in result) {
		if (key != 'min_alpha' && key != 'pass_through') {
			expect(result[key], key).toBeLessThanOrEqual(2);
		}
	}
	await finish(page, report);
});

test('adjustment layer, clipping and filter in group', async ({ page }) => {
	const report = await setup(page);
	const result = await page.evaluate(async () => {
		var layers = window.Layers;
		var pixel = (x, y) => Array.from(window.__pixels().slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 4)).join(',');
		var find = (id) => window.AppConfig.layers.find((layer) => layer.id == id);
		var result = {};
		await window.__group({ id: 20 }, [11]);
		var group = find(20);
		//invert, in group above A
		await layers.insert({ id: 30, type: 'adjustment', name: 'Invert', color: null, parent_id: 20, order: 100,
			x: null, y: null, width: null, height: null, rotate: null,
			data: { kind: 'curves', rgb: [[0, 255], [255, 0]], red: [[0, 0], [255, 255]], green: [[0, 0], [255, 255]], blue: [[0, 0], [255, 255]] } });
		find(12).visible = false;
		find(13).visible = false;
		result.through = [pixel(5, 290), pixel(30, 30)];
		group.composition = 'source-over';
		result.isolated = [pixel(5, 290), pixel(30, 30)];

		//image clipped to isolated group, which has its own clipping inside
		find(30).visible = false;
		find(12).visible = true;
		find(12).composition = 'source-atop';
		find(12).parent_id = 20;
		find(13).visible = true;
		find(13).opacity = 100;
		find(13).composition = 'source-atop';
		//C (180-330, 130-250) is visible only over A (20-220, 20-170), B (100-300, 80-230) also
		result.clipped = [pixel(200, 160), pixel(250, 160), pixel(250, 100)];

		//same with adjustment clipped to group
		find(13).visible = false;
		find(12).visible = false;
		find(13).composition = 'source-over';
		find(30).visible = true;
		find(30).parent_id = 0;
		find(30).order = group.order + 0.1;
		find(30).composition = 'source-atop';
		group.composition = 'pass-through';
		result.adjusted_group = [pixel(5, 290), pixel(30, 30)];

		//filter of group
		find(30).visible = false;
		await layers.add_filter(20, 'invert', { value: 100 });
		result.filter = [pixel(5, 290), pixel(30, 30)];
		return result;
	});
	const background = '192,128,64,255';
	expect(result.through).toEqual(['63,127,191,255', '191,95,0,255']);
	expect(result.isolated).toEqual([background, '191,95,0,255']);
	expect(result.clipped).toEqual(['255,255,255,255', expect.any(String), expect.any(String)]);
	expect(result.adjusted_group).toEqual([background, '191,95,0,255']);
	expect(result.filter).toEqual([background, '191,95,0,255']);

	//outside of A nothing of clipped layers is visible
	const outside = await page.evaluate(() => {
		window.AppConfig.layers.filter((layer) => [11, 12, 13, 20].includes(layer.id)).forEach((layer) => layer.visible = false);
		var pixels = window.__pixels();
		return [[250, 160], [250, 100]].map(([x, y]) => Array.from(pixels.slice((y * 400 + x) * 4, (y * 400 + x) * 4 + 4)).join(','));
	});
	expect(result.clipped.slice(1)).toEqual(outside);
	await finish(page, report);
});

test('render cache matches direct render', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		var layers = window.Layers;
		for (var i = 0; i < 3; i++) {
			await layers.insert({ id: 14 + i, name: 'D' + i, type: 'image', data: window.__make(90, 90, '#ff8000', '#00ffff'), x: 60 * i, y: 50 * i, opacity: 80, parent_id: 0 });
		}
		await window.__group({ id: 20 }, [11, 12, 13, 14]);
		await window.__group({ id: 21 }, [15, 16]);
	});
	const compare = (active, group) => page.evaluate(async ({ active, group }) => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var find = (id) => config.layers.find((layer) => layer.id == id);
		Object.assign(find(20), { opacity: 100 }, group);
		config.layer = find(active);
		var frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var render = async (enabled) => {
			layers.renderer.render_cache_enabled = enabled;
			config.need_render = true;
			await frame();
			config.need_render = true;
			await frame();
			return layers.ctx.getImageData(0, 0, layers.ctx.canvas.width, layers.ctx.canvas.height).data;
		};
		var result = [];
		for (var step = 0; step < 3; step++) {
			if (step == 1) {
				find(active).opacity = 35; //active layer
			}
			if (step == 2) {
				find(active == 11 ? 12 : 11).x += 15; //other layer of group
			}
			var cached = await render(true);
			var used = layers.renderer.render_cache != null;
			result.push({ used: used, inner: used && layers.renderer.render_cache.group != null, difference: window.__difference(cached, await render(false)) });
		}
		layers.renderer.render_cache_enabled = true;
		find(active).opacity = 100;
		return result;
	}, { active, group });

	for (const active of [11, 12, 16, 10, 20]) {
		for (const group of [{ composition: 'pass-through' }, { composition: 'pass-through', opacity: 50 }, { composition: 'source-over' }, { composition: 'screen', opacity: 60 }]) {
			for (const step of await compare(active, group)) {
				const name = active + ' ' + JSON.stringify(group);
				expect(step.difference, name).toBeLessThanOrEqual(3);
				if (active == 11 || active == 12) {
					expect(step.used, name).toBe(true);
					//layers inside of group rendered as one object have their own cache
					expect(step.inner, name).toBe(group.composition != 'pass-through' || group.opacity == 50);
				}
			}
		}
	}
	await finish(page, report);
});

test('group, move, ungroup with undo', async ({ page }) => {
	const report = await setup(page);
	const base = await get_tree(page);
	expect(base.startsWith('13 12 11 10')).toBe(true);
	const rest = base.substring('13 12 11 10'.length);

	var before = await h.wait_idle(page);
	const start = before;
	await page.evaluate(() => window.Layers.select(12));
	await page.keyboard.press('Control+g');
	await h.wait_idle(page);
	const id = await page.evaluate(() => window.AppConfig.layer.id);
	expect(await get_tree(page)).toBe('13 ' + id + '(12) 11 10' + rest);

	//new layer is added inside of active group
	await page.evaluate(() => window.Layers.select(12));
	await page.evaluate(() => window.Layers.insert({ id: 40, type: 'image', name: 'New', data: window.__make(10, 10, '#000', '#fff') }));
	expect(await get_tree(page)).toBe('13 ' + id + '(40 12) 11 10' + rest);

	//up: out of group, over C, then back down
	const trees = [];
	for (const target of ['up', 'up', 'down', 'down', 'down', 'down', 'down', 'up', 'up']) {
		await run_target(page, 'layer/move.' + target);
		trees.push(await get_tree(page));
	}
	expect(trees).toEqual([
		'13 40 ' + id + '(12) 11 10',
		'40 13 ' + id + '(12) 11 10',
		'13 40 ' + id + '(12) 11 10',
		'13 ' + id + '(40 12) 11 10',
		'13 ' + id + '(12 40) 11 10',
		'13 ' + id + '(12) 40 11 10',
		'13 ' + id + '(12) 11 40 10',
		'13 ' + id + '(12) 40 11 10',
		'13 ' + id + '(12 40) 11 10',
	].map((tree) => tree + rest));

	//group moves with its layers; ungroup puts them in its place
	await page.evaluate((id) => window.Layers.select(id), id);
	await run_target(page, 'layer/move.down');
	expect(await get_tree(page)).toBe('13 11 ' + id + '(12 40) 10' + rest);
	await page.keyboard.press('Control+Shift+g');
	var after = await h.wait_idle(page);
	expect(await get_tree(page)).toBe('13 11 12 40 10' + rest);
	expect(await page.evaluate(() => window.AppConfig.layer.id)).toBe(12);
	await h.check_undo_redo(page, start, after);
	expect(await get_tree(page)).toBe('13 11 12 40 10' + rest);
	await finish(page, report);
});

test('duplicate, raster, merge, delete, flatten with undo', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__group({ id: 20, composition: 'source-over', opacity: 60 }, [11, 12]);
		await window.__group({ id: 21, composition: 'source-over' }, [20, 13]);
	});
	const tree = await get_tree(page);
	expect(tree.startsWith('21(13 20(12 11)) 10')).toBe(true);
	const before = await h.wait_idle(page);

	const check = async (target, callback) => {
		const after = await run_target(page, target);
		expect(after.history, target).toBe(before.history + 1);
		await callback(after, await get_tree(page));
		await h.check_undo_redo(page, before, after);
		await page.evaluate(() => window.State.undo_action());
		expect((await h.wait_idle(page)).document).toEqual(before.document);
		expect(await get_tree(page)).toBe(tree);
	};

	await check('layer/duplicate.duplicate', async (after, new_tree) => {
		expect(new_tree.endsWith(tree)).toBe(true);
		//same structure, new ids
		const copy = new_tree.substring(0, new_tree.length - tree.length).trim();
		expect(copy.replace(/\d+/g, '#')).toBe('#(# #(# #))');
		expect(after.document.layers.length).toBe(before.document.layers.length + 5);
		expect(new Set(after.document.layers.map((layer) => layer.id)).size).toBe(after.document.layers.length);
	});
	await check('layer/raster.raster', async (after, new_tree) => {
		expect(after.document.layers.length).toBe(before.document.layers.length - 4);
		expect(new_tree.replace(/^\d+/, '#')).toBe(tree.replace('21(13 20(12 11))', '#'));
	});
	const difference = (action) => page.evaluate(async (action) => {
		var before = window.__pixels();
		window.Layers.Base_gui.GUI_menu.emit('select_target', action, { target: action, parameter: null });
		await new Promise((resolve) => setTimeout(resolve, 300));
		var result = window.__difference(before, window.__pixels());
		await window.State.undo_action();
		return result;
	}, action);
	for (const target of ['layer/raster.raster', 'layer/merge.merge', 'layer/flatten.flatten']) {
		expect(await difference(target), target).toBeLessThanOrEqual(2);
	}
	await check('layer/merge.merge', async (after) => {
		expect(after.document.layers.length).toBe(before.document.layers.length - 5);
	});
	await check('layer/delete.delete', async (after, new_tree) => {
		expect(new_tree).toBe(tree.replace('21(13 20(12 11)) ', ''));
	});
	await check('layer/flatten.flatten', async (after) => {
		expect(after.document.layers.length).toBe(1);
	});

	//group is everything in document: empty layer is added
	await page.evaluate(async () => {
		for (var layer of window.Layers.get_children(null)) {
			if (layer.id != 21) await window.Layers.delete(layer.id);
		}
	});
	const only_group = await h.wait_idle(page);
	const deleted = await run_target(page, 'layer/delete.delete');
	expect(deleted.document.layers.length).toBe(1);
	expect(deleted.document.layers[0].type).toBe(null);
	await h.check_undo_redo(page, only_group, deleted);
	await finish(page, report);
});

test('JSON keeps groups', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__group({ id: 20, composition: 'multiply', opacity: 60 }, [11, 12]);
		await window.__group({ id: 21, params: { collapsed: true } }, [20, 13]);
	});
	const before = await h.wait_idle(page);
	const tree = await get_tree(page);
	const result = await page.evaluate(async () => {
		var modules = window.Layers.Base_gui.modules;
		var json = modules['file/save'].export_as_json();
		await modules['file/open'].load_json(json);
		//broken file: group inside of itself, layer in missing group
		return json;
	});
	const after = await h.wait_idle(page);
	expect(after.document).toEqual(before.document);
	expect(await get_tree(page)).toBe(tree);

	const broken = JSON.parse(result);
	broken.layers.find((layer) => layer.id == 21).parent_id = 20;
	broken.layers.find((layer) => layer.id == 10).parent_id = 999;
	await page.evaluate((json) => window.Layers.Base_gui.modules['file/open'].load_json(json), JSON.stringify(broken));
	const fixed = await h.wait_idle(page);
	expect(fixed.document.layers.length).toBe(before.document.layers.length);
	expect((await get_tree(page)).match(/\d+/g).length).toBe(before.document.layers.length);
	await finish(page, report);
});

test('layers panel: collapse, drag and drop', async ({ page }) => {
	//whole list must be visible
	await page.setViewportSize({ width: 1400, height: 1400 });
	const report = await setup(page);
	await page.evaluate(() => window.__group({ id: 20 }, [11, 12]));
	await h.wait_idle(page);
	const tree = await get_tree(page);
	const row = (id) => page.locator('#layers .item[data-id="' + id + '"]');
	const drag = async (from, to, position) => {
		const a = await row(from).locator('#layer_name').boundingBox();
		const b = await row(to).boundingBox();
		await page.mouse.move(a.x + 20, a.y + a.height / 2);
		await page.mouse.down();
		await page.mouse.move(b.x + 40, b.y + b.height * position, { steps: 5 });
		await page.mouse.up();
		await h.wait_idle(page);
		return get_tree(page);
	};

	expect(await row(11).count()).toBe(1);
	const before = await h.wait_idle(page);
	expect(await drag(13, 20, 0.5)).toBe(tree.replace('13 20(12 11)', '20(13 12 11)'));
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	expect(await drag(13, 11, 0.9)).toBe(tree.replace('13 20(12 11)', '20(12 11 13)'));
	expect(await drag(11, 20, 0.1)).toBe(tree.replace('13 20(12 11)', '11 20(12 13)'));
	expect(await drag(13, 10, 0.1)).toBe(tree.replace('13 20(12 11)', '11 20(12) 13'));
	//group into itself: nothing happens
	expect(await drag(20, 12, 0.9)).toBe(tree.replace('13 20(12 11)', '11 20(12) 13'));

	await page.evaluate(() => window.Layers.select(12));
	await row(20).locator('#layer_group').click();
	expect(await row(12).count()).toBe(0);
	//active layer is never hidden in collapsed group
	expect(await page.evaluate(() => window.AppConfig.layer.id)).toBe(20);
	//new layer is not added into collapsed group
	await page.evaluate(() => window.Layers.insert({ id: 40, type: 'image', name: 'New', data: window.__make(10, 10, '#000', '#fff') }));
	expect((await get_tree(page)).startsWith('40 ')).toBe(true);
	await row(20).locator('#layer_group').click();
	expect(await row(12).count()).toBe(1);
	await finish(page, report);
});

test('tools: paint inside of group, move group', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__group({ id: 20, composition: 'source-over' }, [11, 12]);
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
	});
	const before = await h.wait_idle(page);
	const point = (x, y) => page.evaluate(([x, y]) => {
		var canvas_el = document.getElementById('canvas_minipaint');
		var border = canvas_el.getBoundingClientRect();
		var rect = { left: border.left + canvas_el.clientLeft, top: border.top + canvas_el.clientTop, x: border.left + canvas_el.clientLeft, y: border.top + canvas_el.clientTop };
		return [rect.left + x * window.AppConfig.ZOOM, rect.top + y * window.AppConfig.ZOOM];
	}, [x, y]);
	const drag = async (from, to) => {
		await page.mouse.move(...await point(...from));
		await page.mouse.down();
		await page.mouse.move(...await point(...to), { steps: 5 });
		await page.mouse.up();
		return h.wait_idle(page);
	};
	const positions = (state) => Object.fromEntries(state.document.layers.map((layer) => [layer.id, [layer.x, layer.y]]));

	//drag layer of active group: whole group moves in one step
	const moved = await drag([40, 40], [70, 50]);
	expect(moved.history).toBe(before.history + 1);
	const old_positions = positions(before);
	expect(positions(moved)).toEqual({ ...old_positions, 11: [50, 30], 12: [130, 90] });
	await h.check_undo_redo(page, before, moved);
	//keyboard
	await page.keyboard.press('ArrowRight');
	const keyboard = await h.wait_idle(page);
	expect(positions(keyboard)).toEqual({ ...old_positions, 11: [60, 30], 12: [140, 90] });
	await h.check_undo_redo(page, moved, keyboard);

	//brush stroke: new layer in active group
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	const brush_before = await h.wait_idle(page);
	const painted = await drag([100, 200], [150, 220]);
	expect(await page.evaluate(() => window.AppConfig.layer.parent_id)).toBe(20);
	await h.check_undo_redo(page, brush_before, painted);
	await finish(page, report);
});

test('painting on mask of layer in group: preview equals result', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__group({ id: 20, composition: 'source-over', opacity: 70 }, [11, 12]);
		await window.Layers.select(11);
		await window.Layers.Base_gui.modules['layer/mask'].add();
		await window.Layers.Base_gui.GUI_tools.activate_tool('brush');
		window.AppConfig.COLOR = '#000000';
		window.AppConfig.TOOL.attributes.size = 30;
		//brush is not behind the pointer, so preview has whole stroke
		window.AppConfig.TOOL.attributes.smoothing.value = 0;
	});
	const before = await h.wait_idle(page);
	const rect = await h.get_canvas_box(page);
	const read = () => page.evaluate(async () => {
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var canvas = window.Layers.ctx.canvas;
		return Array.from(window.Layers.ctx.getImageData(0, 0, canvas.width, canvas.height).data);
	});
	const difference = (a, b) => a.reduce((max, value, index) => Math.max(max, Math.abs(value - b[index])), 0);
	const start = await read();
	await page.mouse.move(rect.x + 40, rect.y + 60);
	await page.mouse.down();
	await page.mouse.move(rect.x + 90, rect.y + 60, { steps: 5 });
	const preview = await read();
	await page.mouse.up();
	const after = await h.wait_idle(page);
	const result = await read();
	expect(difference(start, result)).toBeGreaterThan(50);
	expect(difference(preview, result)).toBeLessThanOrEqual(3);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

//commands that change layers or document must also work when group is active
for (const item of h.get_menu_targets().filter((item) => /^(layer|image|effects|edit|tools)\//.test(item.target)
	&& !/instagram|translate|upscale/.test(item.target))) { //upscale: see ai.spec.js
	test('group is active: ' + item.path, async ({ page }) => {
		const report = await h.open_app(page);
		await h.add_test_layers(page);
		await page.evaluate(() => window.Layers.Base_gui.modules['layer/group'].group());
		const before = await h.wait_idle(page);
		await page.evaluate((item) => {
			window.Layers.Base_gui.GUI_menu.emit('select_target', item.target, item);
		}, item);
		await h.confirm_popups(page);
		const after = await h.wait_idle(page);
		expect(report.errors).toEqual([]);
		await h.check_undo_redo(page, before, after);
		expect(report.errors).toEqual([]);
	});
}
