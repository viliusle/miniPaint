/*
 * File > Batch Process: size, type, transparency and names of files, ZIP and folder, broken files, cancel, recorded actions, PSD and
 * JSON files. Current document, history and settings must not change.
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
		else if (name == 'resize' || name == 'type' || name == 'action') {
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

//recorded actions, PSD and JSON

/** steps: [[target, params]] */
async function add_action(page, name, steps) {
	await page.evaluate(({ name, steps }) => {
		window.Recorder.import_actions(JSON.stringify({ type: 'miniPaint actions', version: 1, actions: [
			{ name, steps: steps.map(([target, params]) => ({ target, parameter: null, params: params ?? null })) },
		] }));
	}, { name, steps });
}

const get_storage = (page) => page.evaluate(() => ({ cookie: document.cookie, items: { ...localStorage } }));

/** red and transparent halves, as document with 2 layers: the lower one is blue */
const make_document = (page, type) => page.evaluate(async (type) => {
	var make = (color, width) => {
		var canvas = document.createElement('canvas');
		canvas.width = 40;
		canvas.height = 20;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, width, 20);
		return canvas;
	};
	var layer = (id, name) => ({ id, name, type: 'image', order: id, width: 40, height: 20, width_original: 40, height_original: 20 });
	await window.FileOpen.load_document({
		info: { width: 40, height: 20 },
		layers: [layer(1, 'Blue'), layer(2, 'Red')],
		data: [{ id: 1, data: make('#0000ff', 40) }, { id: 2, data: make('#ff0000', 20) }],
	}, 'open_image', 'Open Image');
	var blob = type == 'PSD' ? (await window.FileSave.encode_psd()).blob : new Blob([window.FileSave.export_as_json()]);
	return [...new Uint8Array(await blob.arrayBuffer())];
}, type);

test('action is played on each file before resize, document and settings do not change', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const name = '<b>Blur</b> & "a"';
	//tool, last layer and selection of one file must not affect other one
	await add_action(page, name, [
		['image/rotate.left'], ['effects/common/invert.invert'], ['layer/new.new'], ['edit/selection.select_all'],
		['edit/selection.deselect'], ['layer/flatten.flatten'],
	]);
	await add_action(page, 'Other', [['image/flip.horizontal']]);
	const before = await h.wait_idle(page);
	const storage = await get_storage(page);
	const files = [
		await make_image(page, 'a.png', 40, 20),
		await make_image(page, 'b.jpg', 60, 20, 'image/jpeg'),
	];
	await open_dialog(page, files, { action: { label: name }, resize: 'percent', percent: 200 });
	await expect(page.locator('#pop_data_action option')).toHaveText(['None', name, 'Other']);
	let result = read_zip((await run(page)).data);
	expect(Object.keys(result)).toEqual(['a.png', 'b.jpg']);
	const a = await read_image(page, result['a.png']);
	//"Rotate left" only enlarges canvas
	expect(a).toMatchObject({ type: 'PNG', width: 80, height: 80 });
	expect(await read_image(page, result['b.jpg'])).toMatchObject({ type: 'JPG', width: 120, height: 120 });
	await expect(page.locator('#batch_status')).toContainText('Saved files: 2');
	await expect(page.locator('iframe')).toHaveCount(0);
	await ok(page);

	//action is remembered, other one is used for the same files
	await open_dialog(page, files[0]);
	await expect(page.locator('#pop_data_action option:checked')).toHaveText(name);
	await set_values(page, { action: { label: 'Other' }, resize: 'none' });
	const other = await read_image(page, (await run(page)).data);
	expect(other).toMatchObject({ width: 40, height: 20, right: [255, 0, 0, 255] });
	expect(other.left[3]).toBe(0);
	await ok(page);

	expect(await h.wait_idle(page)).toEqual(before);
	expect(await get_storage(page)).toEqual(storage);
	expect(report.errors).toEqual([]);
});

test('result is the same as when action is played on opened file', async ({ page }) => {
	await h.open_app(page);
	await add_action(page, 'Test', [['image/rotate.left'], ['effects/common/sepia.sepia', { value: 60 }],
		['layer/duplicate.duplicate'], ['effects/mosaic.mosaic', { param1: 7 }], ['image/flip.vertical']]);
	const image = await make_image(page, 'a.png', 90, 50);
	await open_dialog(page, [image], { action: { label: 'Test' } });
	const batch = (await run(page)).data;
	await ok(page);
	const same = await page.evaluate(async ([source, batch]) => {
		var response = await fetch('data:image/png;base64,' + source);
		await window.miniPaint.open(new File([await response.blob()], 'a.png', { type: 'image/png' }));
		await window.Recorder.play(window.Recorder.actions[0]);
		var canvas = window.DocumentFile.render_document();
		var image = new Image();
		image.src = 'data:image/png;base64,' + batch;
		await image.decode();
		var other = document.createElement('canvas');
		other.width = image.width;
		other.height = image.height;
		other.getContext('2d').drawImage(image, 0, 0);
		return canvas.toDataURL() == other.toDataURL();
	}, [image.buffer.toString('base64'), batch.toString('base64')]);
	expect(same).toBe(true);
});

test('settings, colors and tools changed in batch window are not saved', async ({ page }) => {
	await h.open_app(page);
	await page.evaluate(() => {
		window.Layers.Base_gui.Tools_settings.save_setting('default_units', 'inches');
		localStorage.setItem('test', 'a');
	});
	const storage = await get_storage(page);
	await add_action(page, 'Flip', [['image/flip.horizontal']]);
	await page.evaluate(() => {
		var encode = window.FileSave.encode;
		window.FileSave.encode = function (...args) {
			//iframe is still opened
			var frame = document.querySelector('iframe').contentWindow;
			var settings = frame.Layers.Base_gui.Tools_settings;
			window.__units = [settings.get_setting('default_units')];
			settings.save_setting('default_units', 'centimeters');
			window.__units.push(settings.get_setting('default_units'));
			window.__items = [frame.localStorage.getItem('test')];
			frame.localStorage.setItem('test', 'b');
			window.__items.push(frame.localStorage.getItem('test'));
			frame.localStorage.removeItem('actions');
			window.__history = frame.State.action_history.length;
			return encode.apply(this, args);
		};
	});
	const actions = await page.evaluate(() => localStorage.getItem('actions'));
	await open_dialog(page, [await make_image(page, 'a.png', 40, 20)], { action: { label: 'Flip' } });
	await run(page);
	expect(await page.evaluate(() => [window.__units, window.__items, window.__history]))
		.toEqual([['inches', 'centimeters'], ['a', 'b'], 0]);
	expect(await get_storage(page)).toEqual({ ...storage, items: { ...storage.items, actions } });
});

test('failed step: file is not saved, reason is shown, other files are processed', async ({ page }) => {
	const report = await h.open_app(page);
	//the first image has nothing to trim: it is not an error. The second one is empty.
	await add_action(page, 'Trim', [['image/flip.horizontal'], ['image/trim.trim']]);
	await add_action(page, 'Mask', [['image/flip.horizontal'], ['layer/mask.delete']]);
	await add_action(page, 'Value', [['effects/oil.oil', { param1: 'a' }]]);
	const good = await make_image(page, 'good.jpg', 40, 20, 'image/jpeg');
	const empty = await make_image(page, 'empty.png', 1, 1);
	empty.buffer = Buffer.from(await page.evaluate(() => {
		var canvas = document.createElement('canvas');
		canvas.width = canvas.height = 20;
		return canvas.toDataURL().split(',')[1];
	}), 'base64');
	await open_dialog(page, [empty, good], { action: { label: 'Trim' } });
	const files = read_zip((await run(page)).data);
	expect(Object.keys(files)).toEqual(['good.jpg']);
	await expect(page.locator('#batch_errors li')).toHaveText([/^empty\.png - 2\. Trim - (Canvas|Layer) is empty\.$/]);
	await ok(page);

	await open_dialog(page, [good], { action: { label: 'Mask' } });
	await ok(page);
	await expect(page.locator('#batch_errors li')).toHaveText(['good.jpg - 2. Mask: Delete Mask - Layer has no mask.']);
	await ok(page);

	await open_dialog(page, [good], { action: { label: 'Value' } });
	await ok(page);
	await expect(page.locator('#batch_errors li')).toHaveText([/^good\.jpg - 1\. .*Oil.* - Step failed\.$/]);
	expect(report.errors).toEqual([]);
});

test('PSD and JSON files are rendered, broken one is not replaced with previous file', async ({ page }) => {
	await h.open_app(page);
	const psd = { name: 'a.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: Buffer.from(await make_document(page, 'PSD')) };
	const json = { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(await make_document(page, 'JSON')) };
	const broken_layer = JSON.parse(json.buffer.toString());
	broken_layer.data[0].data = 'data:image/png;base64,AAAA';
	const before = await h.wait_idle(page);
	await add_action(page, 'Flip', [['image/flip.horizontal']]);
	const files = [
		psd,
		{ ...psd, name: 'broken.psd', buffer: Buffer.from('broken') },
		json,
		{ ...json, name: 'broken.json', buffer: Buffer.from('{') },
		{ ...json, name: 'layer.json', buffer: Buffer.from(JSON.stringify(broken_layer)) },
		{ ...json, name: 'package.json', buffer: Buffer.from('{"name": "a"}') },
		await make_image(page, 'c.png', 40, 20),
	];
	const names = ['a.png', 'b.png', 'c.png'];
	const red = [255, 0, 0, 255];
	const blue = [0, 0, 255, 255];
	await open_dialog(page, files);
	let result = read_zip((await run(page)).data);
	expect(Object.keys(result)).toEqual(names);
	for (const name of ['a.png', 'b.png']) {
		expect(await read_image(page, result[name]), name).toMatchObject({ type: 'PNG', width: 40, height: 20, left: red, right: blue });
	}
	const errors = page.locator('#batch_errors li');
	await expect(errors).toHaveText([/^broken\.psd - PSD file could not be opened/, 'broken.json - JSON file could not be opened.',
		/^layer\.json - .*image could not be loaded/, 'package.json - JSON file could not be opened.']);
	await ok(page);

	//active layer is the top one
	await open_dialog(page, [psd, json], { action: { label: 'Flip' }, type: 'JPG' });
	result = read_zip((await run(page)).data);
	expect(Object.keys(result)).toEqual(['a.jpg', 'b.jpg']);
	const flipped = await read_image(page, result['b.jpg']);
	expect(flipped.left[2]).toBeGreaterThan(200);
	expect(flipped.right[0]).toBeGreaterThan(200);
	await ok(page);
	expect(await h.wait_idle(page)).toEqual(before);
});

test('cancel does not wait for running action', async ({ page }) => {
	const report = await h.open_app(page);
	let downloads = 0;
	page.on('download', () => downloads++);
	await add_action(page, 'Flip', [['image/flip.horizontal']]);
	await page.evaluate(() => {
		var modules = window.Layers.Base_gui.modules;
		var load = modules['file/batch'].process_file;
		modules['file/batch'].process_file = async function (file, params, action, batch_window) {
			var frame = await batch_window.load();
			frame.Layers.Base_gui.modules['image/flip'].horizontal = () => {
				window.__started = true;
				return new Promise(() => {});
			};
			return load.call(this, file, params, action, batch_window);
		};
	});
	await open_dialog(page, [await make_image(page, 'a.png', 40, 20)], { action: { label: 'Flip' } });
	await ok(page);
	await page.waitForFunction(() => window.__started);
	await ok(page); //button "Cancel"
	await expect(page.locator('.ajs-message')).toContainText('Batch process was canceled');
	await expect(page.locator('iframe')).toHaveCount(0);
	expect(downloads).toBe(0);
	expect(report.errors).toEqual([]);
});

test('server does not allow frames: files that need them fail, images without action are processed', async ({ page }) => {
	await h.open_app(page);
	await page.route((url) => url.pathname == '/', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, headers: { ...response.headers(), 'x-frame-options': 'DENY' } });
	});
	await open_dialog(page, [
		{ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from('{}') },
		await make_image(page, 'b.png', 40, 20),
	]);
	expect(Object.keys(read_zip((await run(page)).data))).toEqual(['b.png']);
	await expect(page.locator('#batch_errors li')).toHaveText([/^a\.json - .*could not be started in a frame/]);
});
