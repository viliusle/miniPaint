/*
 * PSD files: saved file read with ag-psd directly and opened again in app (rendered image must be the same), files with
 * features that miniPaint does not have, broken files, undo, save and open dialogs.
 */
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { readPsd, writePsdUint8Array, initializeCanvas } = require('ag-psd');
const h = require('./helpers.js');

//pixels are used as ImageData, there is no canvas in node
initializeCanvas(
	() => { throw new Error('No canvas'); },
	(width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
);

/**
 * opens app with functions for pixels
 */
async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(() => {
		window.__make = function (width, height, draw) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			draw(canvas.getContext('2d'));
			return canvas;
		};
		window.__fill = (width, height, color) => window.__make(width, height, (ctx) => {
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, width, height);
		});
		window.__pixels = function () {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			window.Layers.convert_layers_to_canvas(ctx, null, false);
			return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		};
		/** average and max difference. Colors are compared as they look on white. */
		window.__difference = function (a, b) {
			if (a.length != b.length) return { max: 999, average: 999 };
			var max = 0;
			var sum = 0;
			for (var i = 0; i < a.length; i += 4) {
				for (var j = 0; j < 3; j++) {
					var value = Math.abs((255 - a[i + j]) * a[i + 3] - (255 - b[i + j]) * b[i + 3]) / 255;
					max = Math.max(max, value);
					sum += value;
				}
			}
			return { max: Math.round(max * 10) / 10, average: sum / a.length };
		};
		window.__color = function (x, y) {
			var index = (y * window.AppConfig.WIDTH + x) * 4;
			return [...window.__pixels().slice(index, index + 4)];
		};
		window.__layer = (name) => window.AppConfig.layers.find((layer) => layer.name == name);
	});
	return report;
}

/**
 * removes default layers, document is 300x200
 */
async function new_document(page) {
	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 300;
		window.AppConfig.HEIGHT = 200;
		await window.Layers.insert({ id: 10, name: 'Background', type: 'image', x: 0, y: 0, data: window.__make(300, 200, (ctx) => {
			var gradient = ctx.createLinearGradient(0, 0, 300, 200);
			gradient.addColorStop(0, '#ff4000');
			gradient.addColorStop(1, '#2040ff');
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, 300, 200);
		}) });
		for (var layer of [...window.AppConfig.layers]) {
			if (layer.id != 10) await window.Layers.delete(layer.id, true);
		}
	});
	await h.wait_idle(page);
}

/**
 * saves document and returns bytes of file
 */
async function save(page) {
	const result = await page.evaluate(async () => {
		var { blob, warnings } = await window.FileSave.encode_psd();
		var bytes = new Uint8Array(await blob.arrayBuffer());
		var text = '';
		for (var i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return { data: btoa(text), warnings };
	});
	return { bytes: Buffer.from(result.data, 'base64'), warnings: result.warnings };
}

async function open(page, bytes) {
	await page.evaluate(async (data) => {
		var bytes = Uint8Array.from(atob(data), (item) => item.charCodeAt(0));
		await window.FileOpen.open_psd(bytes.buffer);
	}, Buffer.from(bytes).toString('base64'));
	return h.wait_idle(page);
}

/**
 * saves and opens document. Image must be the same.
 */
async function round_trip(page, max = 2, average = 0.5) {
	await page.evaluate(() => { window.__before = window.__pixels(); });
	const saved = await save(page);
	await open(page, saved.bytes);
	const difference = await page.evaluate(() => window.__difference(window.__before, window.__pixels()));
	expect(difference.max, JSON.stringify(difference)).toBeLessThanOrEqual(max);
	expect(difference.average).toBeLessThanOrEqual(average);
	return { ...saved, psd: readPsd(saved.bytes, { useImageData: true, skipThumbnail: true }) };
}

const image = (width, height, color) => {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < data.length; i += 4) data.set(color, i);
	return { width, height, data };
};
const make_psd = (psd) => Buffer.from(writePsdUint8Array({ width: 40, height: 30, ...psd }));
const alerts = (page, type) => page.locator('.ajs-message.ajs-' + type).allInnerTexts();

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}

test('layers, groups and settings are saved and opened', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	await page.evaluate(async () => {
		var insert = (settings) => window.Layers.insert(settings, false);
		window.AppConfig.guides = [{ x: 30, y: null }, { x: null, y: 70 }];
		await insert({ id: 20, name: 'Base ąč 日本', type: 'image', x: 20, y: 30, opacity: 60, composition: 'multiply',
			data: window.__fill(100, 80, 'rgba(0, 200, 80, 0.7)') });
		await insert({ id: 21, name: 'Clipped', type: 'image', x: 60, y: 10, composition: 'multiply', clipped: true, data: window.__fill(100, 60, '#ffff00') });
		await insert({ id: 22, name: 'Hidden', type: 'image', x: 0, y: 0, visible: false, data: window.__fill(50, 50, '#000000') });
		await insert({ id: 30, name: 'Outer', type: 'group', composition: 'pass-through', color: null, opacity: 80, parent_id: 0,
			x: null, y: null, width: null, height: null, rotate: null });
		await insert({ id: 31, name: 'Inner', type: 'group', composition: 'screen', color: null, parent_id: 30, params: { collapsed: true },
			x: null, y: null, width: null, height: null, rotate: null });
		await insert({ id: 32, name: 'In inner', type: 'image', parent_id: 31, x: 150, y: 50, data: window.__fill(90, 90, '#305070') });
		await insert({ id: 33, name: 'In outer', type: 'image', parent_id: 30, x: 200, y: 120, data: window.__fill(150, 120, '#aa2060') });
		//outside of document on all sides, scaled and rotated
		await insert({ id: 34, name: 'Rotated', type: 'image', parent_id: 0, x: -30, y: 120, width: 120, height: 60, width_original: 60,
			height_original: 30, rotate: 30, data: window.__fill(60, 30, '#20ffff') });
	});
	await h.wait_idle(page);

	const { psd, warnings } = await round_trip(page);
	expect(warnings).toEqual([]);
	expect(psd.children.map((layer) => layer.name)).toEqual(['Background', 'Base ąč 日本', 'Clipped', 'Hidden', 'Outer', 'Rotated']);
	expect(psd.children[1]).toMatchObject({ left: 20, top: 30, right: 120, bottom: 110, blendMode: 'multiply' });
	expect(psd.children[1].opacity).toBeCloseTo(0.6, 2);
	expect(psd.children[2]).toMatchObject({ clipping: true, blendMode: 'multiply' });
	expect(await page.evaluate(() => [window.__layer('Clipped').clipped, window.__layer('Clipped').composition])).toEqual([true, 'multiply']);
	expect(psd.children[3].hidden).toBe(true);
	expect(psd.children[4].blendMode).toBe('pass through');
	expect(psd.children[4].children[0]).toMatchObject({ name: 'Inner', blendMode: 'screen', opened: false });
	//image of whole document, for programs that do not read layers
	expect([psd.imageData.width, psd.imageData.height]).toEqual([300, 200]);
	expect(Math.abs(psd.imageData.data[0] - 255) + Math.abs(psd.imageData.data[1] - 64) + psd.imageData.data[2]).toBeLessThan(5);
	expect(psd.imageResources.gridAndGuidesInformation.guides).toMatchObject([
		{ location: 30, direction: 'vertical' }, { location: 70, direction: 'horizontal' },
	]);

	const opened = await page.evaluate(() => ({
		guides: window.AppConfig.guides,
		inner: window.__layer('Inner').params.collapsed,
		parents: ['In inner', 'In outer'].map((name) => window.AppConfig.layers.find((item) => item.id == window.__layer(name).parent_id).name),
		offset: [window.__layer('In outer').x, window.__layer('In outer').width],
	}));
	expect(opened).toEqual({ guides: [{ x: 30, y: null }, { x: null, y: 70 }], inner: true, parents: ['Inner', 'Outer'], offset: [200, 150] });
	await finish(page, report);
});

test('masks and adjustment layers', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	await page.evaluate(async () => {
		var insert = (settings) => window.Layers.insert(settings, false);
		var mask = (width, height) => window.__make(width, height, (ctx) => {
			var gradient = ctx.createLinearGradient(0, 0, width, 0);
			gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
			gradient.addColorStop(1, 'rgba(0, 0, 0, 1)');
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, width, height);
		});
		await insert({ id: 20, name: 'Masked', type: 'image', x: 20, y: 30, data: window.__fill(100, 80, '#00ff00'), mask: mask(100, 80) });
		await insert({ id: 21, name: 'Disabled', type: 'image', x: 150, y: 30, data: window.__fill(50, 50, '#ffffff'), mask: mask(50, 50),
			mask_enabled: false });
		await insert({ id: 22, name: 'Rotated', type: 'image', x: 180, y: 90, width: 100, height: 60, width_original: 50, height_original: 30,
			rotate: 20, data: window.__fill(50, 30, '#ffffff'), mask: mask(50, 30) });
		var empty = { type: 'adjustment', color: null, x: null, y: null, width: null, height: null, rotate: null };
		var tone = { in_black: 20, gamma: 1.2, in_white: 230, out_black: 10, out_white: 240 };
		var none = { in_black: 0, gamma: 1, in_white: 255, out_black: 0, out_white: 255 };
		await insert({ ...empty, id: 30, name: 'Levels', data: { kind: 'levels', rgb: tone, red: none, green: none, blue: none } });
		await insert({ ...empty, id: 31, name: 'Exposure', data: { kind: 'exposure', exposure: 0.5, offset: 0, gamma: 1 },
			mask: mask(120, 60), x: 40, y: 100, width: 120, height: 60, width_original: 120, height_original: 60, rotate: 0 });
	});
	await h.wait_idle(page);

	const before = await page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.type == 'adjustment').map((layer) => layer.data));
	const { psd } = await round_trip(page, 3);
	expect(psd.children[1].mask).toMatchObject({ left: 20, top: 30, right: 120, bottom: 110, disabled: false });
	expect(psd.children[2].mask.disabled).toBe(true);
	expect(psd.children[4].adjustment.type).toBe('levels');
	expect(psd.children[5].adjustment.type).toBe('exposure');
	const after = await page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.type == 'adjustment').map((layer) => layer.data));
	expect(after.map((data) => data.kind)).toEqual(before.map((data) => data.kind));
	expect(await page.evaluate(() => [window.__layer('Disabled').mask != null, window.__layer('Disabled').mask_enabled])).toEqual([true, false]);
	await finish(page, report);
});

test('adjustment values survive save and open', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	await page.evaluate(async () => {
		var tone = (value) => ({ in_black: value, gamma: 1.3, in_white: 250 - value, out_black: 5, out_white: 245 });
		var hue_saturation = () => {
			var data = { kind: 'hue_saturation' };
			for (var name of ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas']) {
				data[name] = { hue: 0, saturation: 0, lightness: 0 };
			}
			return data;
		};
		var list = [
			{ kind: 'levels', rgb: tone(10), red: tone(20), green: tone(30), blue: tone(40) },
			{ kind: 'curves', rgb: [[0, 10], [100, 140], [255, 250]], red: [[0, 0], [255, 255]], green: [[20, 0], [255, 200]], blue: [[0, 0], [255, 255]] },
			Object.assign(hue_saturation(), { hue: -40, saturation: 30, lightness: -10, colorize: false,
				reds: { hue: 15, saturation: -20, lightness: 10 }, cyans: { hue: -90, saturation: 40, lightness: -30 } }),
			Object.assign(hue_saturation(), { hue: -60, saturation: 20, lightness: 5, colorize: true }),
			{ kind: 'exposure', exposure: 0.75, offset: 0.02, gamma: 1.2 },
			{ kind: 'color_balance', shadows_red: 10, shadows_green: -20, shadows_blue: 30, midtones_red: -40, midtones_green: 50,
				midtones_blue: -60, highlights_red: 70, highlights_green: -80, highlights_blue: 90, preserve_luminosity: false },
			{ kind: 'brightness_contrast', brightness: 40, contrast: -30, legacy: false },
			{ kind: 'brightness_contrast', brightness: -20, contrast: 60, legacy: true },
			{ kind: 'vibrance', vibrance: 60, saturation: -15 },
			{ kind: 'black_white', reds: 10, yellows: -20, greens: 130, cyans: 40, blues: 50, magentas: 60, tint: true, tint_color: '#c0a080' },
			{ kind: 'channel_mixer', red: { red: 80, green: 30, blue: -10, constant: 5 }, green: { red: 0, green: 100, blue: 0, constant: 0 },
				blue: { red: 20, green: 0, blue: 70, constant: -8 }, gray: { red: 40, green: 40, blue: 20, constant: 0 }, monochrome: false },
			{ kind: 'channel_mixer', red: { red: 100, green: 0, blue: 0, constant: 0 }, green: { red: 0, green: 100, blue: 0, constant: 0 },
				blue: { red: 0, green: 0, blue: 100, constant: 0 }, gray: { red: 50, green: 70, blue: -20, constant: 3 }, monochrome: true },
			Object.assign({ kind: 'selective_color' }, Object.fromEntries(['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites',
				'neutrals', 'blacks'].map((name, i) => [name, { cyan: i * 10, magenta: 5 - i * 5, yellow: i, black: 40 - i * 10 }])), { absolute: true }),
			{ kind: 'gradient_map', stops: [[0, '#102030'], [90, '#c04020'], [255, '#fff0a0']], reverse: true },
			{ kind: 'color_lookup', name: 'Look', size: 2, table: btoa(String.fromCharCode(...[0, 0, 40, 255, 20, 0, 0, 200, 30, 230, 255, 0,
				10, 0, 255, 255, 0, 200, 0, 255, 255, 255, 240, 220])), curve: null },
		];
		for (var data of list) {
			await window.Layers.insert({ name: data.kind, type: 'adjustment', color: null, data: data,
				x: null, y: null, width: null, height: null, rotate: null }, false);
		}
	});
	await h.wait_idle(page);
	const read = () => page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.type == 'adjustment').map((layer) => layer.data));
	const before = await read();
	expect(before.length).toBe(15);
	await round_trip(page);
	expect(await read()).toEqual(before);
	await finish(page, report);
});

test('gradient map with midpoints, broken LUT', async ({ page }) => {
	const report = await setup(page);
	const color = (value) => ({ r: value, g: value, b: value });
	await open(page, make_psd({ children: [
		{ name: 'Image', left: 0, top: 0, imageData: image(40, 30, [100, 150, 200, 255]) },
		{ name: 'Map', adjustment: { type: 'gradient map', gradientType: 'solid', opacityStops: [], colorStops: [
			{ color: color(0), location: 0, midpoint: 0.2 }, { color: color(200), location: 1, midpoint: 0.5 }] } },
		{ name: 'Broken', adjustment: { type: 'color lookup', lutFormat: 'cube', lut3DFileData: new TextEncoder().encode('LUT_3D_SIZE 9') } },
	] }));
	expect(await page.evaluate(() => window.__layer('Map').data.stops)).toEqual([[0, '#000000'], [51, '#646464'], [255, '#c8c8c8']]);
	expect(await page.evaluate(() => window.__layer('Broken') == null)).toBe(true);
	expect((await alerts(page, 'warning')).join()).toContain('adjustment layers');
	await finish(page, report);
});

test('styles and shadow', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	const styles = {
		drop_shadow: { color: '#102030', opacity: 60, angle: 135, distance: 8, spread: 10, size: 12 },
		inner_shadow: { color: '#000000', composition: 'multiply', opacity: 75, angle: -30, distance: 4, choke: 20, size: 6 },
		outer_glow: { size: 20, spread: 10, color: '#ffff00', opacity: 70 },
		inner_glow: { color: '#ffffbe', composition: 'screen', opacity: 50, source: 'center', choke: 5, size: 9 },
		bevel: { style: 'emboss', depth: 250, direction: 'down', size: 7, soften: 2, angle: 60, altitude: 40,
			highlight_color: '#ffffff', highlight_composition: 'screen', highlight_opacity: 80,
			shadow_color: '#200000', shadow_composition: 'multiply', shadow_opacity: 65 },
		stroke: { size: 6, position: 'outside', color: '#204080', opacity: 80 },
		color_overlay: { color: '#ff00ff', opacity: 50, composition: 'multiply' },
		gradient_overlay: { color_1: '#ff0000', color_2: '#0000ff', reverse: true, composition: 'overlay', opacity: 90,
			style: 'radial', angle: 45, scale: 120 },
	};
	await page.evaluate(async (styles) => {
		await window.Layers.insert({ id: 20, name: 'Styled', type: 'image', x: 80, y: 60, data: window.__fill(100, 70, '#ffffff'),
			styles: styles }, false);
		//old shadow filter becomes drop shadow style
		await window.Layers.insert({ id: 21, name: 'Shadow', type: 'image', x: 10, y: 10, data: window.__fill(30, 30, '#ffffff'),
			filters: [{ id: 5, name: 'shadow', params: { x: 12, y: 16, value: 5, color: '#000000' } }] }, false);
	}, styles);
	await h.wait_idle(page);
	const { psd } = await round_trip(page, 8, 2);
	const effects = psd.children.find((layer) => layer.name == 'Styled').effects;
	expect(effects.stroke[0].size.value).toBe(6);
	expect(effects.bevel.style).toBe('emboss');
	expect(effects.gradientOverlay[0].type).toBe('radial');
	const shadow = psd.children.find((layer) => layer.name == 'Shadow').effects.dropShadow[0];
	expect([shadow.distance.value, shadow.size.value]).toEqual([20, 10]);
	expect(await page.evaluate(() => ['Styled', 'Shadow'].map((name) => {
		var layer = window.__layer(name);
		return { styles: layer.styles, filters: layer.filters };
	}))).toEqual([
		{ styles: styles, filters: [] },
		{ styles: { drop_shadow: { color: '#000000', opacity: 100, angle: 127, distance: 20, spread: 0, size: 10 } }, filters: [] },
	]);
	await finish(page, report);
});

test('text stays editable, shapes and filters are saved as pixels', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	await page.evaluate(async () => {
		await window.Layers.insert({ id: 20, name: 'Text', type: 'text', render_function: ['text', 'render'], is_vector: true,
			x: 40, y: 20, width: 200, height: 80, rotate: 0,
			params: { boundary: 'dynamic', kerning: 'metrics', text_direction: 'ltr', wrap_direction: 'ttb', halign: 'left', valign: 'top', wrap: 'letter' },
			data: [[{ text: 'Hello ', meta: { family: 'Arial', size: 40 } }, { text: 'PSD', meta: { family: 'Arial', size: 40, bold: true, fill_color: '#ffffff' } }],
				[{ text: 'line 2', meta: { family: 'Arial', size: 30 } }]],
		}, false);
		await window.Layers.insert({ id: 21, name: 'Blurred', type: 'image', x: 200, y: 120, data: window.__fill(60, 40, '#ffffff'),
			filters: [{ id: 6, name: 'blur', params: { value: 5 } }] }, false);
	});
	await page.waitForTimeout(500);
	await h.wait_idle(page);
	const { psd, warnings } = await round_trip(page, 60, 0.5);
	expect(warnings).toEqual(['layer filters (saved as pixels)']);
	expect(psd.children[1].text.text.replace(/\r/g, '\n')).toBe('Hello PSD\nline 2');
	const opened = await page.evaluate(() => ({ text: window.__layer('Text'), blurred: window.__layer('Blurred') }));
	expect(opened.text.type).toBe('text');
	expect(opened.text.data.map((line) => line.map((span) => span.text).join(''))).toEqual(['Hello PSD', 'line 2']);
	expect(opened.blurred.type).toBe('image');
	expect(opened.blurred.filters).toEqual([]);
	await finish(page, report);
});

test('blend modes that canvas does not have are kept', async ({ page }) => {
	const report = await setup(page);
	const modes = ['linear burn', 'vivid light', 'linear light', 'pin light', 'hard mix', 'subtract', 'divide'];
	await open(page, make_psd({ children: modes.map((mode) => (
		{ name: mode, left: 0, top: 0, blendMode: mode, imageData: image(40, 30, [100, 150, 200, 255]) })) }));
	expect(await page.evaluate((modes) => modes.map((mode) => window.__layer(mode).composition), modes))
		.toEqual(modes.map((mode) => mode.replace(' ', '-')));
	expect(await alerts(page, 'warning')).toEqual([]);
	const psd = readPsd((await save(page)).bytes, { useImageData: true, skipThumbnail: true });
	expect(psd.children.map((layer) => layer.blendMode)).toEqual(modes);
	await finish(page, report);
});

test('features that app does not have are replaced, with warning', async ({ page }) => {
	const report = await setup(page);
	const mask = image(20, 30, [0, 0, 0, 255]);
	await open(page, make_psd({ children: [
		{ name: 'Fill', vectorFill: { type: 'color', color: { r: 10, g: 20, b: 200 } } },
		{ name: 'Masked group', mask: { left: 0, top: 0, right: 20, bottom: 30, defaultColor: 255, imageData: mask }, children: [
			{ name: 'Red', left: 0, top: 0, imageData: image(40, 30, [255, 0, 0, 255]) },
		] },
		{ name: 'Dissolve', left: 30, top: 0, blendMode: 'dissolve', imageData: image(5, 5, [0, 255, 0, 255]) },
		{ name: 'Posterize', adjustment: { type: 'posterize', levels: 4 } },
		{ name: 'Other font', left: 0, top: 25, imageData: image(10, 5, [255, 255, 255, 255]), text: { text: 'abc', style: { font: { name: 'NoSuchFont' }, fontSize: 10 } } },
	] }));
	expect(await page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT])).toEqual([40, 30]);
	//mask of group hides left side of its layer
	expect(await page.evaluate(() => window.__color(5, 15))).toEqual([10, 20, 200, 255]);
	expect(await page.evaluate(() => window.__color(25, 15))).toEqual([255, 0, 0, 255]);
	expect(await page.evaluate(() => window.__color(32, 2))).toEqual([0, 255, 0, 255]);
	expect(await page.evaluate(() => window.__color(5, 27))).toEqual([255, 255, 255, 255]);
	expect(await page.evaluate(() => window.__layer('Posterize') == null)).toBe(true);
	//group keeps its mask
	expect(await page.evaluate(() => window.__layer('Masked group').mask != null)).toBe(true);
	const text = (await alerts(page, 'warning')).join();
	for (const part of ['blend modes', 'adjustment layers', 'text with other fonts']) {
		expect(text).toContain(part);
	}
	expect(text).not.toContain('masks of groups');
	await finish(page, report);
});

test('file without layers', async ({ page }) => {
	const report = await setup(page);
	await open(page, make_psd({ imageData: image(40, 30, [50, 100, 150, 255]) }));
	expect(await page.evaluate(() => window.AppConfig.layers.map((layer) => [layer.name, layer.type, layer.width, layer.height])))
		.toEqual([['Background', 'image', 40, 30]]);
	expect(await page.evaluate(() => window.__color(20, 20))).toEqual([50, 100, 150, 255]);
	await finish(page, report);
});

test('opening replaces document and can be undone', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	const before = await h.wait_idle(page);
	const bytes = make_psd({ children: [{ name: 'One', left: 5, top: 6, imageData: image(10, 10, [1, 2, 3, 255]) }] });
	//same as drop of file, with image that is added above
	await page.evaluate(async (data) => {
		var bytes = Uint8Array.from(atob(data), (item) => item.charCodeAt(0));
		var png = await new Promise((resolve) => window.__fill(8, 8, '#ff0000').toBlob(resolve));
		await window.FileOpen.open_handler({ target: { files: [new File([png], 'a.png', { type: 'image/png' }),
			new File([bytes], 'TEST.PSD', { type: 'image/vnd.adobe.photoshop' })] } });
	}, bytes.toString('base64'));
	await expect.poll(() => page.evaluate(() => window.AppConfig.layers.map((layer) => layer.name))).toEqual(['One', 'a.png']);
	const after = await h.wait_idle(page);
	expect([after.document.width, after.document.height]).toEqual([40, 30]);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

test('broken files show error and do not change document', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	const before = await h.wait_idle(page);
	const good = make_psd({ children: [{ name: 'One', left: 0, top: 0, imageData: image(40, 30, [1, 2, 3, 255]) }] });
	const huge = Buffer.from(good);
	huge.writeUInt32BE(300000, 14); //height
	for (const bytes of [Buffer.from('not a psd file <img src=x onerror=alert(1)>'), good.subarray(0, 60), huge, Buffer.alloc(0)]) {
		await open(page, bytes);
		const messages = page.locator('.ajs-message.ajs-error');
		await expect(messages.last()).toContainText('PSD file could not be opened');
		//click closes message
		await messages.last().click();
		await expect(messages).toHaveCount(0, { timeout: 10000 });
	}
	expect((await h.get_state(page)).document).toEqual(before.document);
	expect(await page.evaluate(() => window.AppConfig.background_tasks)).toBe(0);
	expect(report.errors).toEqual([]);
});

test('save dialog writes PSD file', async ({ page }) => {
	const report = await setup(page);
	await new_document(page);
	await page.evaluate(() => window.FileSave.save());
	const types = () => page.locator('[name=type]').evaluateAll((items) => items.map((item) => item.value.split(' ')[0]));
	expect(await types()).toEqual(['JSON', 'PSD']);
	await page.locator('#pop_data_name').fill('my file');
	await page.locator('[name=type][value^=PSD]').check();
	await expect(page.locator('#popup-tr-layers')).toBeHidden();
	await expect(page.locator('#file_size')).toHaveText(/\d/, { timeout: 20000 }); //first use also loads encoder
	const size = await page.locator('#file_size').innerText();
	const download = page.waitForEvent('download');
	await page.locator('#popups .popup [data-id="popup_ok"]').click();
	const file = await download;
	expect(file.suggestedFilename()).toBe('my file.psd');
	const bytes = fs.readFileSync(await file.path());
	expect(size).not.toBe('-');
	expect(readPsd(bytes, { useImageData: true }).children.map((layer) => layer.name)).toEqual(['Background']);

	//export is only for flat images
	await page.evaluate(() => window.FileSave.export());
	expect(await types()).toContain('PNG');
	expect(await types()).not.toContain('PSD');
	expect(await types()).not.toContain('JSON');
	await finish(page, report);
});

const rgb = (r, g, b) => ({ r, g, b });

test('gradient fill layers', async ({ page }) => {
	const report = await setup(page);
	const fill = { type: 'solid', name: 'x', style: 'linear', angle: 0, scale: 1, align: true, colorStops: [
		{ color: rgb(255, 0, 0), location: 0, midpoint: 0.5 }, { color: rgb(0, 0, 255), location: 1, midpoint: 0.5 }],
		opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }] };
	await open(page, make_psd({ width: 100, height: 60, children: [
		{ name: 'Linear', vectorFill: fill },
		{ name: 'Up', hidden: true, vectorFill: { ...fill, angle: 90, scale: 0.5, offset: { x: 0, y: 0.25 }, reverse: true } },
		{ name: 'Radial', hidden: true, vectorFill: { ...fill, style: 'radial', angle: 30, colorStops: [
			{ color: rgb(0, 0, 0), location: 0, midpoint: 0.25 }, { color: rgb(200, 200, 200), location: 1, midpoint: 0.5 }],
			opacityStops: [{ opacity: 1, location: 0.5, midpoint: 0.5 }, { opacity: 0.5, location: 1, midpoint: 0.5 }] } },
		{ name: 'Masked', hidden: true, vectorFill: fill, mask: { left: 20, top: 10, right: 60, bottom: 40, defaultColor: 0,
			imageData: image(40, 30, [255, 255, 255, 255]) } },
		{ name: 'Noise', hidden: true, vectorFill: { type: 'noise', name: 'n', style: 'linear', angle: 0, min: [0, 0, 0, 0], max: [1, 0.5, 0, 1] } },
	] }));
	const layers = await page.evaluate(() => ['Linear', 'Up', 'Radial', 'Masked', 'Noise'].map((name) => {
		var { type, x, y, width, height, params, mask } = window.__layer(name);
		return { type, box: [x, y, width, height].map((value) => Math.round(value * 100) / 100), params, has_mask: mask != null };
	}));
	expect(layers.map((layer) => layer.type)).toEqual(Array(5).fill('gradient'));
	expect(layers[0].box).toEqual([0, 30, 101, 1]);
	expect(layers[0].params).toEqual({ stops: [[0, '#ff0000', 100], [1, '#0000ff', 100]], style: 'linear', reverse: false, radial_power: 0 });
	//30 px up, center is 15 px below center of document
	expect(layers[1].box).toEqual([50, 60, 1, -29]);
	expect(layers[1].params.reverse).toBe(true);
	expect(layers[2].params.stops).toEqual([[0, '#000000', 100], [0.25, '#646464', 100], [0.5, '#858585', 100], [1, '#c8c8c8', 50]]);
	expect(layers[3].box).toEqual([20, 25, 41, 1]);
	expect(layers[3].has_mask).toBe(true);
	expect(layers[4].params.stops).toEqual([[0, '#000000', 100], [1, '#ff8000', 100]]);
	expect((await alerts(page, 'warning')).join()).toContain('noise gradients');

	const [left, middle] = await page.evaluate(() => [window.__color(1, 5), window.__color(50, 55)]);
	expect(left[0]).toBeGreaterThan(245);
	expect(Math.abs(middle[0] - 127)).toBeLessThan(4);
	const masked = await page.evaluate(() => {
		window.__layer('Linear').visible = false;
		window.__layer('Masked').visible = true;
		return [[10, 25], [21, 25], [58, 25], [70, 25]].map(([x, y]) => window.__color(x, y));
	});
	expect([masked[0][3], masked[3][3]]).toEqual([0, 0]);
	expect(masked[1][0]).toBeGreaterThan(240);
	expect(masked[2][2]).toBeGreaterThan(235);
	await finish(page, report);
});

test('gradient layers are saved as fill layers', async ({ page }) => {
	const report = await setup(page);
	const stops = [[0, '#ff0000', 100], [0.3, '#ffff00', 40], [0.3, '#00ff00', 80], [1, '#0000ff', 100]];
	const styles = ['linear', 'radial', 'angle', 'reflected', 'diamond'];
	for (const [index, style] of styles.entries()) {
		await new_document(page);
		await page.evaluate(async ({ style, stops, reverse }) => {
			var mask = window.__make(300, 200, (ctx) => ctx.fillRect(30, 20, 220, 150));
			await window.Layers.insert({ id: 20, name: 'Gradient', type: 'gradient', render_function: ['gradient', 'render'],
				is_vector: true, rotate: null, color: null, x: 60, y: 50, width: 150, height: 70,
				params: { stops, style, reverse, radial_power: 20 }, mask: mask, mask_x: -60, mask_y: -50, mask_enabled: true }, false);
		}, { style, stops, reverse: index % 2 == 1 });
		await h.wait_idle(page);
		const { psd, warnings } = await round_trip(page, style == 'angle' || style == 'diamond' ? 40 : 6, 0.5);
		expect(warnings, style).toEqual([]);
		const layer = psd.children.find((item) => item.name == 'Gradient');
		expect(layer.vectorFill.type).toBe('solid');
		expect(layer.vectorFill.style).toBe(style);
		expect(layer.mask).toBeTruthy();
		expect(await page.evaluate(() => window.__layer('Gradient').type)).toBe('gradient');
	}

	//too long for Photoshop
	await new_document(page);
	await page.evaluate(() => window.Layers.insert({ id: 20, name: 'Long', type: 'gradient', render_function: ['gradient', 'render'],
		is_vector: true, rotate: null, color: null, x: 0, y: 0, width: 9000, height: 1,
		params: { stops: [[0, '#ff0000', 100], [1, '#0000ff', 100]], style: 'linear' } }, false));
	await h.wait_idle(page);
	const { psd } = await round_trip(page);
	expect(psd.children.find((item) => item.name == 'Long').vectorFill).toBe(undefined);
	await finish(page, report);
});

test('pattern fill layers', async ({ page }) => {
	const report = await setup(page);
	//left half is red, right half is half transparent blue
	const data = new Uint8Array(4 * 4 * 4);
	for (let i = 0; i < 16; i++) data.set(i % 4 < 2 ? [255, 0, 0, 255] : [0, 0, 255, 128], i * 4);
	const fill = { type: 'pattern', name: 'p', id: 'abc-1', scale: 1, angle: 0, phase: { x: 0, y: 0 } };
	await open(page, make_psd({
		patterns: [{ name: 'other', id: 'zzz', x: 0, y: 0, bounds: { x: 0, y: 0, w: 4, h: 4 }, data },
			{ name: 'p', id: 'abc-1', x: 0, y: 0, bounds: { x: 0, y: 0, w: 4, h: 4 }, data }],
		children: [
			{ name: 'Plain', vectorFill: fill },
			{ name: 'Moved', hidden: true, vectorFill: { ...fill, phase: { x: 2, y: 0 } } },
			{ name: 'Big', hidden: true, vectorFill: { ...fill, scale: 4 } },
			{ name: 'Missing', vectorFill: { ...fill, id: 'none' } },
			{ name: 'Masked', hidden: true, vectorFill: fill, mask: { left: 0, top: 0, right: 10, bottom: 10, defaultColor: 0,
				imageData: image(10, 10, [255, 255, 255, 255]) } },
		],
	}));
	const get = (name, points) => page.evaluate(({ name, points }) => {
		for (var layer of window.AppConfig.layers) layer.visible = layer.name == name;
		return points.map(([x, y]) => window.__color(x, y));
	}, { name, points });
	const RED = [255, 0, 0, 255];
	const BLUE = [0, 0, 255, 128];
	expect(await get('Plain', [[0, 0], [1, 5], [2, 0], [39, 29]])).toEqual([RED, RED, BLUE, BLUE]);
	expect(await get('Moved', [[0, 0], [2, 0]])).toEqual([BLUE, RED]);
	expect(await get('Big', [[4, 4], [12, 4], [20, 20]])).toEqual([RED, BLUE, RED]);
	expect(await get('Masked', [[1, 1], [20, 20]])).toEqual([RED, [0, 0, 0, 0]]);
	expect(await page.evaluate(() => window.__layer('Missing') == null)).toBe(true);
	const warnings = (await alerts(page, 'warning')).join();
	expect(warnings).toContain('pattern fill layers (opened as images)');
	expect(warnings).toContain('pattern fill layers without pattern (skipped)');
	await finish(page, report);
});
