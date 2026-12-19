/*
 * Effects > Effect browser: lists effects of Effects menu with their menu titles, search filters them, click and
 * Enter open dialog of effect.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

async function open_browser(page) {
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'effects/browser.browser',
		{ target: 'effects/browser.browser' }));
	await expect(page.locator('#popups .effects_search')).toBeFocused();
}

test('effect browser lists menu effects, search and click open effect', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await open_browser(page);

	const items = page.locator('#popups .effects_browser .item[data-target]');
	const visible = () => items.evaluateAll((nodes) => nodes.filter((node) => !node.hidden).length);
	const targets = await items.evaluateAll((nodes) => nodes.map((node) => node.dataset.target));
	expect(targets).not.toContain('effects/common/shadow.shadow'); //not in menu
	expect(targets).toContain('effects/common/invert.invert');
	expect(targets.length).toBeGreaterThan(30);
	await expect(page.locator('#popups .item[data-target="effects/instagram/xpro2.xpro2"] .preview-item-title'))
		.toHaveText('X-Pro II');
	//thumbnails keep proportions of active layer
	const [width, height] = await page.locator('#popups canvas[data-target="effects/edge.edge"]')
		.evaluate((canvas) => [canvas.width, canvas.height]);
	const ratio = await page.evaluate(() => {
		var image = window.Layers.convert_layer_to_canvas();
		return image.width / image.height;
	});
	expect(width == 150 || height == 120).toBe(true);
	expect(Math.abs(width / height - ratio)).toBeLessThan(0.02);

	//search
	const search = page.locator('#popups .effects_search');
	await search.fill('blur');
	expect(await visible()).toBe(4); //Gaussian, Lens, Motion, Zoom Blur
	await search.fill('nothing like this');
	await expect(page.locator('#popups .effects_empty')).toBeVisible();
	await search.fill('negat');
	expect(await visible()).toBe(1);
	await search.press('Enter');
	await expect(page.locator('#popups .popup h2')).toContainText('Invert');
	await page.keyboard.press('Escape');

	//click
	await open_browser(page);
	await page.locator('#popups .item[data-target="effects/vignette.vignette"]').click();
	await expect(page.locator('#popups .popup h2')).toContainText('Vignette');
	await page.keyboard.press('Escape');

	expect(report.errors).toEqual([]);
});

test('black and white dithering keeps brightness', async ({ page }) => {
	await h.open_app(page);
	const result = await page.evaluate(() => {
		var module = window.Layers.Base_gui.modules['effects/black_and_white'];
		var averages = [];
		for (var grey of [40, 128, 200]) {
			var data = new ImageData(64, 64);
			for (var i = 0; i < data.data.length; i += 4) {
				data.data.set([grey, grey, grey, 255], i);
			}
			module.change(data, { level: 127, dithering: true });
			var sum = 0;
			for (var i = 0; i < data.data.length; i += 4) sum += data.data[i];
			averages.push(sum / (data.data.length / 4));
		}
		return averages;
	});
	expect(Math.abs(result[0] - 40)).toBeLessThan(4);
	expect(Math.abs(result[1] - 128)).toBeLessThan(4);
	expect(Math.abs(result[2] - 200)).toBeLessThan(4);
});

test('blur preview radius is scaled like preview image', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_menu.emit('select_target', 'effects/common/blur.blur',
		{ target: 'effects/common/blur.blur' }));
	await expect(page.locator('#popups .popup h2')).toContainText('Blur');
	const result = await page.evaluate(() => {
		var module = window.Layers.Base_gui.modules['effects/common/blur'];
		var scale = window.POP.preview_scale;
		var source = window.Layers.convert_layer_to_canvas();
		return {
			scale: [scale.x, scale.y],
			expected: [225 / source.width, 200 / source.height],
			real: module.get_css({ value: 10 }),
			small: module.get_css({ value: 10 }, { x: 0.5, y: 0.5 }),
		};
	});
	expect(result.scale).toEqual(result.expected);
	expect(result.real).toBe('blur(10px)');
	expect(result.small).toBe('blur(5px)');
	await page.keyboard.press('Escape');
	expect(report.errors).toEqual([]);
});
