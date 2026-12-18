/*
 * File of document: "Save" writes to the opened file, Save As, unsaved changes, questions before something is lost,
 * drop and paste. Files on disk are replaced with files of browser private storage (real FileSystemFileHandle).
 */
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * opens app, functions for files: window.__write(name, blob) creates file and returns its handle
 */
async function setup(page, pickers = true) {
	const report = await h.open_app(page);
	await page.evaluate((pickers) => {
		window.__write = async function (name, blob) {
			var root = await navigator.storage.getDirectory();
			var handle = await root.getFileHandle(name, { create: true });
			var writable = await handle.createWritable();
			await writable.write(blob);
			await writable.close();
			return handle;
		};
		window.__read = async function (name) {
			var root = await navigator.storage.getDirectory();
			return (await root.getFileHandle(name)).getFile();
		};
		window.__image = function (width, height, color, type = 'image/png') {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, width / 2, height);
			ctx.fillStyle = '#0000ff';
			ctx.fillRect(width / 2, 0, width / 2, height);
			return new Promise((resolve) => canvas.toBlob(resolve, type));
		};
		/** size, type and color of pixel of image file */
		window.__info = async function (name, x = 5, y = 5) {
			var file = await window.__read(name);
			var bitmap = await createImageBitmap(file);
			var canvas = document.createElement('canvas');
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			var ctx = canvas.getContext('2d');
			ctx.drawImage(bitmap, 0, 0);
			return { width: bitmap.width, height: bitmap.height, color: [...ctx.getImageData(x, y, 1, 1).data] };
		};
		window.__picked = []; //names that user "selects" in browser dialog, null = cancel
		window.__suggested = [];
		if (pickers) {
			window.showOpenFilePicker = async () => {
				var name = window.__picked.shift();
				if (name == null) throw new DOMException('Canceled', 'AbortError');
				return [await (await navigator.storage.getDirectory()).getFileHandle(name)];
			};
			window.showSaveFilePicker = async (options) => {
				window.__suggested.push(options.suggestedName);
				var name = window.__picked.shift();
				if (name == null) throw new DOMException('Canceled', 'AbortError');
				return (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
			};
		}
		window.__open = async function (name) {
			window.__picked = [name];
			await window.FileOpen.open_file();
		};
	}, pickers);
	return report;
}

/** left half is red and right half is blue, so flip changes pixels */
const flip = (page) => page.evaluate(() => window.Layers.Base_gui.modules['image/flip'].horizontal());
const title = (page) => page.evaluate(() => document.title);
const ok = (page) => page.locator('#popups .popup [data-id="popup_ok"]').click();
const popup = (page) => page.locator('#popups .popup');

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

test('opened PNG is saved to the same file', async ({ page }) => {
	const report = await setup(page);
	const empty_title = await title(page);
	await page.evaluate(async () => {
		await window.__write('photo.png', await window.__image(60, 40, '#ff0000'));
		await window.__open('photo.png');
	});
	await h.wait_idle(page);
	expect(await title(page)).toBe('photo.png - miniPaint');
	expect(await page.evaluate(() => window.DocumentFile.has_unsaved_changes())).toBe(false);

	await flip(page);
	expect(await title(page)).toBe('* photo.png - miniPaint');
	await page.keyboard.press('Control+s');
	await expect.poll(() => title(page)).toBe('photo.png - miniPaint');
	expect(await popup(page).count()).toBe(0);
	expect(await page.evaluate(() => window.__info('photo.png'))).toEqual({ width: 60, height: 40, color: BLUE });

	//undo = unsaved, redo = saved again; selecting tool is not a change
	await page.evaluate(() => window.State.undo_action());
	expect(await title(page)).toBe('* photo.png - miniPaint');
	await page.evaluate(() => window.State.redo_action());
	expect(await title(page)).toBe('photo.png - miniPaint');
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('fill'));
	expect(await title(page)).toBe('photo.png - miniPaint');

	//undo of open returns to document without file, redo to the same file
	await page.evaluate(async () => {
		while (window.State.can_undo()) await window.State.undo_action();
	});
	expect(await title(page)).toBe(empty_title);
	await page.evaluate(() => window.State.redo_action());
	expect(await title(page)).toContain('photo.png');
	await finish(page, report);
});

test('second image is a layer, flat file asks before merging layers', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__write('a.png', await window.__image(60, 40, '#ff0000'));
		await window.__write('b.png', await window.__image(20, 20, '#00ff00'));
		await window.__open('a.png');
		await window.__open('b.png');
	});
	await h.wait_idle(page);
	expect(await title(page)).toBe('* a.png - miniPaint');

	await page.keyboard.press('Control+s');
	await expect(popup(page)).toContainText('can not keep layers');
	await page.keyboard.press('Escape');
	await expect(popup(page)).toHaveCount(0);
	expect((await page.evaluate(() => window.__info('a.png'))).color).toEqual(RED);
	expect(await title(page)).toBe('* a.png - miniPaint');

	await page.keyboard.press('Control+s');
	await ok(page);
	await expect.poll(() => title(page)).toBe('a.png - miniPaint');
	//second image is in center
	expect(await page.evaluate(() => window.__info('a.png', 25, 15))).toEqual({ width: 60, height: 40, color: [0, 255, 0, 255] });
	expect((await page.evaluate(() => window.__info('b.png'))).width).toBe(20);

	//not asked again
	await flip(page);
	await page.keyboard.press('Control+s');
	await expect.poll(() => title(page)).toBe('a.png - miniPaint');
	expect(await popup(page).count()).toBe(0);
	await finish(page, report);
});

test('document size chosen by user is kept, opened image is centered', async ({ page }) => {
	const report = await setup(page);
	const state = () => page.evaluate(() => {
		var config = window.AppConfig;
		return {
			size: [config.WIDTH, config.HEIGHT],
			locked: config.SIZE_LOCKED,
			position: config.layer ? [config.layer.x, config.layer.y] : null,
		};
	});
	await page.evaluate(async () => {
		await window.__write('small.png', await window.__image(20, 10, '#ff0000'));
		await window.__write('wide.png', await window.__image(150, 20, '#ff0000'));
		await window.Layers.Base_gui.modules['file/new'].new_handler({ width: 100, height: 80, resolution_type: 'Custom', transparency: false });
		await window.__open('small.png');
	});
	await h.wait_idle(page);
	expect(await state()).toEqual({ size: [100, 80], locked: true, position: [40, 35] });
	//not the document: "Save" does not write 100x80 picture into small.png
	expect(await title(page)).not.toContain('small.png');

	//larger image is scaled down to 100x13
	await page.evaluate(() => window.__open('wide.png'));
	await h.wait_idle(page);
	expect(await state()).toEqual({ size: [100, 80], locked: true, position: [0, 34] });

	//undo of New: auto size again, opened image becomes the document
	await page.evaluate(async () => {
		while (window.State.can_undo()) await window.State.undo_action();
	});
	expect((await state()).locked).toBe(false);
	await page.evaluate(() => window.__open('small.png'));
	await h.wait_idle(page);
	expect(await state()).toEqual({ size: [20, 10], locked: false, position: [0, 0] });
	expect(await title(page)).toBe('small.png - miniPaint');
	await finish(page, report);
});

test('JPG asks quality once, transparency of PNG is kept by default', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__write('photo.jpeg', await window.__image(60, 40, '#ff0000', 'image/jpeg'));
		await window.__open('photo.jpeg');
	});
	await flip(page);
	await page.keyboard.press('Control+s');
	await expect(page.locator('#pop_data_quality')).toBeVisible();
	await ok(page);
	await expect.poll(() => title(page)).toBe('photo.jpeg - miniPaint');
	expect(await page.evaluate(async () => {
		var bytes = new Uint8Array(await (await window.__read('photo.jpeg')).arrayBuffer());
		return [bytes[0], bytes[1]];
	})).toEqual([0xff, 0xd8]);

	for (const keep of [true, false]) {
		await page.evaluate(async () => {
			//back to empty document of auto size, then image becomes the document
			while (window.State.can_undo()) await window.State.undo_action();
			await window.__write('logo.png', await window.__image(60, 40, 'rgba(0, 0, 0, 0)'));
			await window.__open('logo.png');
		});
		await page.keyboard.press('Control+s');
		await expect(page.locator('#pop_data_keep_transparency')).toBeChecked();
		if (!keep) await page.locator('#pop_data_keep_transparency').uncheck();
		await ok(page);
		await expect(popup(page)).toHaveCount(0);
		await h.wait_idle(page);
		expect((await page.evaluate(() => window.__info('logo.png'))).color).toEqual(keep ? [0, 0, 0, 0] : [255, 255, 255, 255]);
	}
	await finish(page, report);
});

test('new document: Ctrl+S is Save As, then saves to selected file', async ({ page }) => {
	const report = await setup(page);
	await h.add_test_layers(page);
	const before = await h.wait_idle(page);

	//canceled browser dialog
	await page.keyboard.press('Control+s');
	await ok(page);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.DocumentFile.file)).toBe(null);

	for (const [name, start] of [['work.json', '{'], ['work.psd', '8BPS']]) {
		const type = name.endsWith('psd') ? 'PSD' : 'JSON';
		await page.evaluate((name) => { window.__picked = [name]; }, name);
		await page.keyboard.press('Control+Shift+s');
		await page.locator('#pop_data_name').fill('my work');
		await page.locator('[name=type][value^=' + type + ']').check();
		await ok(page);
		await expect.poll(() => title(page), { timeout: 20000 }).toBe(name + ' - miniPaint');
		expect((await page.evaluate(() => window.__suggested)).pop()).toBe('my work' + name.slice(-type.length - 1));
		const text = await page.evaluate(async (name) => (await window.__read(name)).slice(0, 4).text(), name);
		expect(text.startsWith(start)).toBe(true);

		const size = () => page.evaluate(async (name) => (await window.__read(name)).size, name);
		const first_size = await size();
		await page.evaluate(() => window.Layers.insert({ name: 'More', type: 'image', data: document.createElement('canvas') }));
		expect(await title(page)).toBe('* ' + name + ' - miniPaint');
		await page.keyboard.press('Control+s');
		await expect.poll(() => title(page), { timeout: 20000 }).toBe(name + ' - miniPaint');
		expect(await size()).toBeGreaterThan(first_size);
		await page.evaluate(() => window.State.undo_action());
	}

	//open saved files again
	for (const name of ['work.json', 'work.psd']) {
		await page.evaluate((name) => window.__open(name), name);
		const after = await h.wait_idle(page);
		expect(await title(page)).toBe(name + ' - miniPaint');
		expect(after.document.layers.map((layer) => layer.name).slice(0, 2)).toEqual(before.document.layers.map((layer) => layer.name));
	}
	await finish(page, report);
});

test('type selected in browser dialog is used', async ({ page }) => {
	const report = await setup(page);
	await h.add_test_layers(page);
	await page.evaluate(() => { window.__picked = ['other.psd']; });
	await page.keyboard.press('Control+s');
	await page.locator('[name=type][value^=JSON]').check();
	await ok(page);
	await expect.poll(() => title(page), { timeout: 20000 }).toBe('other.psd - miniPaint');
	expect(await page.evaluate(async () => (await window.__read('other.psd')).slice(0, 4).text())).toBe('8BPS');
	await finish(page, report);
});

test('file changed or deleted by other program, no permission, failed write', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__write('photo.png', await window.__image(60, 40, '#ff0000'));
		await window.__open('photo.png');
		await new Promise((resolve) => setTimeout(resolve, 50));
		await window.__write('photo.png', await window.__image(60, 40, '#00ff00'));
	});
	await page.keyboard.press('Control+s');
	await expect(popup(page)).toContainText('changed by another program');
	await page.keyboard.press('Escape');
	expect((await page.evaluate(() => window.__info('photo.png'))).color).toEqual([0, 255, 0, 255]);
	await page.keyboard.press('Control+s');
	await ok(page);
	await expect.poll(() => page.evaluate(() => window.DocumentFile.saving)).toBe(false);
	expect((await page.evaluate(() => window.__info('photo.png'))).color).toEqual(RED);

	await flip(page);
	const errors = page.locator('.ajs-message.ajs-error');
	await page.evaluate(() => {
		var handle = window.DocumentFile.file.handle;
		handle.queryPermission = async () => 'prompt';
		handle.requestPermission = async () => 'denied';
	});
	await page.keyboard.press('Control+s');
	await expect(errors.last()).toContainText('does not allow');
	await page.evaluate(() => {
		var handle = window.DocumentFile.file.handle;
		handle.requestPermission = async () => 'granted';
		handle.createWritable = async () => ({
			write: async () => { throw new Error('Disk is full'); },
			abort: async () => {},
		});
	});
	await page.keyboard.press('Control+s');
	await expect(errors.last()).toContainText('Disk is full');
	expect(await title(page)).toBe('* photo.png - miniPaint');
	expect((await page.evaluate(() => window.__info('photo.png'))).color).toEqual(RED);

	await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('photo.png'));
	await page.keyboard.press('Control+s');
	await expect(errors.last()).toContainText('moved or deleted');
	await expect(popup(page)).toContainText('Save as');
	expect(await page.evaluate(() => window.AppConfig.background_tasks)).toBe(0);
	expect(report.errors).toEqual([]);
});

test('browser without file access: Save downloads file with the same name', async ({ page }) => {
	const report = await setup(page, false);
	await page.evaluate(async () => {
		var file = new File([await window.__image(60, 40, '#ff0000')], 'my photo.png', { type: 'image/png' });
		await window.FileOpen.open_handler({ target: { files: [file] } });
	});
	await h.wait_idle(page);
	expect(await title(page)).toBe('my photo.png - miniPaint');
	await flip(page);
	const download = page.waitForEvent('download');
	await page.keyboard.press('Control+s');
	const file = await download;
	expect(file.suggestedFilename()).toBe('my photo.png');
	expect(fs.statSync(await file.path()).size).toBeGreaterThan(50);
	await expect.poll(() => title(page)).toBe('my photo.png - miniPaint');
	await finish(page, report);
});

test('question on exit only with unsaved changes', async ({ page }) => {
	const report = await setup(page);
	const asks = () => page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })) == false);
	expect(await asks()).toBe(false);
	await page.evaluate(async () => {
		await window.__write('photo.png', await window.__image(60, 40, '#ff0000'));
		await window.__open('photo.png');
	});
	expect(await asks()).toBe(false);
	await flip(page);
	expect(await asks()).toBe(true);
	await page.keyboard.press('Control+s');
	await expect.poll(asks).toBe(false);
	await finish(page, report);
});

/** sends event with DataTransfer. Files: [name, type, color], data: {type: text} */
async function transfer(page, type, files, data = {}, selector = 'body') {
	await page.evaluate(async ({ type, files, data, selector }) => {
		var transfer = new DataTransfer();
		for (var [name, mime, color] of files) {
			var content = color == null ? name : await window.__image(30, 20, color);
			transfer.items.add(new File([content], name, { type: mime }));
		}
		for (var key in data) transfer.setData(key, data[key]);
		var options = { bubbles: true, cancelable: true };
		var event = type == 'paste' ? new ClipboardEvent(type, { ...options, clipboardData: transfer })
			: new DragEvent(type, { ...options, dataTransfer: transfer });
		document.querySelector(selector).dispatchEvent(event);
	}, { type, files, data, selector });
	await page.waitForTimeout(100);
	return h.wait_idle(page);
}
const layers = (page) => page.evaluate(() => window.AppConfig.layers.map((layer) => layer.name));

test('dropped file can be saved back, hint, internal drag, dialogs', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		var handle = await window.__write('dropped.png', await window.__image(60, 40, '#ff0000'));
		DataTransferItem.prototype.getAsFileSystemHandle = async () => handle;
		var transfer = new DataTransfer();
		transfer.items.add(new File(['a'], 'a.png'));
		document.body.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
	});
	await expect(page.locator('body.drop_active')).toHaveCount(1);
	await expect(page.locator('body.drop_active')).toHaveCount(0);

	await transfer(page, 'drop', [['dropped.png', 'image/png', '#ff0000']]);
	expect(await title(page)).toContain('dropped.png');
	expect(await page.evaluate(() => window.DocumentFile.file.handle != null)).toBe(true);

	//several files, sorted by name
	await transfer(page, 'drop', [['z.png', 'image/png', '#00ff00'], ['b.png', 'image/png', '#00ff00']]);
	expect(await layers(page)).toEqual(['dropped.png', 'b.png', 'z.png']);

	//dialog is opened
	await page.evaluate(() => window.FileSave.save());
	await transfer(page, 'drop', [['c.png', 'image/png', '#00ff00']]);
	await transfer(page, 'paste', [['c.png', 'image/png', '#00ff00']]);
	await page.keyboard.press('Escape');
	expect(await layers(page)).toHaveLength(3);

	//element of this page
	await page.evaluate(() => document.body.dispatchEvent(new DragEvent('dragstart', { bubbles: true })));
	await transfer(page, 'drop', [['c.png', 'image/png', '#00ff00']]);
	await page.evaluate(() => document.body.dispatchEvent(new DragEvent('dragend', { bubbles: true })));
	expect(await layers(page)).toHaveLength(3);

	//image from other page
	const url = await page.evaluate(() => document.createElement('canvas').toDataURL());
	await transfer(page, 'drop', [], { 'text/html': '<meta charset="utf-8"><img src="' + url + '">', 'text/uri-list': 'https://localhost/page.html' });
	expect(await layers(page)).toHaveLength(4);
	await finish(page, report);
});

test('paste: image, file, SVG, data URL, text', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await transfer(page, 'paste', [['image.png', 'image/png', '#ff0000']]);
	expect(await layers(page)).toEqual(['Paste']);
	//pasted image is not a file
	expect(await page.evaluate(() => window.DocumentFile.file)).toBe(null);
	await h.check_undo_redo(page, before, await h.wait_idle(page));

	await transfer(page, 'paste', [['photo.png', 'image/png', '#ff0000']]);
	await transfer(page, 'paste', [], { 'text/plain': ' <svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><rect width="9" height="9"/></svg>' });
	expect(await layers(page)).toEqual(['Paste', 'photo.png', 'Paste.svg']);
	expect(await page.evaluate(() => window.AppConfig.layer.is_vector)).toBe(true);

	const url = await page.evaluate(() => document.createElement('canvas').toDataURL());
	await transfer(page, 'paste', [], { 'text/plain': url });
	expect(await layers(page)).toHaveLength(4);

	//not images
	await transfer(page, 'paste', [], { 'text/plain': 'some text' });
	await transfer(page, 'paste', [], { 'text/plain': 'https://example.com/page', 'text/html': '<p>text<img src="https://example.com/a.png"></p>' });
	expect(await layers(page)).toHaveLength(4);

	//text in input belongs to input, image does not
	await page.evaluate(() => {
		var input = document.createElement('input');
		input.id = 'test_input';
		document.body.appendChild(input);
	});
	await transfer(page, 'paste', [['image.png', 'image/png', '#ff0000']], { 'text/plain': 'text' }, '#test_input');
	expect(await layers(page)).toHaveLength(4);
	await transfer(page, 'paste', [['image.png', 'image/png', '#ff0000']], {}, '#test_input');
	expect(await layers(page)).toHaveLength(5);
	await finish(page, report);
});

test('image added to document: centered, fitted, Select tool, document is not changed', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__write('base.png', await window.__image(200, 100, '#ff0000'));
		await window.__open('base.png');
		window.__large = await window.__image(600, 600, '#00ff00');
		window.__url = await new Promise((resolve) => {
			var reader = new FileReader();
			reader.onload = () => resolve(reader.result);
			reader.readAsDataURL(window.__large);
		});
	});
	await h.wait_idle(page);
	const fitted = { x: 50, y: 0, width: 100, height: 100, width_original: 600, height_original: 600 };
	const ways = {
		open: () => page.evaluate(() => window.FileOpen.open_files([{ file: new File([window.__large], 'a.png', { type: 'image/png' }) }])),
		paste: () => page.evaluate(() => window.FileOpen.open_pasted_files([new File([window.__large], 'image.png', { type: 'image/png' })])),
		'data URL': () => page.evaluate(() => window.FileOpen.file_open_data_url_handler(window.__url)),
		URL: () => page.evaluate(() => window.FileOpen.file_open_url_handler({ url: URL.createObjectURL(window.__large) })),
	};
	for (const [name, run] of Object.entries(ways)) {
		await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
		const before = await h.wait_idle(page);
		await run();
		await expect.poll(() => page.evaluate(() => window.AppConfig.layers.length), { message: name }).toBe(2);
		const after = await h.wait_idle(page);
		expect(await page.evaluate(() => {
			var { x, y, width, height, width_original, height_original } = window.AppConfig.layer;
			return { x, y, width, height, width_original, height_original };
		}), name).toEqual(fitted);
		expect([after.document.width, after.document.height], name).toEqual([200, 100]);
		expect(await page.evaluate(() => window.AppConfig.TOOL.name), name).toBe('select');
		await h.check_undo_redo(page, before, after);
		await page.evaluate(() => window.State.undo_action());
	}

	//buttons of top bar, center stays in place
	await ways.paste();
	await h.wait_idle(page);
	const geometry = () => page.evaluate(() => ['x', 'y', 'width', 'height'].map((key) => window.AppConfig.layer[key]));
	await page.locator('#action_attributes #original_size').click();
	await expect.poll(geometry).toEqual([-200, -250, 600, 600]);
	await page.locator('#action_attributes #fit_canvas').click();
	await expect.poll(geometry).toEqual([50, 0, 100, 100]);

	//small image keeps its size
	await transfer(page, 'paste', [['image.png', 'image/png', '#ff0000']]);
	expect(await geometry()).toEqual([85, 40, 30, 20]);
	await finish(page, report);
});

test('several images opened to empty document: it gets size of the largest one', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await page.evaluate(async () => {
		var files = [];
		for (var [name, width, height] of [['a.png', 60, 40], ['b.png', 100, 30], ['c.png', 20, 90]]) {
			files.push({ file: new File([await window.__image(width, height, '#ff0000')], name, { type: 'image/png' }) });
		}
		await window.FileOpen.open_files(files);
	});
	const after = await h.wait_idle(page);
	expect([after.document.width, after.document.height]).toEqual([100, 90]);
	expect(await page.evaluate(() => window.AppConfig.layers.map((layer) => [layer.name, layer.x, layer.y, layer.width, layer.height])))
		.toEqual([['a.png', 0, 0, 60, 40], ['b.png', 0, 0, 100, 30], ['c.png', 0, 0, 20, 90]]);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

test('Edit > Paste reads clipboard', async ({ page, context }) => {
	const report = await setup(page);
	await page.evaluate(() => {
		navigator.clipboard.read = async () => [new ClipboardItem({ 'image/png': await window.__image(30, 20, '#ff0000') })];
	});
	await page.evaluate(() => window.Layers.Base_gui.modules['edit/paste'].paste());
	await h.wait_idle(page);
	expect(await layers(page)).toEqual(['Paste']);
	await finish(page, report);
});

test('wrong files show error and do not change document', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__write('photo.png', await window.__image(60, 40, '#ff0000'));
		await window.__open('photo.png');
	});
	const before = await h.wait_idle(page);
	for (const [name, text] of [['broken.json', 'could not be opened'], ['broken.png', 'could not be loaded'], ['text.txt', 'Wrong file type']]) {
		await page.evaluate(async (name) => {
			await window.__write(name, new Blob(['<b>wrong</b>']));
			await window.__open(name);
		}, name);
		await expect(page.locator('.ajs-message.ajs-error').last()).toContainText(text);
	}
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	expect(await title(page)).toBe('photo.png - miniPaint');
	expect(report.errors).toEqual([]);
});

test('PSD with parts that were not opened exactly asks before overwriting', async ({ page }) => {
	const { writePsdUint8Array, initializeCanvas } = require('ag-psd');
	initializeCanvas(() => { throw new Error('No canvas'); },
		(width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
	const pixels = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4).fill(255) };
	const bytes = Buffer.from(writePsdUint8Array({ width: 40, height: 30, children: [
		{ name: 'One', left: 0, top: 0, imageData: pixels },
		{ name: 'Fill', vectorFill: { type: 'solid', colorStops: [], opacityStops: [], name: 'x', style: 'linear' } },
	] }));
	const report = await setup(page);
	const open = (name) => page.evaluate(async ({ name, data }) => {
		await window.__write(name, new Blob([Uint8Array.from(atob(data), (item) => item.charCodeAt(0))]));
		await window.__open(name);
	}, { name, data: bytes.toString('base64') });
	await open('work.psd');
	await h.wait_idle(page);
	await page.keyboard.press('Control+s');
	await expect(popup(page)).toContainText('gradient and pattern fill layers');
	await ok(page);
	await expect(popup(page)).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => window.DocumentFile.saving)).toBe(false);
	const size = await page.evaluate(async () => (await window.__read('work.psd')).size);
	expect(size).not.toBe(bytes.length);

	//PSB can not be saved, so it never overwrites the file
	await open('big.psb');
	await h.wait_idle(page);
	expect(await page.evaluate(() => [window.DocumentFile.file.name, window.DocumentFile.file.handle])).toEqual(['big.psd', null]);
	await page.keyboard.press('Control+s');
	await expect(popup(page)).toContainText('Save as');
	await page.keyboard.press('Escape');
	expect(report.errors).toEqual([]);
});

test('export preview: old result is not shown for other type, slow encoding has Calculate & Preview', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.__write('photo.png', await window.__image(60, 40, '#ff0000'));
		await window.__open('photo.png');
	});
	await h.wait_idle(page);

	//AVIF is "slow" (ms per pixel), JPG is fast
	await page.evaluate(() => {
		window.FileSave.encode_speed = { AVIF: 1, JPG: 0 };
		window.FileSave.export();
	});
	const preview = () => page.evaluate(() => {
		var data = window.Layers.compare_preview;
		return data == null ? null : { image: data.image != null, type: data.type, label: data.label_right };
	});
	const notice = page.locator('#save_preview_notice');

	await page.check('#popups input[name="type"][value^="JPG "]');
	await expect.poll(preview).toEqual({ image: true, type: 'JPG', label: 'JPG 90%' });
	await expect(notice).toHaveCount(0);

	//other quality: old result stays until new one is ready, label names shown result
	const encoded = await page.evaluate(() => {
		window.FileSave.set_dialog_quality(70);
		window.FileSave.save_dialog_onchange();
		return window.Layers.compare_preview.label_right;
	});
	expect(encoded).toBe('JPG 90% ...');
	await expect.poll(preview).toEqual({ image: true, type: 'JPG', label: 'JPG 70%' });
	await page.evaluate(() => window.FileSave.set_dialog_quality(90));

	//slow type: original is shown, not old JPG result
	await page.check('#popups input[name="type"][value^="AVIF "]');
	expect(await preview()).toEqual({ image: false, type: 'AVIF', label: 'AVIF 60%' });
	await expect(notice).toBeVisible();
	const wrapper_box = await page.locator('#main_wrapper').boundingBox();
	expect((await notice.boundingBox()).y - wrapper_box.y, 'banner on top').toBeLessThan(30);
	await expect(notice.locator('button')).toHaveText('Calculate & Preview');
	await expect(page.locator('#save_calc_size')).toHaveText('Calculate & Preview');

	await notice.locator('button').click();
	await expect.poll(preview, { timeout: 20000 }).toEqual({ image: true, type: 'AVIF', label: 'AVIF 60%' });
	await expect(notice).toHaveCount(0);
	expect(await page.locator('#file_size').textContent()).toMatch(/B$/);

	//back to fast type, then dialog closed
	await page.check('#popups input[name="type"][value^="JPG "]');
	await expect.poll(preview).toEqual({ image: true, type: 'JPG', label: 'JPG 90%' });
	await page.keyboard.press('Escape');
	expect(await preview()).toBe(null);
	await expect(notice).toHaveCount(0);
	await finish(page, report);
});
