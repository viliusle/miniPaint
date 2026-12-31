/*
 * File > Batch Process: size, type, transparency and names of files, ZIP and folder, broken files, cancel. Current document
 * must not change.
 */
const fs = require('fs');
const zlib = require('zlib');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const popup = (page) => page.locator('#popups .popup');
const ok = (page) => popup(page).locator('[data-id="popup_ok"]').click();

/** left half is red, right half is transparent */
async function make_image(page, name, width, height, type = 'image/png') {
	const data = await page.evaluate(async ([width, height, type]) => {
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ff0000';
		ctx.fillRect(0, 0, width / 2, height);
		return canvas.toDataURL(type, 0.95).split(',')[1];
	}, [width, height, type]);
	return { name, mimeType: type, buffer: Buffer.from(data, 'base64') };
}

/** real size, type and colors of left and right side */
async function read_image(page, buffer) {
	const png = buffer.subarray(1, 4).toString() == 'PNG';
	const jpg = buffer[0] == 0xFF && buffer[1] == 0xD8;
	const webp = buffer.subarray(8, 12).toString() == 'WEBP';
	const info = await page.evaluate(async (data) => {
		var response = await fetch('data:application/octet-stream;base64,' + data);
		var bitmap = await createImageBitmap(await response.blob());
		var canvas = document.createElement('canvas');
		canvas.width = bitmap.width;
		canvas.height = bitmap.height;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(bitmap, 0, 0);
		var pixel = (x) => [...ctx.getImageData(x, bitmap.height >> 1, 1, 1).data];
		return { width: bitmap.width, height: bitmap.height, left: pixel(2), right: pixel(bitmap.width - 3) };
	}, buffer.toString('base64'));
	return { type: png ? 'PNG' : (jpg ? 'JPG' : (webp ? 'WEBP' : null)), ...info };
}

/** reads ZIP by its central directory, checks CRC */
function read_zip(buffer) {
	const end = buffer.length - 22;
	expect(buffer.readUInt32LE(end)).toBe(0x06054B50);
	const files = {};
	let position = buffer.readUInt32LE(end + 16);
	for (let i = 0; i < buffer.readUInt16LE(end + 10); i++) {
		expect(buffer.readUInt32LE(position)).toBe(0x02014B50);
		const size = buffer.readUInt32LE(position + 24);
		const name_length = buffer.readUInt16LE(position + 28);
		const offset = buffer.readUInt32LE(position + 42);
		const name = buffer.subarray(position + 46, position + 46 + name_length).toString('utf8');
		expect(buffer.readUInt32LE(offset)).toBe(0x04034B50);
		const start = offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28);
		const data = buffer.subarray(start, start + size);
		if (zlib.crc32) {
			expect(buffer.readUInt32LE(position + 16)).toBe(zlib.crc32(data));
		}
		files[name] = data;
		position += 46 + name_length;
	}
	expect(position).toBe(end);
	return files;
}

async function open_dialog(page, files, values = {}) {
	await page.evaluate(() => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', 'file/batch.batch', { target: 'file/batch.batch' });
	});
	await page.locator('#batch_files').setInputFiles(files);
	await set_values(page, values);
}

async function set_values(page, values) {
	for (const name in values) {
		const field = page.locator('#pop_data_' + name);
		if (typeof values[name] == 'boolean') {
			await field.setChecked(values[name]);
		}
		else if (name == 'resize' || name == 'type') {
			await field.selectOption(values[name]);
		}
		else {
			await field.fill(String(values[name]));
		}
	}
}

/** starts batch and returns downloaded file */
async function run(page) {
	const [download] = await Promise.all([page.waitForEvent('download'), ok(page)]);
	return { name: download.suggestedFilename(), data: fs.readFileSync(await download.path()) };
}

test('ZIP: fit into size, same type, names, document does not change', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const before = await h.wait_idle(page);
	await open_dialog(page, [
		await make_image(page, 'wide ąž.png', 400, 200),
		await make_image(page, 'tall.jpeg', 200, 400, 'image/jpeg'),
		await make_image(page, 'small.webp', 50, 40, 'image/webp'),
		await make_image(page, 'Small.webp', 50, 40, 'image/webp'),
	], { resize: 'fit', width: 100, height: 100, prefix: 'a/', suffix: '_s' });
	await expect(page.locator('#batch_count')).toHaveText('4');

	const zip = await run(page);
	expect(zip.name).toBe('images.zip');
	const files = read_zip(zip.data);
	expect(Object.keys(files)).toEqual(['a_wide ąž_s.png', 'a_tall_s.jpeg', 'a_small_s.webp', 'a_Small_s-2.webp']);
	const wide = await read_image(page, files['a_wide ąž_s.png']);
	expect(wide).toMatchObject({ type: 'PNG', width: 100, height: 50, left: [255, 0, 0, 255] });
	expect(wide.right[3]).toBe(0);
	expect(await read_image(page, files['a_tall_s.jpeg'])).toMatchObject({ type: 'JPG', width: 50, height: 100 });
	//not enlarged
	expect(await read_image(page, files['a_small_s.webp'])).toMatchObject({ type: 'WEBP', width: 50, height: 40 });

	await expect(page.locator('#batch_status')).toContainText('Saved files: 4');
	await expect(page.locator('#batch_errors')).toHaveCount(0);
	await ok(page);
	expect((await h.wait_idle(page))).toEqual(before);
	expect(report.errors).toEqual([]);
});

test('one file is downloaded without ZIP, percent, JPG has white background', async ({ page }) => {
	await h.open_app(page);
	await open_dialog(page, [await make_image(page, 'photo.png', 40, 20)], { type: 'JPG', resize: 'percent', percent: 200 });
	const file = await run(page);
	expect(file.name).toBe('photo.jpg');
	const info = await read_image(page, file.data);
	expect(info).toMatchObject({ type: 'JPG', width: 80, height: 40 });
	expect(Math.min(...info.right)).toBeGreaterThan(250);
});

test('transparency can be removed, only one side is given, small image is enlarged', async ({ page }) => {
	await h.open_app(page);
	await open_dialog(page, [await make_image(page, 'photo.png', 40, 20)],
		{ resize: 'fit', width: '', height: 40, no_enlarge: false, transparency: false });
	const info = await read_image(page, (await run(page)).data);
	expect(info).toMatchObject({ type: 'PNG', width: 80, height: 40, right: [255, 255, 255, 255] });
});

test('same type: AVIF files have own quality, only used fields are shown', async ({ page }) => {
	await h.open_app(page);
	const avif = Buffer.from(await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 40;
		canvas.height = 20;
		canvas.getContext('2d').fillRect(0, 0, 20, 20);
		var blob = await window.FileSave.encode(canvas, 'AVIF', 0.6);
		var encode = window.FileSave.encode;
		window.__qualities = {};
		window.FileSave.encode = function (canvas, type, quality) {
			window.__qualities[type] = quality;
			return encode.call(this, canvas, type, quality);
		};
		return [...new Uint8Array(await blob.arrayBuffer())];
	}));
	const files = [
		{ name: 'a.avif', mimeType: 'image/avif', buffer: avif },
		await make_image(page, 'b.jpg', 40, 20, 'image/jpeg'),
		await make_image(page, 'c.png', 40, 20),
	];
	const quality = page.locator('#pop_data_quality');
	const quality_avif = page.locator('#pop_data_quality_avif');
	await open_dialog(page, [files[0]]);
	await expect(quality).toBeHidden();
	await expect(quality_avif).toHaveValue('60');
	await page.locator('#batch_files').setInputFiles([files[2]]);
	await expect(quality).toBeHidden();
	await expect(quality_avif).toBeHidden();
	await page.locator('#batch_files').setInputFiles(files);
	await expect(quality).toBeVisible();
	await expect(quality_avif).toBeVisible();
	await set_values(page, { type: 'AVIF' });
	await expect(quality_avif).toBeHidden();
	await expect(quality).toHaveValue('60');
	await set_values(page, { type: 'Same as original', quality: 80, quality_avif: 50 });

	const result = read_zip((await run(page)).data);
	expect(Object.keys(result)).toEqual(['a.avif', 'b.jpg', 'c.png']);
	expect(result['a.avif'].subarray(4, 12).toString()).toBe('ftypavif');
	expect(await page.evaluate(() => window.__qualities)).toMatchObject({ AVIF: 0.5, JPG: 0.8 });
});

test('broken file does not stop other ones, its name is not HTML', async ({ page }) => {
	const report = await h.open_app(page);
	await open_dialog(page, [
		{ name: '<img src=x onerror=alert(1)>.png', mimeType: 'image/png', buffer: Buffer.from('broken') },
		await make_image(page, 'good.png', 40, 20),
	]);
	const files = read_zip((await run(page)).data);
	expect(Object.keys(files)).toEqual(['good.png']);
	await expect(page.locator('#batch_errors li')).toHaveText(['<img src=x onerror=alert(1)>.png - Image could not be loaded.']);
	await expect(page.locator('#batch_errors img')).toHaveCount(0);
	expect(report.errors).toEqual([]);
});

test('wrong settings: dialog is shown again with the same files and values', async ({ page }) => {
	await h.open_app(page);
	await open_dialog(page, [await make_image(page, 'photo.png', 40, 20)],
		{ resize: 'fit', width: '', height: '', suffix: '"x' });
	await ok(page);
	await expect(page.locator('.ajs-message.ajs-error')).toContainText('Missing at least 1 size parameter');
	await expect(page.locator('#batch_count')).toHaveText('1');
	await expect(page.locator('#pop_data_suffix')).toHaveValue('"x');
	await set_values(page, { width: 20 });
	const file = await run(page);
	expect(file.name).toBe('photo_x.png');
	expect(await read_image(page, file.data)).toMatchObject({ width: 20, height: 10 });
});

test('cancel stops the job, nothing is downloaded', async ({ page }) => {
	await h.open_app(page);
	let downloads = 0;
	page.on('download', () => downloads++);
	await page.evaluate(() => {
		var encode = window.FileSave.encode;
		window.__encoded = 0;
		window.FileSave.encode = async function (...args) {
			window.__encoded++;
			await new Promise((resolve) => {
				window.__continue = resolve;
			});
			return encode.apply(this, args);
		};
	});
	await open_dialog(page, [await make_image(page, 'a.png', 40, 20), await make_image(page, 'b.png', 40, 20)]);
	await ok(page);
	await page.waitForFunction(() => window.__encoded == 1);
	await expect(page.locator('#batch_file')).toHaveText('1 / 2 - a.png');
	await ok(page); //button "Cancel"
	await page.evaluate(() => window.__continue());
	await expect(page.locator('.ajs-message')).toContainText('Batch process was canceled');
	await expect(popup(page)).toHaveCount(0);
	expect(await page.evaluate(() => window.__encoded)).toBe(1);
	expect(downloads).toBe(0);
});

test('folder: existing files are not overwritten, canceled browser dialog returns to settings', async ({ page }) => {
	await h.open_app(page);
	await page.evaluate(async () => {
		var root = await navigator.storage.getDirectory();
		var handle = await root.getFileHandle('photo.png', { create: true });
		var writable = await handle.createWritable();
		await writable.write('original');
		await writable.close();
		window.__cancel = true;
		window.showOpenFilePicker = window.showSaveFilePicker = async () => {};
		window.showDirectoryPicker = async () => {
			if (window.__cancel) throw new DOMException('Canceled', 'AbortError');
			return root;
		};
	});
	const image = await make_image(page, 'photo.png', 40, 20);
	await open_dialog(page, [image, image]);
	await ok(page);
	await expect(page.locator('#batch_count')).toHaveText('2');
	await page.evaluate(() => {
		window.__cancel = false;
	});
	await ok(page);
	await expect(page.locator('#batch_status')).toContainText('Saved files: 2');
	const files = await page.evaluate(async () => {
		var result = {};
		for await (var [name, handle] of (await navigator.storage.getDirectory()).entries()) {
			var file = await handle.getFile();
			result[name] = file.size == 8 ? await file.text() : (await createImageBitmap(file)).width;
		}
		return result;
	});
	expect(files).toEqual({ 'photo.png': 'original', 'photo-2.png': 40, 'photo-3.png': 40 });
});
