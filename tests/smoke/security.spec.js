/*
 * Files from other websites (?image=https://.../file.json) must not run code. Ids of layers and filters are written into
 * HTML of layers panel, so file/open.js load_document() accepts only numbers.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PAYLOAD = '"><img src=x onerror="window.__xss=1">';

function create_document(layer) {
	return {
		info: { width: 100, height: 100, version: '4.16.0' },
		layers: [Object.assign({ name: 'a', type: 'image', x: 0, y: 0, width: 1, height: 1, width_original: 1,
			height_original: 1, visible: true, opacity: 100, order: 1, filters: [] }, layer)],
		data: [{ id: layer.id, data: PNG }],
	};
}

/** opens document from address of other website, returns layers */
async function open_remote(page, json) {
	await page.route('https://other.test/**', (route) => route.fulfill({
		contentType: 'application/json',
		headers: { 'Access-Control-Allow-Origin': '*' },
		body: JSON.stringify(json),
	}));
	await h.open_app(page);
	await page.evaluate(() => window.FileOpen.open_resource('https://other.test/file.json'));
	await page.waitForTimeout(1500);
	await h.wait_idle(page);
	return page.evaluate(() => window.AppConfig.layers.map((layer) => ({
		id: layer.id,
		name: layer.name,
		filters: layer.filters.map((filter) => filter.id),
	})));
}

const ATTACKS = {
	'layer id': create_document({ id: '1' + PAYLOAD }),
	'filter id': create_document({ id: 1, filters: [{ id: PAYLOAD, name: 'blur', params: { value: 1 } }] }),
};

for (const [name, json] of Object.entries(ATTACKS)) {
	test('file with HTML in ' + name + ' is not opened', async ({ page }) => {
		var layers = await open_remote(page, json);
		expect(await page.evaluate(() => window.__xss)).toBeUndefined();
		expect(layers.some((layer) => layer.name == 'a')).toBe(false);
		expect(await h.get_alert_errors(page)).toContain('Sorry, image could not be loaded.');
	});
}

test('HTML in name of unknown layer property is shown as text', async ({ page }) => {
	await open_remote(page, create_document({ id: 1, [PAYLOAD]: 1 }));
	expect(await page.evaluate(() => window.__xss)).toBeUndefined();
	await expect(page.locator('.notification img')).toHaveCount(0);
	expect(await h.get_alert_errors(page)).toContain('Error: wrong key: ' + PAYLOAD);
});

test('ids written as text are opened as numbers', async ({ page }) => {
	var json = create_document({ id: '7', parent_id: 'x', filters: [{ id: '5', name: 'blur', params: { value: 1 } }] });
	json.info.layer_active = '7';
	var layers = await open_remote(page, json);
	expect(layers).toEqual([{ id: 7, name: 'a', filters: [5] }]);
	expect(await page.evaluate(() => window.AppConfig.layer.id)).toBe(7);
});
