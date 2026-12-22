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

const get_text = (page, text) => page.evaluate((text) => window.Layers.Base_gui.Tools_translate.get_text(text), text);
const get_config = async (page) => {
	const cookie = (await page.context().cookies()).find((c) => c.name == 'config');
	return JSON.parse(cookie.value);
};

test('English (UK) has no text of other languages', async () => {
	const dictionary = require('../../src/js/languages/en-gb.json');
	expect(Object.values(dictionary).filter((text) => /[^\u0000-\u024F\u2000-\u22FF]/.test(text))).toEqual([]);
});

test('menu item English (UK) is saved and applied after reload', async ({ page }) => {
	const report = await h.open_app(page);
	for (const name of ['Tools', 'Language', 'English (UK)']) {
		await page.locator('#main_menu a').filter({ hasText: new RegExp('^\\s*' + name.replace(/[()]/g, '\\$&') + '\\s*$') }).click();
	}
	await expect.poll(() => get_text(page, 'Colors')).toBe('Colours');
	expect((await get_config(page)).lang).toBe('en-gb');

	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('lang', 'en-gb');
	await expect.poll(() => get_text(page, 'Colors')).toBe('Colours');
	expect(report.errors).toEqual([]);
});

for (const code of ['en-GB', 'en_gb', 'uk']) {
	test('English (UK) from URL: ' + code, async ({ page }) => {
		await page.goto('/?lang=' + code);
		await expect(page.locator('html')).toHaveAttribute('lang', 'en-gb');
		await expect.poll(() => get_text(page, 'Colors')).toBe('Colours');
	});
}

for (const [old_code, code] of [['uk', 'en-gb'], ['lt', 'lt']]) {
	test('language saved by old version is migrated: ' + old_code, async ({ page, baseURL }) => {
		await page.context().addCookies([{
			name: 'config', value: JSON.stringify({ language: old_code, other: 1 }), url: baseURL,
		}]);
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('lang', code);
		expect(await get_config(page)).toEqual(expect.objectContaining({ lang: code, other: 1 }));
		expect(await get_config(page)).not.toHaveProperty('language');
	});
}

test('"uk" saved by this version is not changed to English (UK)', async ({ page, baseURL }) => {
	await page.context().addCookies([{ name: 'config', value: JSON.stringify({ lang: 'uk' }), url: baseURL }]);
	await page.goto('/?lang=en');
	expect((await get_config(page)).lang).toBe('uk');
});
