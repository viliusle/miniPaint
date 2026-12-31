/*
 * Notifications (libs/notify.js): closing by time, click and dismiss(), content, listener of errors, place on screen.
 */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const h = require('./helpers.js');

const SOURCE = path.join(__dirname, '../../src/js/libs/notify.js');

/** module is not global in the app: its source is added to the page, with styles of the app */
async function setup(page) {
	const report = await h.open_app(page);
	const code = fs.readFileSync(SOURCE, 'utf8').replace('export default', 'window.__notify =');
	await page.addScriptTag({ content: '(() => {' + code + '})();' });
	return report;
}

const items = (page) => page.locator('.notification');

test('types, order and place on screen', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => ['error', 'warning', 'success', 'message'].forEach((type) => window.__notify[type](type + ' <b>text</b>', 0)));
	await expect(items(page)).toHaveText(['error text', 'warning text', 'success text', 'message text']);
	await expect(page.locator('.notification b')).toHaveCount(4);
	var colors = await items(page).evaluateAll((list) => list.map((item) => getComputedStyle(item).backgroundColor));
	expect(new Set(colors).size).toBe(4);
	//after opening animation
	await expect.poll(async () => {
		var box = await items(page).last().boundingBox();
		return [box.x + box.width, box.y + box.height];
	}).toEqual([1390, 890]);
	expect(report.errors).toEqual([]);
});

test('closed by time, 0 stays open', async ({ page }) => {
	await setup(page);
	await page.evaluate(() => {
		window.__notify.message('short', 0.5);
		window.__notify.message('default');
		window.__notify.message('stays', 0);
	});
	await expect(items(page)).toHaveText(['default', 'stays'], { timeout: 2500 });
	await expect(items(page)).toHaveText(['stays'], { timeout: 7000 });
});

test('closed by click and dismiss(), ondismiss can stop it', async ({ page }) => {
	await setup(page);
	await page.evaluate(() => {
		window.__clicked = window.__notify.message('clicked', 0);
		window.__dismissed = window.__notify.message('dismissed', 0);
		window.__blocked = window.__notify.message('blocked', 0);
		window.__blocked.ondismiss = () => window.__is_done === true;
		window.__dismissed.dismiss();
		window.__dismissed.dismiss();
	});
	await items(page).filter({ hasText: 'clicked' }).click();
	await items(page).filter({ hasText: 'blocked' }).click();
	await expect(items(page)).toHaveText(['blocked']);
	await page.evaluate(() => {
		window.__is_done = true;
		window.__blocked.dismiss();
	});
	await expect(items(page)).toHaveCount(0);
});

test('content is HTML or element and can be changed, errors are listened', async ({ page }) => {
	await setup(page);
	const heard = await page.evaluate(() => {
		var heard = [];
		window.__notify.on_error((content) => heard.push(content));
		var element = document.createElement('i');
		element.textContent = '<b>';
		window.__notify.message(element, 0);
		window.__notify.message('0%', 0).setContent('<u>50%</u>');
		window.__notify.warning('warning', 0);
		window.__notify.error('error', 0);
		return heard;
	});
	expect(heard).toEqual(['error']);
	await expect(items(page)).toHaveText(['<b>', '50%', 'warning', 'error']);
	await expect(page.locator('.notification u')).toHaveCount(1);
});
