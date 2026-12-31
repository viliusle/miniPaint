/*
 * Phones (core/base-touch.js, small screen layout): pinch zoom and pan with two fingers in every tool, one finger paints as
 * before, tap outside of opened panel or menu only closes it, header buttons, menu of small screens, size of handles.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });

const get_view = (page) => page.evaluate(() => ({ zoom: window.AppConfig.ZOOM, world: window.Layers.get_world_coords(0, 0) }));
const get_layers = (page) => page.evaluate(() => window.AppConfig.layers.map(({ type, x, y, width, height, rotate }) =>
	({ type, x, y, width, height, rotate })));
const activate = async (page, name) => {
	await page.evaluate((name) => window.Layers.Base_gui.GUI_tools.activate_tool(name), name);
	return h.wait_idle(page);
};
const next_frame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function setup(page) {
	const report = await h.open_app(page);
	const session = await page.context().newCDPSession(page);
	const box = await page.locator('#main_wrapper').boundingBox();
	const cx = Math.round(box.x + box.width / 2);
	const cy = Math.round(box.y + box.height / 2);
	const send = (type, points) => session.send('Input.dispatchTouchEvent', {
		type, touchPoints: points.map(([x, y, id], i) => ({ x, y, id: id ?? i })),
	});
	//points: [[from, to], ...] of each finger, delay - between first and second finger
	const gesture = async (fingers, { steps = 8, delay = 0, hold = 0 } = {}) => {
		await send('touchStart', [fingers[0][0]]);
		if (fingers.length > 1) {
			if (delay) await page.waitForTimeout(delay);
			await send('touchStart', fingers.map(([from]) => from));
		}
		if (hold) await page.waitForTimeout(hold);
		for (var i = 1; i <= steps; i++) {
			await send('touchMove', fingers.map(([from, to]) => [0, 1].map((axis) => from[axis] + (to[axis] - from[axis]) * i / steps)));
		}
		await send('touchEnd', []);
		await next_frame(page);
	};
	const tap = (x, y) => page.touchscreen.tap(x, y);
	return { report, send, gesture, tap, cx, cy };
}

/**
 * page position => position in document
 */
const to_document = (page, x, y) => page.evaluate(({ x, y }) => {
	const offset = window.Layers.Base_gui.canvas_offset;
	return window.Layers.get_world_coords(x - offset.x, y - offset.y);
}, { x, y });

for (const tools of [['select', 'selection', 'lasso', 'magic_wand', 'object_select', 'brush', 'pencil', 'pick_color', 'erase'],
	['magic_erase', 'fill', 'rectangle', 'line', 'text', 'gradient', 'clone', 'remove', 'heal'],
	['transform', 'crop', 'blur', 'sharpen', 'smudge', 'dodge_burn', 'desaturate', 'bulge_pinch']]) {
	test('pinch and pan change only view: ' + tools.join(', '), async ({ page }) => {
		const { report, gesture, cx, cy } = await setup(page);
		await h.add_test_layers(page);
		for (const tool of tools) {
			const before = await activate(page, tool);
			await page.evaluate(() => window.Layers.Base_gui.GUI_preview.zoom(100));
			await next_frame(page);
			const color = await page.evaluate(() => window.AppConfig.COLOR);
			await gesture([[[cx - 40, cy], [cx - 100, cy]], [[cx + 40, cy], [cx + 100, cy]]], { delay: 30 });
			const { zoom, world } = await get_view(page);
			expect(zoom, tool).toBeCloseTo(2.5, 1);
			await gesture([[[cx - 40, cy], [cx - 80, cy - 60]], [[cx + 40, cy], [cx, cy - 60]]], { delay: 30 });
			const after = await get_view(page);
			expect(after.zoom, tool).toBeCloseTo(zoom, 2);
			expect(Math.abs(after.world.x - world.x - 40 / zoom), tool).toBeLessThan(1);
			expect(Math.abs(after.world.y - world.y - 60 / zoom), tool).toBeLessThan(1);
			const state = await h.wait_idle(page);
			expect(state.document, tool).toEqual(before.document);
			expect(state.history, tool).toBe(before.history);
			expect(await page.evaluate(() => window.AppConfig.COLOR), tool).toBe(color);
		}
		expect(report.errors).toEqual([]);
	});
}

test('point under fingers stays there', async ({ page }) => {
	const { report, send, cx, cy } = await setup(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_preview.zoom(200));
	await next_frame(page);
	const x = cx + 50, y = cy - 80;
	const before = await to_document(page, x, y);
	await send('touchStart', [[x - 30, y], [x + 30, y]]);
	for (const size of [35, 45, 60, 50, 40]) {
		await send('touchMove', [[x - size, y], [x + size, y]]);
		await next_frame(page);
		const now = await to_document(page, x, y);
		expect(Math.abs(now.x - before.x)).toBeLessThan(1);
		expect(Math.abs(now.y - before.y)).toBeLessThan(1);
	}
	await send('touchEnd', []);
	expect(report.errors).toEqual([]);
});

test('one finger paints: stroke, short stroke, tap; second finger later is ignored', async ({ page }) => {
	const { report, gesture, send, tap, cx, cy } = await setup(page);
	let before = await activate(page, 'brush');
	const check = async (name) => {
		const after = await h.wait_idle(page);
		expect(after.history - before.history, name).toBe(1);
		before = after;
	};
	const get_strokes = () => page.evaluate(() => window.AppConfig.layer.data.length);

	await gesture([[[cx - 80, cy], [cx + 80, cy]]], { steps: 20 });
	await check('stroke');
	const points = await page.evaluate(() => window.AppConfig.layer.data.at(-1));
	expect(points.at(-1)[0] - points[0][0], 'nothing is lost at start').toBeCloseTo(160, 0);
	await gesture([[[cx - 80, cy + 40], [cx - 60, cy + 40]]], { steps: 2 });
	await check('short');
	await tap(cx, cy + 80);
	await check('tap paints once');
	expect(await get_strokes()).toBe(3);

	//hold time ends in the middle of event
	await page.evaluate(() => {
		window.addEventListener('pointermove', () => {
			for (const start = performance.now(); performance.now() - start < 40;);
		}, true);
		const set_timeout = window.setTimeout;
		window.setTimeout = (run, time) => set_timeout(run, time == 100 ? 1000 : time);
	});
	await send('touchStart', [[cx - 80, cy - 100]]);
	for (let i = 1; i <= 8; i++) {
		await send('touchMove', [[cx - 80 + i * 20, cy - 100]]);
		await page.waitForTimeout(20);
	}
	await send('touchEnd', []);
	await check('released by move');
	const slow = await page.evaluate(() => window.AppConfig.layer.data.at(-1));
	expect(slow.at(-1)[0] - slow[0][0]).toBeCloseTo(160, 0);

	const { zoom } = await get_view(page);
	await send('touchStart', [[cx - 80, cy - 60]]);
	await page.waitForTimeout(350);
	await send('touchMove', [[cx - 40, cy - 60]]);
	await send('touchStart', [[cx - 40, cy - 60], [cx + 60, cy + 100]]);
	await send('touchMove', [[cx, cy - 60], [cx + 90, cy + 140]]);
	await send('touchEnd', []);
	await check('second finger');
	expect(await get_strokes()).toBe(5);
	expect((await get_view(page)).zoom).toBe(zoom);
	expect(report.errors).toEqual([]);
});

test('layer follows finger: start of each drag, also of layer that was not active', async ({ page }) => {
	const { report, send, cx, cy } = await setup(page);
	await page.evaluate(async () => {
		window.AppConfig.SNAP = false;
		//first image sets size of document, it is empty
		for (const [name, width, height] of [['document', 400, 500], ['a', 100, 100], ['b', 100, 100]]) {
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			if (name != 'document') canvas.getContext('2d').fillRect(0, 0, width, height);
			await window.Layers.insert({ type: 'image', name, data: canvas.toDataURL() });
		}
	});
	await activate(page, 'select');
	const get_position = (name) => page.evaluate((name) => {
		const { x, y } = window.AppConfig.layers.find((layer) => layer.name == name);
		return { x, y };
	}, name);
	//layers under fingers, far from each other
	const place = async (name, page_x, page_y) => {
		const { x, y } = await to_document(page, page_x, page_y);
		await page.evaluate(({ name, x, y }) => {
			const layer = window.AppConfig.layers.find((layer) => layer.name == name);
			Object.assign(layer, { x: Math.round(x) - 50, y: Math.round(y) - 50 });
			window.AppConfig.need_render = true;
		}, { name, x, y });
	};
	const { zoom } = await get_view(page);
	await place('a', cx - 60, cy - 100);
	await place('b', cx + 60, cy + 100);
	await next_frame(page);

	const starts = { a: [cx - 60, cy - 100], b: [cx + 60, cy + 100] };
	//hold - finger waits until tool gets the touch, 0 - whole drag is shorter than that
	for (const [name, hold] of [['b', 0], ['a', 0], ['b', 120], ['a', 120], ['a', 0], ['b', 0]]) {
		const title = name + ' ' + hold;
		const other = name == 'a' ? 'b' : 'a';
		const before = await get_position(name);
		const other_before = await get_position(other);
		const [x, y] = starts[name];
		const check = async (part, dx, dy) => {
			const now = await get_position(name);
			expect(Math.abs(now.x - before.x - dx / zoom), title + part).toBeLessThanOrEqual(1);
			expect(Math.abs(now.y - before.y - dy / zoom), title + part).toBeLessThanOrEqual(1);
			expect(await get_position(other), title + part).toEqual(other_before);
		};
		await send('touchStart', [[x, y]]);
		await send('touchMove', [[x + 10, y + 5]]);
		await send('touchMove', [[x + 20, y + 10]]);
		if (hold) {
			await page.waitForTimeout(hold);
			await send('touchMove', [[x + 24, y + 12]]);
			await next_frame(page);
			await check(' while moving', 24, 12);
		}
		await send('touchMove', [[x + 30, y + 15]]);
		await send('touchEnd', []);
		await h.wait_idle(page);
		await check(' after', 30, 15);
		starts[name] = [x + 30, y + 15];
	}
	expect(report.errors).toEqual([]);
});

test('header: undo, redo, one drawer at a time, tap outside does not paint', async ({ page }) => {
	const { report, tap, gesture, cx, cy } = await setup(page);
	const initial = await activate(page, 'brush');
	await gesture([[[cx - 50, cy], [cx + 50, cy]]]);
	const painted = await h.wait_idle(page);
	await page.tap('#undo_button');
	expect((await h.wait_idle(page)).document).toEqual(initial.document);
	await expect(page.locator('#redo_button')).toHaveAttribute('aria-disabled', 'false');
	await page.tap('#redo_button');
	expect((await h.wait_idle(page)).document).toEqual(painted.document);
	await expect(page.locator('#redo_button')).toHaveAttribute('aria-disabled', 'true');

	const left = page.locator('.sidebar_left');
	const right = page.locator('.sidebar_right');
	await page.tap('#left_mobile_menu_button');
	await expect(left).toHaveClass(/active/);
	await page.tap('#mobile_menu_button');
	await expect(left).not.toHaveClass(/active/);
	await expect(right).toHaveClass(/active/);
	await tap(30, cy);
	await expect(right).not.toHaveClass(/active/);

	await page.tap('.more_button');
	await expect(page.locator('.more_popup')).toBeVisible();
	await tap(30, cy + 200);
	await expect(page.locator('.more_popup')).toBeHidden();

	//mouse on small screen
	await page.tap('#mobile_menu_button');
	await page.mouse.click(30, cy);
	await expect(right).not.toHaveClass(/active/);
	expect((await h.wait_idle(page)).history).toBe(painted.history);
	await page.mouse.click(30, cy);
	expect((await h.wait_idle(page)).history, 'next click paints').toBe(painted.history + 1);

	await page.tap('#left_mobile_menu_button');
	await page.tap('#tools_container #erase');
	await expect(left).not.toHaveClass(/active/);
	await expect.poll(() => page.evaluate(() => window.AppConfig.TOOL.name)).toBe('erase');

	//shapes: closed after shape is chosen
	await page.tap('#left_mobile_menu_button');
	await page.tap('#tools_container #shape');
	await page.tap('#shapes_menu [data-key="ellipse"]');
	await expect(left).not.toHaveClass(/active/);
	await expect.poll(() => page.evaluate(() => window.AppConfig.TOOL.name)).toBe('ellipse');
	expect(report.errors).toEqual([]);
});

test('menu: one button, levels with way back, every item fits', async ({ page }) => {
	const { report, tap, cy } = await setup(page);
	const before = await activate(page, 'brush');
	const bar = page.locator('.menu_bar');
	await expect(bar).toBeHidden();
	await page.tap('#main_menu_button');
	await expect(bar).toBeVisible();
	await page.tap('#main_menu_0_0');
	const items = page.locator('.menu_dropdown').last().locator('a');
	await expect(items.first()).toHaveClass('menu_back');
	await page.locator('.menu_dropdown a[aria-haspopup="true"]').first().tap();
	await expect(page.locator('.menu_dropdown')).toHaveCount(2);
	for (const box of await items.evaluateAll((list) => list.map((item) => item.getBoundingClientRect().toJSON()))) {
		expect(box.left).toBeGreaterThanOrEqual(0);
		expect(box.right).toBeLessThanOrEqual(390);
		expect(box.height).toBeGreaterThanOrEqual(44);
	}
	await items.first().tap();
	await expect(page.locator('.menu_dropdown')).toHaveCount(1);
	await items.first().tap();
	await expect(page.locator('.menu_dropdown')).toHaveCount(0);
	await expect(bar).toBeVisible();

	await tap(370, cy + 250);
	await expect(bar).toBeHidden();
	expect((await h.wait_idle(page)).history).toBe(before.history);

	//item of second level
	await page.tap('#main_menu_button');
	await bar.locator('a', { hasText: 'Image' }).tap();
	await page.locator('.menu_dropdown a', { hasText: 'Resize' }).tap();
	await expect(page.locator('#popups .popup')).toBeVisible();
	await expect(bar).toBeHidden();
	expect(report.errors).toEqual([]);
});

test('handles are grabbed near them, also of rotated object', async ({ page }) => {
	const { report, gesture } = await setup(page);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = canvas.height = 150;
		canvas.getContext('2d').fillRect(0, 0, 150, 150);
		await window.Layers.insert({ name: 'Box', type: 'image', data: canvas, x: 80, y: 150, width: 150, height: 150,
			width_original: 150, height_original: 150 }, false);
	});
	await activate(page, 'select');
	const to_page = (x, y) => page.evaluate(({ x, y }) => {
		const offset = window.Layers.Base_gui.canvas_offset;
		const world = window.Layers.get_world_coords(0, 0);
		return [(x - world.x) * window.AppConfig.ZOOM + offset.x, (y - world.y) * window.AppConfig.ZOOM + offset.y];
	}, { x, y });
	const drag = async (x, y, dx, dy) => {
		const from = await to_page(x, y);
		await gesture([[from, [from[0] + dx, from[1] + dy]]]);
		await h.wait_idle(page);
		return (await get_layers(page)).at(-1);
	};
	let layer = await drag(230 + 18, 300 + 14, 30, 30);
	expect(layer).toMatchObject({ x: 80, y: 150, width: 180, height: 180 });
	layer = await drag(170, 240, 10, 40);
	expect(layer.width, 'inside: moved').toBe(180);
	expect(layer.y).toBeGreaterThan(160);

	//rotated by 90: bottom right handle is at bottom left
	await page.evaluate(() => { window.AppConfig.layer.rotate = 90; window.AppConfig.need_render = true; });
	await next_frame(page);
	const before = (await get_layers(page)).at(-1);
	layer = await drag(before.x - 15, before.y + before.height + 15, -20, 20);
	expect(layer.width).toBeGreaterThan(before.width);
	expect(report.errors).toEqual([]);
});

test('controls are big enough', async ({ page }) => {
	const { report } = await setup(page);
	const get_small = (selector, size) => page.locator(selector).evaluateAll((list, size) => list
		.map((item) => [item.id || item.className || item.textContent, item.getBoundingClientRect()])
		.filter(([, rect]) => rect.width > 0 && (rect.width < size || rect.height < size))
		.map(([name, rect]) => name + ' ' + Math.round(rect.width) + 'x' + Math.round(rect.height)), size);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	expect(await get_small('.mobile_menu button', 44)).toEqual([]);
	await page.tap('#left_mobile_menu_button');
	expect(await get_small('#tools_container .item', 44)).toEqual([]);
	await page.tap('#mobile_menu_button');
	expect(await get_small('.layers_toolbar button, #toggle_preview button, #layers_base .visibility', 32)).toEqual([]);
	await expect(page.locator('#action_attributes > .item#size, #action_attributes > .item #size').first(), 'size of brush is not in popup').toBeVisible();
	await page.tap('.more_button');
	expect(await get_small('#action_attributes button, #action_attributes select', 34)).toEqual([]);
	expect(report.errors).toEqual([]);
});

for (const width of [390, 820]) {
	test('top bar has same height for every tool, canvas does not move: ' + width, async ({ page }) => {
		await page.setViewportSize({ width, height: 780 });
		const { report } = await setup(page);
		const heights = {};
		for (const tool of h.get_tool_names().filter((name) => name != 'media' && name != 'shape')) {
			await activate(page, tool);
			const height = await page.evaluate(() => document.getElementById('main_wrapper').getBoundingClientRect().top);
			(heights[height] ??= []).push(tool);
		}
		expect(Object.keys(heights).length, JSON.stringify(heights)).toBe(1);
		expect(report.errors).toEqual([]);
	});
}
