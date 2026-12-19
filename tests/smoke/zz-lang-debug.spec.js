const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

test('old cookie language, switch to en, reload', async ({ page, context }) => {
	await context.addCookies([{ name: 'config', value: JSON.stringify({ language: 'de' }), url: 'http://localhost:8123/' }]);
	const errors = [];
	page.on('pageerror', e => errors.push(String(e)));
	page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
	await page.goto('/');
	const menu_item = page.locator('#main_menu a').filter({ hasText: /^(Image|Bild)$/ }).first();
	await expect(menu_item).toHaveText('Bild');
	console.log('cookie before:', await page.evaluate(() => document.cookie));

	//real clicks through menu
	await page.locator('#main_menu a').filter({ hasText: /^(Tools|Werkzeuge|Extras)$/ }).first().click();
	await page.locator('#main_menu a, #main_menu li').filter({ hasText: /^(Language|Sprache)$/ }).first().click();
	await page.locator('#main_menu a').filter({ hasText: /^English$/ }).first().click();
	await page.waitForTimeout(500);
	console.log('after click text:', await menu_item.textContent());
	console.log('cookie after:', await page.evaluate(() => document.cookie));

	await page.reload();
	await page.waitForTimeout(1500);
	console.log('after reload text:', await menu_item.textContent());
	console.log('errors:', errors);
});
