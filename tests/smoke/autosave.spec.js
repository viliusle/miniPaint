/*
 * Documents saved in browser (IndexedDB): Quick Save / Quick Load, autosave and restoring after tab was closed.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const NOTICE = '#recovery_notice';

/** everything in database: documents without blobs, ids of images */
const read_store = (page) => page.evaluate(async () => {
	var db = await new Promise((resolve, reject) => {
		var request = indexedDB.open('minipaint');
		//not created by app yet
		request.onupgradeneeded = () => request.transaction.abort();
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => resolve(null);
	});
	if (db == null) return { documents: [], images: [] };
	var get = (request) => new Promise((resolve) => { request.onsuccess = () => resolve(request.result); });
	var transaction = db.transaction(['documents', 'images']);
	var [documents, images] = await Promise.all([
		get(transaction.objectStore('documents').getAll()),
		get(transaction.objectStore('images').getAllKeys()),
	]);
	db.close();
	return {
		documents: documents.map(({ id, type, name, preview, images, time }) => ({ id, type, name, has_preview: preview != null, images, time })),
		images: images.sort(),
	};
});
const used_images = (store) => store.documents.flatMap((item) => item.images.flatMap((image) => [image.data, image.mask]))
	.filter((id) => id != null).sort();
const autosaves = async (page) => (await read_store(page)).documents.filter((item) => item.type == 'autosave');
/** waits until everything is saved */
const wait_saved = async (page, count = 1) => {
	await expect.poll(async () => (await autosaves(page)).length, { timeout: 15000 }).toBe(count);
};
/** browser releases locks of closed tab a bit later (up to 1-2 s), until then its document looks opened */
const wait_locks = async (page, count) => {
	await expect.poll(() => page.evaluate(async () => {
		var { held } = await navigator.locks.query();
		return held.filter((lock) => lock.name.startsWith('minipaint_autosave_')).length;
	}), { timeout: 15000 }).toBe(count);
};
const menu = (page, module, method) => page.evaluate(async ([module, method]) => {
	await window.Layers.Base_gui.modules[module][method]();
}, [module, method]);

/** opens app again in same tab, question on exit is accepted. Crashed page can not write that it was closed. */
async function reload(page, is_crash = false) {
	if (is_crash) {
		await page.evaluate(() => { Storage.prototype.setItem = () => {}; });
	}
	//open_app() dismisses dialogs, then page would stay opened
	page.removeAllListeners('dialog');
	page.on('dialog', (dialog) => dialog.accept().catch(() => {}));
	await page.reload();
	await page.waitForFunction(() => window.Layers?.Base_gui && Object.keys(window.Layers.Base_gui.modules || {}).length > 0);
}

/** masks, group, text and guides */
async function add_rich_document(page) {
	await h.add_test_layers(page);
	await menu(page, 'layer/mask', 'add');
	await page.evaluate(async () => {
		var Actions = window.Layers.Base_gui.modules;
		await window.Layers.insert({ name: 'Shape', type: 'rectangle', x: 20, y: 30, width: 90, height: 60, params: {
			radius: 5, fill: true, square: false, border_size: 2, border: true, border_color: '#ff0000', fill_color: '#00ff00',
		}, render_function: ['rectangle', 'render'], is_vector: true });
		await Actions['layer/group'].group();
	});
	return h.wait_idle(page);
}

test('unsaved document is restored after tab was closed, restore can be undone', async ({ page }) => {
	const report = await h.open_app(page);
	const before = await add_rich_document(page);
	expect(before.document.layers.some((layer) => layer.mask != null)).toBe(true);
	expect(before.document.layers.some((layer) => layer.type == 'group')).toBe(true);
	await wait_saved(page);
	const saved = await read_store(page);
	expect(saved.documents[0].has_preview).toBe(true);
	expect(used_images(saved)).toEqual(saved.images);

	await reload(page, true);
	await expect(page.locator(NOTICE + ' .recovery_row')).toHaveCount(1);
	const empty = await h.wait_idle(page);
	await page.click(NOTICE + ' .recovery_restore');
	await expect.poll(() => page.evaluate(() => window.AppConfig.layers.length)).toBe(before.document.layers.length);
	const restored = await h.wait_idle(page);
	expect(restored.document).toEqual(before.document);
	await expect(page.locator(NOTICE)).toHaveCount(0);
	//it is still not saved in file
	expect(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false);

	//same copy is used, its images are not saved again
	await expect.poll(async () => (await autosaves(page))[0].time, { timeout: 15000 }).toBeGreaterThan(saved.documents[0].time);
	const after = await read_store(page);
	expect(after.documents.map((item) => item.id)).toEqual(saved.documents.map((item) => item.id));
	expect(after.images).toEqual(saved.images);

	await h.check_undo_redo(page, empty, restored);
	expect(report.errors).toEqual([]);
});

test('only changed images are saved again, old ones are deleted', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	const first = await read_store(page);
	expect(first.images.length).toBe(2);

	await menu(page, 'image/flip', 'horizontal');
	await expect.poll(async () => (await autosaves(page))[0].time, { timeout: 15000 }).toBeGreaterThan(first.documents[0].time);
	const second = await read_store(page);
	expect(second.images.length).toBe(2);
	expect(second.images.filter((id) => first.images.includes(id)).length).toBe(1);
	expect(used_images(second)).toEqual(second.images);
	expect(report.errors).toEqual([]);
});

test('copy is deleted when document is saved, or autosave is turned off', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	await page.evaluate(() => {
		window.DocumentFile.mark_saved(window.DocumentFile.file);
		window.DocumentFile.save_as('JSON', 'work.json');
	});
	await wait_saved(page, 0);
	expect((await read_store(page)).images).toEqual([]);

	await menu(page, 'image/flip', 'horizontal');
	await wait_saved(page);
	const set_enabled = async (value) => {
		await menu(page, 'tools/settings', 'settings');
		await page.locator('#popups #pop_data_autosave').setChecked(value);
		await page.click('#popups [data-id="popup_ok"]');
	};
	await set_enabled(false);
	await wait_saved(page, 0);
	await menu(page, 'image/flip', 'horizontal');
	await page.waitForTimeout(4000);
	expect(await autosaves(page)).toEqual([]);
	await set_enabled(true);
	await wait_saved(page);
	expect(report.errors).toEqual([]);
});

test('name of file is restored, but not access to it; notice can be closed or discarded', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await page.evaluate(() => window.DocumentFile.save_as('JSON', '<b>my & work.json'));
	await expect.poll(() => page.evaluate(() => window.DocumentFile.file?.name)).toBe('<b>my & work.json');
	await menu(page, 'image/flip', 'horizontal');
	await wait_saved(page);

	await reload(page, true);
	await expect(page.locator(NOTICE + ' .recovery_name')).toHaveText('<b>my & work.json');
	await page.click(NOTICE + ' .recovery_close');
	await expect(page.locator(NOTICE)).toHaveCount(0);

	//closed notice is opened from menu, only one
	await menu(page, 'file/recover', 'recover');
	await menu(page, 'file/recover', 'recover');
	await expect(page.locator(NOTICE + ' .recovery_row')).toHaveCount(1);
	await page.click(NOTICE + ' .recovery_restore');
	await expect.poll(() => page.title()).toBe('* <b>my & work.json - miniPaint');
	expect(await page.evaluate(() => window.DocumentFile.file.handle)).toBe(null);

	//crash after restore is noticed too
	await reload(page, true);
	await page.click(NOTICE + ' .recovery_discard');
	await wait_saved(page, 0);
	expect((await read_store(page)).images).toEqual([]);
	await reload(page);
	await page.waitForTimeout(1000);
	await expect(page.locator(NOTICE)).toHaveCount(0);
	expect(report.errors).toEqual([]);
});

for (const has_locks of [true, false]) {
	test('document of other opened tab is not offered, ' + (has_locks ? 'Web Locks' : 'without Web Locks'), async ({ page, context }) => {
		if (!has_locks) {
			await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
		}
		await h.open_app(page);
		await h.add_test_layers(page);
		await wait_saved(page);

		const second = await context.newPage();
		const report = await h.open_app(second);
		await second.waitForTimeout(1000);
		await expect(second.locator(NOTICE)).toHaveCount(0);
		await h.add_test_layers(second);
		await wait_saved(second, 2);

		await page.close();
		const third = await context.newPage();
		await h.open_app(third);
		if (has_locks) {
			await wait_locks(third, 1);
		}
		await menu(third, 'file/recover', 'recover');
		await expect(third.locator(NOTICE + ' .recovery_row')).toHaveCount(1);

		//restored in one tab, so the other one can not take it
		await reload(second);
		if (has_locks) {
			await wait_locks(second, 0);
		}
		await menu(second, 'file/recover', 'recover');
		await expect(second.locator(NOTICE + ' .recovery_row')).toHaveCount(2);
		await third.click(NOTICE + ' .recovery_restore');
		await expect.poll(() => third.evaluate(() => window.AppConfig.layers.length)).toBe(2);
		for (const row of [0, 1]) {
			if (await second.locator(NOTICE).count() == 0) {
				await menu(second, 'file/recover', 'recover');
			}
			await second.locator(NOTICE + ' .recovery_discard').first().click();
		}
		await wait_saved(third, 1);
		expect(report.errors).toEqual([]);
	});
}

test('no notice after refresh, also of restored document; copy is in menu', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	for (var i = 0; i < 2; i++) {
		await reload(page);
		await page.waitForTimeout(1000);
		await expect(page.locator(NOTICE)).toHaveCount(0);
		await menu(page, 'file/recover', 'recover');
		await page.click(NOTICE + ' .recovery_restore');
		await expect.poll(() => page.evaluate(() => window.AppConfig.layers.length)).toBe(2);
		await h.wait_idle(page);
	}
	expect(report.errors).toEqual([]);
});

test('real crash of tab: notice is shown once', async ({ page, context }) => {
	await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	const crashed = page.waitForEvent('crash');
	page.goto('chrome://crash').catch(() => {});
	await crashed;

	const second = await context.newPage();
	const report = await h.open_app(second);
	await expect(second.locator(NOTICE + ' .recovery_row')).toHaveCount(1);
	//ignored
	await reload(second);
	await second.waitForTimeout(1000);
	await expect(second.locator(NOTICE)).toHaveCount(0);
	await menu(second, 'file/recover', 'recover');
	await expect(second.locator(NOTICE + ' .recovery_row')).toHaveCount(1);
	expect(report.errors).toEqual([]);
});

test('File > Recover Unsaved Work: document of this tab is not listed', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	await menu(page, 'file/recover', 'recover');
	await expect(page.locator('.notification_warning')).toHaveText('There is no unsaved work to recover.');
	await expect(page.locator(NOTICE)).toHaveCount(0);
	expect(report.errors).toEqual([]);
});

test('old copies are deleted', async ({ page }) => {
	await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	await reload(page, true);
	await expect(page.locator(NOTICE)).toHaveCount(1);
	await page.evaluate(() => new Promise((resolve) => {
		indexedDB.open('minipaint').onsuccess = (event) => {
			var db = event.target.result;
			var transaction = db.transaction('documents', 'readwrite');
			var store = transaction.objectStore('documents');
			store.getAll().onsuccess = (event) => {
				for (var item of event.target.result) store.put({ ...item, time: Date.now() - 15 * 24 * 3600 * 1000 });
			};
			transaction.oncomplete = () => { db.close(); resolve(); };
		};
	}));
	await reload(page);
	await wait_saved(page, 0);
	await expect(page.locator(NOTICE)).toHaveCount(0);
});

test('full storage: one warning, app works, previous copy is kept', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	await wait_saved(page);
	const before = await read_store(page);
	await page.evaluate(() => {
		var put = IDBObjectStore.prototype.put;
		window.__restore_put = () => { IDBObjectStore.prototype.put = put; };
		IDBObjectStore.prototype.put = function () {
			throw new DOMException('Full', 'QuotaExceededError');
		};
	});
	const warnings = page.locator('.notification_warning');
	await menu(page, 'image/flip', 'horizontal');
	await expect(warnings).toHaveCount(1, { timeout: 10000 });
	await expect(warnings).toContainText('not enough space');
	await menu(page, 'image/flip', 'horizontal');
	await page.waitForTimeout(4000);
	await expect(warnings).toHaveCount(1);
	expect(await read_store(page)).toEqual(before);

	await menu(page, 'file/quicksave', 'quicksave');
	expect(await h.get_alert_errors(page)).toEqual(['There is not enough space in browser storage.']);

	await page.evaluate(() => window.__restore_put());
	await menu(page, 'image/flip', 'horizontal');
	await expect.poll(async () => (await autosaves(page))[0].time, { timeout: 15000 }).toBeGreaterThan(before.documents[0].time);
	expect(report.errors).toEqual([]);
});

test('quick save has no 5 MB limit, quick load after reload and in other tab', async ({ page, context }) => {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		//noise can not be compressed: 6 MB
		var canvas = document.createElement('canvas');
		canvas.width = canvas.height = 1400;
		var ctx = canvas.getContext('2d');
		var image = ctx.createImageData(1400, 1400);
		var seed = 1;
		for (var i = 0; i < image.data.length; i++) {
			seed ^= seed << 13;
			seed ^= seed >>> 17;
			seed ^= seed << 5;
			image.data[i] = i % 4 == 3 ? 255 : seed & 255;
		}
		ctx.putImageData(image, 0, 0);
		await window.Layers.insert({ name: 'Noise', type: 'image', data: canvas });
	});
	await add_rich_document(page);
	const before = await h.wait_idle(page);
	expect(await page.evaluate(() => window.FileSave.export_as_json().length)).toBeGreaterThan(6000000);
	await page.keyboard.press('F9');
	await expect(page.locator('.notification_success')).toHaveText('Saved');

	const second = await context.newPage();
	const second_report = await h.open_app(second);
	await second.keyboard.press('F10');
	await expect.poll(() => second.evaluate(() => window.AppConfig.layers.length)).toBe(before.document.layers.length);
	expect((await h.wait_idle(second)).document).toEqual(before.document);

	//other tab replaces images that this one already saved
	await menu(second, 'image/flip', 'horizontal');
	await menu(second, 'file/quicksave', 'quicksave');
	await menu(page, 'file/quicksave', 'quicksave');
	const store = await read_store(page);
	const known = store.documents.flatMap((item) => used_images({ documents: [item] }));
	expect(known.sort()).toEqual(store.images);
	await menu(second, 'file/quickload', 'quickload');
	expect((await h.wait_idle(second)).document).toEqual(before.document);
	expect(report.errors.concat(second_report.errors)).toEqual([]);
});

test('quick save of older version is loaded', async ({ page }) => {
	const report = await h.open_app(page);
	await menu(page, 'file/quickload', 'quickload');
	await expect(page.locator('.notification_warning')).toHaveText('There is no quick save yet.');
	await h.add_test_layers(page);
	const before = await h.wait_idle(page);
	await page.evaluate(() => localStorage.setItem('quicksave_data', window.FileSave.export_as_json()));
	await menu(page, 'image/flip', 'horizontal');
	await menu(page, 'file/quickload', 'quickload');
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	await menu(page, 'file/quicksave', 'quicksave');
	expect(await page.evaluate(() => localStorage.getItem('quicksave_data'))).toBe(null);
	expect(report.errors).toEqual([]);
});

test('no autosave in iframe', async ({ page }) => {
	await page.goto('/examples/open-edit-save.html');
	await page.evaluate(async () => {
		var app = document.getElementById('editor').contentWindow;
		await app.miniPaint.ready;
		var canvas = document.createElement('canvas');
		await app.miniPaint.open(canvas);
		await app.Layers.Base_gui.modules['image/flip'].horizontal();
	});
	await page.waitForTimeout(4500);
	expect(await autosaves(page)).toEqual([]);
});
