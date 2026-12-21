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

test('right-to-left language sets page direction', async ({ page }) => {
	const report = await h.open_app(page);
	const html = page.locator('html');

	const select_language = (code) => page.evaluate((code) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', 'tools/translate.translate', {
			target: 'tools/translate.translate',
			parameter: code,
		});
	}, code);

	await select_language('ar');
	await expect(html).toHaveAttribute('dir', 'rtl');
	await expect(html).toHaveAttribute('lang', 'ar');
	//spatial layout stays left-to-right: tools on the left
	const box = await page.locator('#tools_container').boundingBox();
	expect(box.x).toBeLessThan(100);

	await select_language('en');
	await expect(html).toHaveAttribute('dir', 'ltr');

	expect(report.errors).toEqual([]);
});

test('labels with colon or ellipsis use translation of text without it', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(() => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', 'tools/translate.translate', {
			target: 'tools/translate.translate',
			parameter: 'de',
		});
	});
	await expect(page.locator('#main_menu a').filter({ hasText: /^(Image|Bild)$/ }).first()).toHaveText('Bild');

	const texts = await page.evaluate(() => {
		const translate = window.Layers.Base_gui.Tools_translate;
		return ['Opacity', 'Opacity:', 'Saving file', 'Saving file...', 'Unknown text:'].map((t) => translate.get_text(t));
	});
	expect(texts[1]).toBe(texts[0] + ':');
	expect(texts[3]).toBe(texts[2] + '...');
	expect(texts[0]).not.toBe('Opacity');
	expect(texts[4]).toBe('Unknown text:');

	expect(report.errors).toEqual([]);
});
