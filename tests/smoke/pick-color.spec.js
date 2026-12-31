/*
 * Pick color tool (tools/pick_color.js): active layer or all layers, sample size average, transparent place,
 * outside of document, mask edit (gray), clipboard notification.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const get_color = (page) => page.evaluate(() => [window.AppConfig.COLOR, window.AppConfig.ALPHA]);
const set_params = (page, params) => page.evaluate((params) => {
	var attributes = window.AppConfig.TOOLS.find((tool) => tool.name == 'pick_color').attributes;
	for (var key in params) {
		if (typeof attributes[key] == 'object') attributes[key].value = params[key];
		else attributes[key] = params[key];
	}
}, params);
//color sampled by tool at document point, or null
const sample = (page, x, y) => page.evaluate(({ x, y }) => {
	var tool = window.Layers.Base_gui.GUI_tools.tools_modules.pick_color.object;
	var params = tool.getParams();
	return tool.get_color(x, y, parseInt(params.sample_size.value) || 1, params.sample_all_layers);
}, { x, y });

//clicks document point with mouse
async function click(page, x, y) {
	const point = await page.evaluate(({ x, y }) => {
		var Layers = window.Layers;
		var origin = Layers.get_world_coords(0, 0);
		var scale = Layers.get_world_coords(100, 0).x - origin.x;
		var offset = Layers.Base_gui.canvas_offset;
		return { x: (x + 0.5 - origin.x) / scale * 100 + offset.x, y: (y + 0.5 - origin.y) / scale * 100 + offset.y };
	}, { x, y });
	await page.mouse.click(point.x, point.y);
	await h.wait_idle(page);
}

async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		var config = window.AppConfig;
		function make(width, height, draw) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			draw(canvas.getContext('2d'));
			return canvas.toDataURL();
		}
		var background = make(config.WIDTH, config.HEIGHT, (ctx) => {
			ctx.fillStyle = '#0000ff';
			ctx.fillRect(0, 0, config.WIDTH, config.HEIGHT);
		});
		//left half red, right half green, bottom rows transparent
		var top = make(20, 30, (ctx) => {
			ctx.fillStyle = '#ff0000';
			ctx.fillRect(0, 0, 10, 20);
			ctx.fillStyle = '#00ff00';
			ctx.fillRect(10, 0, 10, 20);
		});
		await window.Layers.insert({ name: 'Blue', type: 'image', data: background });
		await window.Layers.insert({ name: 'Top', type: 'image', data: top, x: 10, y: 10 });
	});
	await h.wait_idle(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('pick_color'));
	await page.evaluate(() => window.Layers.Base_gui.GUI_colors.set_color({ hex: '#123456', a: 255 }));
	return report;
}

test('active layer, all layers, transparent, outside', async ({ page }) => {
	const report = await setup(page);
	const before = await h.get_state(page);

	await click(page, 12, 12);
	expect(await get_color(page)).toEqual(['#ff0000', 255]);
	await click(page, 25, 12);
	expect(await get_color(page)).toEqual(['#00ff00', 255]);

	//transparent part of active layer and outside of it: color stays
	await click(page, 15, 35);
	await click(page, 100, 100);
	expect(await get_color(page)).toEqual(['#00ff00', 255]);
	expect(await sample(page, -5, 12)).toBeNull();
	expect(await sample(page, 12, 100000)).toBeNull();

	//all layers
	await set_params(page, { sample_all_layers: true });
	await click(page, 100, 100);
	expect(await get_color(page)).toEqual(['#0000ff', 255]);
	expect(await sample(page, 15, 35)).toEqual([0, 0, 255, 255]);

	//no active layer
	await page.evaluate(() => { window.AppConfig.layer = null; });
	expect(await sample(page, 12, 12)).toEqual([255, 0, 0, 255]);

	expect(await h.get_state(page), 'picking changes nothing in document').toEqual(before);
	expect(report.errors).toEqual([]);
});

test('sample size averages area, transparent pixels count less', async ({ page }) => {
	const report = await setup(page);
	await set_params(page, { sample_size: '3x3' });
	//document x 19 red, 20 and 21 green
	expect(await sample(page, 20, 15)).toEqual([85, 170, 0, 255]);
	//bottom row of 3x3 is transparent: color without it, alpha 2/3
	expect(await sample(page, 12, 29)).toEqual([255, 0, 0, 170]);
	//area on document edge is cut
	await set_params(page, { sample_size: '101x101', sample_all_layers: true });
	expect(await sample(page, 0, 0)).not.toBeNull();
	expect(report.errors).toEqual([]);
});

test('mask edit picks gray of mask', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Selection.select_rect(10, 10, 5, 30));
	await page.evaluate(() => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', 'layer/mask.add', { target: 'layer/mask.add' });
	});
	await h.confirm_popups(page);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Layers.is_mask_edit())).toBe(true);
	expect(await sample(page, 12, 12)).toEqual([255, 255, 255, 255]);
	expect(await sample(page, 25, 12)).toEqual([0, 0, 0, 255]);
	//transparent pixels of layer: mask is still visible there
	expect(await sample(page, 12, 35)).toEqual([255, 255, 255, 255]);
	expect(report.errors).toEqual([]);
});

test('clipboard only if enabled, with notification', async ({ page }) => {
	const report = await setup(page);
	const notifications = page.locator('.notification');
	await click(page, 12, 12);
	await page.waitForTimeout(300);
	await expect(notifications).toHaveCount(0);

	await set_params(page, { copy_to_clipboard: true });
	await click(page, 25, 12);
	//allowed or blocked by browser: user is told in both cases
	await expect(notifications.filter({ hasText: /clipboard/i }).first()).toBeVisible();
	expect(report.errors).toEqual([]);
});
