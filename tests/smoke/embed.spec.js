/*
 * API for pages that show miniPaint in iframe (window.miniPaint, core/base-embed.js). All values are created in the
 * parent page, like other websites do it: "instanceof" does not work with them.
 */
const { test, expect } = require('@playwright/test');

/** opens example, functions in parent page: __canvas(), __info(blob), window.__editor, window.__app */
async function setup(page) {
	const errors = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/examples/open-edit-save.html');
	await page.evaluate(async () => {
		window.__app = document.getElementById('editor').contentWindow;
		window.__editor = window.__app.miniPaint;
		await window.__editor.ready;
		//left half is of given color, right one is transparent
		window.__canvas = function (width, height, color) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, width / 2, height);
			return canvas;
		};
		window.__blob = (canvas, type) => new Promise((resolve) => canvas.toBlob(resolve, type));
		window.__info = async function (blob) {
			var bitmap = await createImageBitmap(blob);
			var canvas = document.createElement('canvas');
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			var ctx = canvas.getContext('2d');
			ctx.drawImage(bitmap, 0, 0);
			var pixel = (x) => [...ctx.getImageData(x, 5, 1, 1).data];
			return { type: blob.type, width: bitmap.width, height: bitmap.height, left: pixel(5), right: pixel(bitmap.width - 5) };
		};
		window.__layers = () => window.__app.AppConfig.layers.map((layer) => [layer.name, layer.type, layer.width, layer.height]);
		window.__unsaved = () => window.__app.dispatchEvent(new window.__app.Event('beforeunload', { cancelable: true })) == false;
	});
	return errors;
}

const RED = [255, 0, 0, 255];
const EMPTY = [0, 0, 0, 0];

test('open: canvas, image, bitmap, file, address, each replaces document', async ({ page }) => {
	const errors = await setup(page);
	const results = await page.evaluate(async () => {
		var canvas = window.__canvas(60, 40, '#ff0000');
		var blob = await window.__blob(canvas, 'image/png');
		var image = new Image();
		image.src = canvas.toDataURL();
		image.width = 10; //shown size is not size of image
		var sources = {
			canvas: canvas,
			image: image,
			bitmap: await createImageBitmap(canvas),
			blob: blob,
			file: new File([blob], 'file.png', { type: 'image/png' }),
			data_url: canvas.toDataURL(),
		};
		var results = {};
		for (var key in sources) {
			await window.__editor.open(window.__canvas(200, 100, '#00ff00'), { name: 'previous' });
			await window.__editor.open(sources[key], key == 'file' ? {} : { name: key + '.png' });
			results[key] = { layers: window.__layers(), unsaved: window.__unsaved(), info: await window.__info(await window.__editor.export()) };
		}
		return results;
	});
	for (const key of ['canvas', 'image', 'bitmap', 'blob', 'file', 'data_url']) {
		expect(results[key], key).toEqual({
			layers: [[key + '.png', 'image', 60, 40]],
			unsaved: false,
			info: { type: 'image/png', width: 60, height: 40, left: RED, right: EMPTY },
		});
	}

	//address, opened at the same time: the last one stays
	expect(await page.evaluate(async () => {
		await Promise.all([
			window.__editor.open(window.__canvas(30, 30, '#ff0000')),
			window.__editor.open(new URL('../images/logo.avif?v=1', location.href).href),
		]);
		return window.__layers();
	})).toEqual([['logo.avif', 'image', 200, 200]]);

	//undo returns previous document
	expect(await page.evaluate(async () => {
		await window.__app.State.undo_action();
		return window.__layers();
	})).toEqual([['image', 'image', 30, 30]]);
	expect(errors).toEqual([]);
});

test('canvas of other window can be inserted as layer', async ({ page }) => {
	const errors = await setup(page);
	const info = await page.evaluate(async () => {
		await window.__app.Layers.insert({ name: 'test', type: 'image', data: window.__canvas(60, 40, '#ff0000') });
		return window.__info(await window.__editor.export());
	});
	expect(info).toMatchObject({ width: 60, height: 40, left: RED, right: EMPTY });
	expect(errors).toEqual([]);
});

test('export: types, layers are kept in JSON and PSD, old load_json() parameter', async ({ page }) => {
	const errors = await setup(page);
	const result = await page.evaluate(async () => {
		var editor = window.__editor;
		await editor.open(window.__canvas(60, 40, '#ff0000'), { name: 'photo.png' });
		await window.__app.Layers.insert({ name: 'second', type: 'image', data: window.__canvas(20, 20, '#0000ff') });
		var result = {
			jpg: await window.__info(await editor.export({ type: 'jpeg', quality: 100 })),
			webp: (await editor.export({ type: 'WEBP' })).type,
			smaller: (await editor.export({ type: 'JPG', quality: 5 })).size < (await editor.export({ type: 'JPG', quality: 100 })).size,
			layers: {},
		};
		var json = await editor.export({ type: 'JSON' });
		var sources = { json: json, object: JSON.parse(await json.text()), psd: await editor.export({ type: 'PSD' }) };
		for (var key in sources) {
			await editor.open(window.__canvas(10, 10, '#00ff00'));
			await editor.open(sources[key], { name: 'photo.jpg' });
			result.layers[key] = [window.__layers().map((layer) => layer[0]), window.__app.document.title];
		}
		await window.__app.FileOpen.load_json(await json.text(), false);
		result.old_parameter = [window.__layers().length, window.__app.document.title.includes('undefined')];
		return result;
	});
	expect(result.jpg).toMatchObject({ type: 'image/jpeg', width: 60, height: 40, right: [255, 255, 255, 255] });
	expect(result.webp).toBe('image/webp');
	expect(result.smaller).toBe(true);
	for (const key of ['json', 'object', 'psd']) {
		expect(result.layers[key], key).toEqual([['photo.png', 'second'], 'photo.jpg - miniPaint']);
	}
	expect(result.old_parameter).toEqual([2, false]);
	expect(errors).toEqual([]);
});

test('wrong values are rejected and do not change document', async ({ page }) => {
	await setup(page);
	const result = await page.evaluate(async () => {
		var editor = window.__editor;
		await editor.open(window.__canvas(60, 40, '#ff0000'), { name: 'photo.png' });
		var message = (promise) => promise.then(() => 'no error', (error) => error.message);
		return {
			errors: [
				await message(editor.open(null)),
				await message(editor.open('/missing.png')),
				await message(editor.open(new Blob(['x'], { type: 'image/png' }))),
				await message(editor.open(new Blob(['x']), { name: 'a.psd' })),
				await message(editor.open(new Blob(['{}'], { type: 'application/json' }))),
				await message(editor.open({})),
				await message(editor.export({ type: 'DOC' })),
				await message(editor.export({ type: 'JPG', quality: 0.9 })),
			],
			layers: window.__layers(),
		};
	});
	expect(result.errors).not.toContain('no error');
	expect(result.errors.every((message) => message.startsWith('miniPaint: '))).toBe(true);
	expect(result.layers).toEqual([['photo.png', 'image', 60, 40]]);
});

test('Ctrl+S gives image to the page, failed save stays unsaved', async ({ page }) => {
	const errors = await setup(page);
	const frame = page.frameLocator('#editor');
	await page.evaluate(async () => {
		window.__saved = [];
		window.__fail = false;
		window.__editor.on_save = async (file) => {
			if (window.__fail) throw 'Upload <b>failed</b>';
			window.__saved.push([file.name, await window.__info(file.blob)]);
		};
		await window.__editor.open(window.__canvas(60, 40, '#ff0000'), { name: 'photo.png' });
		await window.__app.Layers.insert({ name: 'second', type: 'image', data: window.__canvas(20, 20, '#0000ff') });
		window.__app.focus();
	});
	const unsaved = () => page.evaluate(() => window.__unsaved());
	const saved = () => page.evaluate(() => window.__saved);
	expect(await unsaved()).toBe(true);

	await page.evaluate(() => { window.__fail = true; });
	await page.keyboard.press('Control+s');
	await expect(frame.locator('.ajs-message.ajs-error')).toContainText('Upload <b>failed</b>');
	expect(await unsaved()).toBe(true);

	await page.evaluate(() => { window.__fail = false; });
	await page.keyboard.press('Control+s');
	await expect.poll(unsaved).toBe(false);
	expect(await saved()).toEqual([['photo.png',
		{ type: 'image/png', width: 60, height: 40, left: [0, 0, 255, 255], right: EMPTY }]]);

	//button of the page, opened type is kept, layered document gives PNG
	const names = await page.evaluate(async () => {
		window.__saved = [];
		var json = await window.__editor.export({ type: 'JSON' });
		await window.__editor.open(window.__canvas(60, 40, '#ff0000'), { name: 'photo.jpg' });
		await window.__editor.save();
		await window.__editor.open(json, { name: 'layers.json' });
		await window.__editor.save();
		await window.__editor.open(window.__canvas(60, 40, '#ff0000'), { name: 'no extension' });
		await window.__editor.save();
		return window.__saved.map((item) => [item[0], item[1].type]);
	});
	expect(names).toEqual([['photo.jpg', 'image/jpeg'], ['layers.png', 'image/png'], ['no extension.png', 'image/png']]);
	expect(errors).toEqual([]);
});

test('free transform that is not applied yet is in exported image', async ({ page }) => {
	const errors = await setup(page);
	const result = await page.evaluate(async () => {
		var app = window.__app;
		await window.__editor.open(window.__canvas(60, 40, '#ff0000'), { name: 'photo.png' });
		await app.Layers.Base_gui.GUI_tools.activate_tool('transform');
		var tool = app.Layers.Base_gui.GUI_tools.tools_modules.transform.object;
		await new Promise((resolve) => setTimeout(resolve, 300));
		tool.set_frame('x', 30);
		await new Promise((resolve) => setTimeout(resolve, 300));
		var x_before = app.AppConfig.layers[0].x;
		var info = await window.__info(await window.__editor.export());
		return { x_before, info };
	});
	expect(result.x_before).toBe(0);
	expect(result.info).toMatchObject({ left: EMPTY, right: RED });
	expect(errors).toEqual([]);
});

test('example: open, save, layers', async ({ page }) => {
	const errors = await setup(page);
	const status = page.locator('#status');
	await page.locator('#image').click();
	await expect(status).toHaveText('Opened');
	await page.locator('#save').click();
	await expect(status).toContainText('Saved logo.avif');
	await expect(page.locator('#image')).toHaveAttribute('src', /^blob:/);
	await page.locator('#export_jpg').click();
	await expect(status).toContainText('image/jpeg');
	await page.locator('#save_layers').click();
	await expect(status).toContainText('Layers:');
	await page.locator('#open_layers').click();
	await expect(status).toHaveText('Opened with layers');
	//edited image can be opened again
	await page.locator('#image').click();
	await expect(status).toHaveText('Opened');
	expect(await page.evaluate(() => window.__layers())).toEqual([['logo.avif', 'image', 200, 200]]);
	expect(errors).toEqual([]);
});
