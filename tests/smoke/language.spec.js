/*
 * Language dictionaries are loaded on demand (separate chunks), check switching works.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

test('switch language: lt, de, back to en', async ({ page }) => {
	const report = await h.open_app(page);
	const menu_item = page.locator('#main_menu a').filter({ hasText: /^(Image|Vaizdas|Bild)$/ }).first();
	await expect(menu_item).toHaveText('Image');

	const select_language = (code) => page.evaluate((code) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', 'tools/translate.translate', {
			target: 'tools/translate.translate',
			parameter: code,
		});
	}, code);

	await select_language('lt');
	await expect(menu_item).toHaveText('Vaizdas');

	await select_language('de');
	await expect(menu_item).toHaveText('Bild');

	await select_language('en');
	await expect(menu_item).toHaveText('Image');

	expect(report.errors).toEqual([]);
});

test('language from URL is applied on load', async ({ page }) => {
	await page.goto('/?lang=lt');
	await expect(page.locator('#main_menu a').filter({ hasText: /^(Image|Vaizdas)$/ }).first()).toHaveText('Vaizdas');
});
