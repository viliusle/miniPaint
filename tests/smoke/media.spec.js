/*
 * Search images tool. Service is mocked: tests do not use network.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const svg = (width, height) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
	+ '<rect width="100%" height="100%" fill="#3080c0"/></svg>';

/**
 * @returns {Promise<{searches: string[], images: string[]}>} requests: "query:page" and file names
 */
async function mock_service(page) {
	const requests = { searches: [], images: [] };
	await page.route('https://pixabay.com/**', async (route) => {
		const url = new URL(route.request().url());
		const headers = { 'access-control-allow-origin': '*' };
		if (url.pathname.startsWith('/get/')) {
			const name = url.pathname.split('/').pop();
			requests.images.push(name);
			const size = name.includes('_1280') ? [1280, 960] : [453, 340];
			await route.fulfill({ headers, contentType: 'image/svg+xml', body: svg(...size) });
			return;
		}
		requests.searches.push(url.searchParams.get('q') + ':' + url.searchParams.get('page'));
		const hits = Array.from({ length: 10 }, (_, i) => ({
			pageURL: 'https://pixabay.com/photos/' + i + '/',
			tags: 'forest, "tree"',
			webformatURL: 'https://pixabay.com/get/image' + i + '_640.jpg',
			webformatWidth: i % 3 == 0 ? 480 : 640,
			webformatHeight: i % 3 == 0 ? 640 : 480,
			largeImageURL: 'https://pixabay.com/get/image' + i + '_1280.jpg',
			user: i == 0 ? '<b>Author</b>' : 'Author' + i,
		}));
		await route.fulfill({ headers, json: { total: 500, totalHits: 500, hits } });
	});
	return requests;
}

async function search(page, query) {
	await page.locator('#pop_data_query').fill(query);
	await page.locator('[data-id="popup_ok"]').click();
}

test('search images: previews, credit, paging and large image', async ({ page }) => {
	const requests = await mock_service(page);
	const report = await h.open_app(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('media'));

	await search(page, 'forest');
	const items = page.locator('.media-results .item');
	await expect(items).toHaveCount(10);
	await expect(page.locator('.media-credit a')).toHaveAttribute('href', 'https://pixabay.com/');
	await expect(items.first().locator('a')).toHaveText('<b>Author</b>');
	await expect(items.first().locator('a')).toHaveAttribute('href', 'https://pixabay.com/photos/0/');
	await expect(items.first().locator('img')).toHaveAttribute('src', /image0_340\.jpg$/);

	//images of first row have same height
	const boxes = await items.locator('img').evaluateAll((list) => list.map((img) => {
		const box = img.getBoundingClientRect();
		return { top: Math.round(box.top), height: box.height };
	}));
	const row = boxes.filter((box) => box.top == boxes[0].top);
	expect(row.length).toBeGreaterThan(1);
	for (const box of row) {
		expect(Math.abs(box.height - row[0].height)).toBeLessThan(3);
	}

	//other page, then new search starts from first page
	await page.locator('#media_paging button[data-value="5"]').click();
	await expect(page.locator('#media_paging button.selected')).toHaveText('5');
	await search(page, 'sea');
	await expect(page.locator('#media_paging button.selected')).toHaveText('1');
	expect(requests.searches).toEqual(['forest:1', 'forest:5', 'sea:1']);

	await page.locator('.media-results .item img').nth(1).click();
	await page.waitForFunction(() => window.AppConfig.layer?.width_original == 1280);
	expect(requests.images).toContain('image1_1280.jpg');
	expect(report.errors).toEqual([]);
});

test('image is fitted when only height, or only width of it is bigger, document is not changed', async ({ page }) => {
	await mock_service(page);
	const report = await h.open_app(page);
	const get_size = () => page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT]);

	for (const size of [[1280, 500], [1600, 500], [700, 960], [700, 1200]]) {
		await h.add_test_layers(page); //not empty document
		await page.evaluate(([width, height]) => {
			window.AppConfig.WIDTH = width;
			window.AppConfig.HEIGHT = height;
			return window.Layers.Base_gui.GUI_tools.activate_tool('media');
		}, size);
		await h.wait_idle(page);

		await search(page, 'forest');
		await page.locator('.media-results .item img').nth(1).click();
		await page.waitForFunction(() => window.AppConfig.layer?.width_original == 1280);
		await h.wait_idle(page);
		expect(await get_size()).toEqual(size);
		const scale = Math.min(1, size[0] / 1280, size[1] / 960);
		const layer = await page.evaluate(() => window.AppConfig.layer);
		expect([layer.width, layer.height]).toEqual([Math.round(1280 * scale), Math.round(960 * scale)]);
		expect(Math.abs(layer.x * 2 + layer.width - size[0])).toBeLessThan(2);
		expect(Math.abs(layer.y * 2 + layer.height - size[1])).toBeLessThan(2);
		expect(await page.evaluate(() => window.AppConfig.TOOL.name)).toBe('select');

		//tool was changed after opening, so image can be one or two steps back
		await page.evaluate(async () => {
			for (let i = 0; i < 3 && window.AppConfig.layer?.width_original == 1280; i++) {
				await window.State.undo_action();
			}
		});
		await h.wait_idle(page);
		expect(await get_size()).toEqual(size);
	}
	expect(report.errors).toEqual([]);
});

test('results are cached for 24 hours', async ({ page }) => {
	const requests = await mock_service(page);
	const report = await h.open_app(page);
	const start = Date.now();
	const search_at = async (hours) => {
		await page.clock.setFixedTime(start + hours * 3600 * 1000);
		await page.evaluate(async () => {
			await window.Layers.Base_gui.GUI_tools.activate_tool('select');
			await window.Layers.Base_gui.GUI_tools.activate_tool('media');
		});
		await search(page, 'forest');
		await expect(page.locator('.media-results .item')).toHaveCount(10);
		await page.evaluate(() => window.POP.hide());
		return requests.searches.length;
	};

	expect(await search_at(0)).toBe(1);
	expect(await search_at(23)).toBe(1);
	expect(await search_at(25)).toBe(2);
	expect(await search_at(26)).toBe(2);
	expect(report.errors).toEqual([]);
});
