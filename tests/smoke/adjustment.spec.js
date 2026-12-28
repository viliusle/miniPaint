/*
 * Adjustment layers: WebGL result equals CPU reference (libs/adjustments.js), colors of layers below change and
 * nothing else does, dialogs with live preview, masks, clipping to layer below, render cache, JSON, merge.
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const KINDS = ['levels', 'curves', 'hue_saturation', 'exposure', 'color_balance', 'brightness_contrast', 'vibrance', 'black_white',
	'channel_mixer', 'selective_color', 'gradient_map', 'color_lookup'];
//default values of these kinds change colors
const REPLACING_KINDS = ['black_white', 'gradient_map'];

//values that change colors a lot
const SAMPLES = {
	levels: { rgb: { in_black: 20, gamma: 1.5, in_white: 220, out_black: 10, out_white: 240 },
		blue: { in_black: 0, gamma: 0.6, in_white: 255, out_black: 0, out_white: 200 } },
	curves: { rgb: [[0, 0], [64, 30], [190, 220], [255, 255]], red: [[0, 40], [255, 200]] },
	hue_saturation: { hue: 70, saturation: 40, lightness: 10, reds: { hue: -30, saturation: 60, lightness: -20 },
		blues: { hue: 40, saturation: -50, lightness: 30 } },
	exposure: { exposure: 0.8, offset: 0.02, gamma: 1.2 },
	color_balance: { shadows_red: 60, midtones_green: -40, highlights_blue: 80, preserve_luminosity: true },
	brightness_contrast: { brightness: 60, contrast: 50 },
	vibrance: { vibrance: 80, saturation: -30 },
	black_white: { reds: 90, yellows: -20, greens: 140, blues: 60, tint: true },
	channel_mixer: { red: { red: 20, green: 90, blue: -30, constant: 10 }, blue: { red: 50, green: 0, blue: 60, constant: -5 } },
	selective_color: { reds: { cyan: 60, magenta: -40, yellow: 20, black: 10 }, greens: { cyan: -80, magenta: 50, yellow: 0, black: -30 },
		blues: { cyan: 0, magenta: 0, yellow: 90, black: 0 }, whites: { cyan: 0, magenta: 0, yellow: 50, black: 20 },
		neutrals: { cyan: 30, magenta: 0, yellow: -30, black: 0 }, blacks: { cyan: -40, magenta: 0, yellow: 0, black: -50 } },
	gradient_map: { stops: [[0, '#201040'], [100, '#e04010'], [110, '#10c0c0'], [255, '#ffffc0']] },
};

/**
 * text of .cube file
 *
 * @param {int} size
 * @param {function} change (r, g, b) => [r, g, b], 0-1
 */
function make_cube(size, change) {
	var lines = ['# comment', 'TITLE "Test"', 'LUT_3D_SIZE ' + size];
	for (var i = 0; i < size ** 3; i++) {
		lines.push(change(...[i % size, Math.floor(i / size) % size, Math.floor(i / size ** 2)].map((v) => v / (size - 1))).join(' '));
	}
	return lines.join('\r\n');
}

/**
 * CPU reference from source file, in node
 */
function load_reference() {
	var code = ['hsl.js', 'adjustments.js', 'cube-lut.js'].map((file) =>
		fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'libs', file), 'utf8')).join('\n');
	code = code.replace(/^import .*$/gm, '');
	code = code.replace(/^export /gm, '');
	//both files have it
	code = code.replace(/^function clamp\(value\) \{[^}]*\}/m, '');
	return new Function(code + '\nreturn { get_default_data, compile_adjustment, apply_adjustment, curve_function, count_histogram, BLEND_MODES, HUE_RANGES, INK_RANGES, parse_cube, create_cube };')();
}
const reference = load_reference();
SAMPLES.color_lookup = reference.parse_cube(make_cube(17, (r, g, b) => [g * g, 1 - r, Math.sqrt(b) * 0.8 + r * 0.2]));

function get_data(kind, values) {
	return Object.assign(reference.get_default_data(kind), values || SAMPLES[kind]);
}

async function setup(page) {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	return report;
}

async function run_target(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target: target, parameter: null });
	}, target);
	await page.waitForTimeout(200);
}

async function confirm(page) {
	await page.locator('#popups .popup [data-id="popup_ok"]').click();
	return h.wait_idle(page);
}

/**
 * inserts adjustment layer directly, on top
 */
async function insert(page, data, settings = {}) {
	await page.evaluate(async ({ data, settings }) => {
		await window.Layers.insert(Object.assign({ name: 'Adjustment', type: 'adjustment', data: data,
			x: null, y: null, width: null, height: null, rotate: null }, settings));
	}, { data, settings });
	return h.wait_idle(page);
}

async function get_pixels(page) {
	return Buffer.from(await page.evaluate(() => {
		var canvas = document.createElement('canvas');
		canvas.width = window.AppConfig.WIDTH;
		canvas.height = window.AppConfig.HEIGHT;
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		var data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		var text = '';
		for (var i = 0; i < data.length; i += 8192) {
			text += String.fromCharCode.apply(null, data.subarray(i, i + 8192));
		}
		return btoa(text);
	}), 'base64');
}

function max_difference(a, b, filter) {
	expect(a.length).toBe(b.length);
	var max = 0;
	for (var i = 0; i < a.length; i++) {
		if (filter && !filter((i >> 2) % 400, Math.floor((i >> 2) / 400))) continue;
		max = Math.max(max, Math.abs(a[i] - b[i]));
	}
	return max;
}

function adjusted(pixels, data, options) {
	var result = new Uint8ClampedArray(pixels);
	var program = reference.compile_adjustment(data);
	if (program) {
		reference.apply_adjustment(result, program, options);
	}
	return result;
}

test('math: defaults change nothing, known values', () => {
	for (var kind of KINDS.filter((kind) => !REPLACING_KINDS.includes(kind))) {
		expect(reference.compile_adjustment(reference.get_default_data(kind)), kind).toBe(null);
	}
	var pixel = (data, color) => Array.from(adjusted(color.concat(255), data)).slice(0, 3);

	var levels = reference.get_default_data('levels');
	levels.rgb = { in_black: 50, gamma: 1, in_white: 200, out_black: 0, out_white: 255 };
	expect(pixel(levels, [50, 126, 200])).toEqual([0, 129, 255]);
	levels.red = { in_black: 0, gamma: 1, in_white: 255, out_black: 255, out_white: 0 };
	expect(pixel(levels, [0, 126, 200])).toEqual([255, 129, 255]);

	expect(pixel(get_data('curves', { rgb: [[0, 255], [255, 0]] }), [0, 100, 255])).toEqual([255, 155, 0]);
	//curve goes through points, without overshoot
	var curve = reference.curve_function([[0, 0], [100, 200], [120, 200], [255, 255]]);
	expect(Math.round(curve(100 / 255) * 255)).toBe(200);
	expect(Math.round(curve(110 / 255) * 255)).toBe(200);
	var previous = 0;
	for (var i = 0; i <= 255; i++) {
		expect(curve(i / 255)).toBeGreaterThanOrEqual(previous - 1e-9);
		previous = curve(i / 255);
	}

	expect(pixel(get_data('hue_saturation', { hue: 120 }), [255, 0, 0])).toEqual([0, 255, 0]);
	expect(pixel(get_data('hue_saturation', { saturation: -100 }), [200, 100, 0])).toEqual([100, 100, 100]);
	expect(pixel(get_data('hue_saturation', { lightness: 100 }), [200, 100, 0])).toEqual([255, 255, 255]);
	//color ranges: only colors of that hue change, neighbours partly, grays not at all
	var reds = get_data('hue_saturation', { reds: { hue: 120, saturation: 0, lightness: -100 } });
	expect(pixel(reds, [255, 0, 0])).toEqual([0, 0, 0]);
	expect(pixel(get_data('hue_saturation', { reds: { hue: 120, saturation: 0, lightness: 0 } }), [255, 0, 0])).toEqual([0, 255, 0]);
	expect(pixel(reds, [0, 0, 255])).toEqual([0, 0, 255]);
	expect(pixel(reds, [128, 128, 128])).toEqual([128, 128, 128]);
	//orange (30 degrees) is half red, half yellow
	expect(pixel(get_data('hue_saturation', { reds: { hue: 0, saturation: -100, lightness: 0 } }), [255, 128, 0])).toEqual([192, 128, 63]);
	//old data without ranges, colorize ignores ranges
	expect(pixel({ kind: 'hue_saturation', hue: 120, saturation: 0, lightness: 0, colorize: false }, [255, 0, 0])).toEqual([0, 255, 0]);
	expect(reference.compile_adjustment(get_data('hue_saturation', { colorize: true, reds: { hue: 50, saturation: 0, lightness: 0 } })).hsl.ranges).toBe(null);

	//1 stop doubles linear light: 0.5 sRGB -> linear 0.214 -> 0.428 -> 0.686 sRGB
	expect(pixel(get_data('exposure', { exposure: 1 }), [128, 128, 128])).toEqual([176, 176, 176]);

	var luminosity = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
	var balanced = pixel(get_data('color_balance', { midtones_red: 50 }), [120, 120, 120]);
	expect(balanced[0]).toBeGreaterThan(130);
	expect(Math.abs(luminosity(balanced) - 120)).toBeLessThan(1.5);

	expect(pixel(get_data('brightness_contrast', { brightness: 50 }), [0, 128, 255])).toEqual([0, 153, 255]);
	var contrast = pixel(get_data('brightness_contrast', { contrast: 50 }), [60, 128, 200]);
	expect(contrast[0]).toBeLessThan(55);
	expect(contrast[1]).toBe(128);
	expect(contrast[2]).toBeGreaterThan(205);
	expect(pixel(get_data('brightness_contrast', { brightness: 50, legacy: true }), [0, 100, 255])).toEqual([50, 150, 255]);

	//dull colors change more than saturated, brightness stays, grays do not change
	var spread = (c) => Math.max(...c) - Math.min(...c);
	var vibrance = get_data('vibrance', { vibrance: 100 });
	expect(spread(pixel(vibrance, [140, 120, 110])) / 30).toBeGreaterThan(2);
	expect(spread(pixel(vibrance, [220, 60, 40])) / 180).toBeLessThan(1.5);
	expect(Math.abs(luminosity(pixel(vibrance, [140, 120, 110])) - luminosity([140, 120, 110]))).toBeLessThan(1.5);
	expect(pixel(vibrance, [90, 90, 90])).toEqual([90, 90, 90]);
	expect(spread(pixel(get_data('vibrance', { saturation: -100 }), [220, 60, 40]))).toBe(0);

	expect(pixel(get_data('black_white', {}), [255, 0, 0])).toEqual([102, 102, 102]);
	expect(pixel(get_data('black_white', {}), [255, 255, 0])).toEqual([153, 153, 153]);
	expect(pixel(get_data('black_white', { reds: 300 }), [77, 77, 77])).toEqual([77, 77, 77]);
	expect(spread(pixel(get_data('black_white', { tint: true }), [128, 128, 128]))).toBeGreaterThan(20);

	var mixer = { red: { red: 0, green: 0, blue: 100, constant: 0 }, blue: { red: 100, green: 0, blue: 0, constant: 20 } };
	expect(pixel(get_data('channel_mixer', mixer), [100, 150, 200])).toEqual([200, 150, 151]);
	expect(pixel(get_data('channel_mixer', { monochrome: true }), [100, 50, 200])).toEqual([100, 100, 100]);

	//relative: percents of ink that is in color
	var ink = (range, values, absolute = false) => get_data('selective_color', { [range]: { cyan: 0, magenta: 0, yellow: 0, black: 0, ...values },
		absolute: absolute });
	expect(pixel(ink('reds', { magenta: -100 }), [255, 0, 0])).toEqual([255, 255, 0]);
	expect(pixel(ink('reds', { cyan: 100 }), [255, 0, 0])).toEqual([255, 0, 0]);
	expect(pixel(ink('reds', { cyan: 100 }, true), [255, 0, 0])).toEqual([0, 0, 0]);
	expect(pixel(ink('reds', { cyan: 100 }, true), [0, 0, 255])).toEqual([0, 0, 255]);
	expect(pixel(ink('whites', { yellow: 40 }, true), [255, 255, 255])).toEqual([255, 255, 153]);
	expect(pixel(ink('blacks', { black: -100 }, true), [0, 0, 0])).toEqual([255, 255, 255]);

	var map = get_data('gradient_map', { stops: [[255, '#ffffff'], [0, '#000000'], [128, '#ff0000']] });
	expect(pixel(map, [128, 128, 128])).toEqual([255, 0, 0]);
	expect(pixel(map, [64, 64, 64])).toEqual([128, 0, 0]);
	expect(pixel({ ...map, reverse: true }, [255, 255, 255])).toEqual([0, 0, 0]);
	//broken file: default colors
	expect(pixel({ kind: 'gradient_map', stops: 'x' }, [0, 0, 0])).toEqual([0x1d, 0x1a, 0x5c]);
	expect(reference.compile_adjustment({ kind: 'color_lookup', size: 33, table: 'AAAA', curve: '?' })).toBe(null);
});

test('LUT files', () => {
	const pixel = (lut, color) => Array.from(adjusted(color.concat(255), get_data('color_lookup', lut))).slice(0, 3);
	const near = (a, b) => a.forEach((value, i) => expect(Math.abs(value - b[i]), a + ' / ' + b).toBeLessThanOrEqual(1));

	//order of channels: red changes first
	let lut = reference.parse_cube(make_cube(5, (r, g, b) => [b, r, g]));
	expect([lut.name, lut.size, lut.curve]).toEqual(['Test', 5, null]);
	near(pixel(lut, [10, 100, 201]), [201, 10, 100]);
	expect(reference.parse_cube(reference.create_cube(lut))).toEqual(lut);
	near(pixel(reference.parse_cube(make_cube(33, (r, g, b) => [r, g, b])), [13, 99, 240]), [13, 99, 240]);
	//reduced
	lut = reference.parse_cube(make_cube(72, (r, g, b) => [1 - r, g, b]));
	expect(lut.size).toBe(65);
	near(pixel(lut, [30, 99, 240]), [225, 99, 240]);

	//curves only
	lut = reference.parse_cube('LUT_1D_SIZE 3\n0 1 0\n0.2 0.5 0.5\n1 0 1\n');
	expect(lut.table).toBe(null);
	near(pixel(lut, [128, 55, 77]), [52, 200, 77]);
	expect(reference.parse_cube(reference.create_cube(lut))).toEqual({ ...lut, name: '' });
	//curves, then table
	lut = reference.parse_cube('LUT_1D_SIZE 2\nLUT_3D_SIZE 2\n1 1 1\n0 0 0\n' + make_cube(2, (r, g, b) => [g, r, b]).split('\r\n').slice(3).join('\n'));
	near(pixel(lut, [10, 60, 200]), [195, 245, 55]);
	near(pixel(reference.parse_cube(reference.create_cube(lut)), [10, 60, 200]), [195, 245, 55]);
	//domain
	lut = reference.parse_cube('DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n' + make_cube(2, (r, g, b) => [r, g, b]));
	near(pixel(lut, [200, 100, 0]), [100, 50, 0]);

	for (const text of ['', 'abc', 'LUT_3D_SIZE 2\n0 0 0', 'LUT_3D_SIZE 1\n0 0 0', 'LUT_3D_SIZE 100000', 'LUT_1D_SIZE 2\n0 0 x\n1 1 1',
		'LUT_1D_SIZE 2\nDOMAIN_MAX 0 0 0\n0 0 0\n1 1 1', 'LUT_1D_SIZE x\n0 0 0']) {
		expect(() => reference.parse_cube(text), text).toThrow();
	}
});

for (const kind of KINDS) {
	test('WebGL equals CPU reference: ' + kind, async ({ page }) => {
		const report = await setup(page);
		const before = await get_pixels(page);
		await insert(page, get_data(kind));
		const after = await get_pixels(page);
		const expected = adjusted(before, get_data(kind));

		expect(max_difference(before, after), 'colors change').toBeGreaterThan(20);
		//rendered layers are opaque here: background covers document
		expect(max_difference(after, expected)).toBeLessThanOrEqual(1);
		expect(report.errors).toEqual([]);
	});
}

//other branches of shader
const VARIANTS = {
	'brightness_contrast, legacy': get_data('brightness_contrast', { brightness: -30, contrast: 40, legacy: true }),
	'vibrance, less': get_data('vibrance', { vibrance: -80, saturation: 60 }),
	'black_white, no tint': get_data('black_white', {}),
	'channel_mixer, monochrome': get_data('channel_mixer', { gray: { red: 90, green: -40, blue: 60, constant: 5 }, monochrome: true }),
	'selective_color, absolute': get_data('selective_color', { ...SAMPLES.selective_color, absolute: true }),
	'color_lookup, 65 and curve': get_data('color_lookup', { ...reference.parse_cube(make_cube(65, (r, g, b) => [b, r * g, 1 - g])),
		curve: reference.parse_cube('LUT_1D_SIZE 3\n0 0.1 0\n0.7 0.5 0.4\n1 0.9 1').curve }),
};

test('WebGL equals CPU reference: variants, one after another', async ({ page }) => {
	const report = await setup(page);
	const before = await get_pixels(page);
	await insert(page, get_data('levels'));
	for (const [name, data] of [...Object.entries(VARIANTS), ['gradient_map', get_data('gradient_map')], ['color_lookup', get_data('color_lookup')]]) {
		await page.evaluate((data) => { window.AppConfig.layer.data = data; }, data);
		const after = await get_pixels(page);
		expect(max_difference(before, after), name).toBeGreaterThan(20);
		expect(max_difference(after, adjusted(before, data)), name).toBeLessThanOrEqual(1);
	}
	expect(report.errors).toEqual([]);
});

test('semi transparent pixels, blend modes, opacity', async ({ page }) => {
	const report = await setup(page);
	//only top layer: transparent document with half transparent parts
	await page.evaluate(() => {
		window.AppConfig.layers[0].visible = false;
	});
	const before = await get_pixels(page);
	const data = get_data('curves');
	await insert(page, data);

	for (const mode of reference.BLEND_MODES) {
		await page.evaluate((mode) => {
			window.AppConfig.layer.composition = mode;
			window.AppConfig.layer.opacity = 70;
		}, mode);
		const after = await get_pixels(page);
		const expected = adjusted(before, data, { mode: mode, opacity: 0.7 });
		var max = { opaque: 0, half: 0, alpha: 0 };
		for (var i = 0; i < before.length; i += 4) {
			max.alpha = Math.max(max.alpha, Math.abs(before[i + 3] - after[i + 3]));
			if (before[i + 3] < 100) continue;
			var key = before[i + 3] == 255 ? 'opaque' : 'half';
			for (var c = 0; c < 3; c++) {
				max[key] = Math.max(max[key], Math.abs(after[i + c] - expected[i + c]));
			}
		}
		expect(max.alpha, mode + ': alpha does not change').toBe(0);
		expect(max.opaque, mode).toBeLessThanOrEqual(1);
		//colors of transparent pixels have less precision in canvas
		expect(max.half, mode + ' (half transparent)').toBeLessThanOrEqual(5);
	}
	expect(report.errors).toEqual([]);
});

test('levels dialog: live preview, channels, one history step, edit, cancel', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	const set = (name, value) => page.evaluate(({ name, value }) => {
		var input = document.querySelector('#pop_data_' + name);
		input.value = value;
		input.dispatchEvent(new Event('input'));
		input.dispatchEvent(new Event('change'));
	}, { name, value });

	await run_target(page, 'layer/adjustment.levels');
	await set('in_black', 60);
	await h.wait_idle(page);
	const live = await get_pixels(page);
	await page.selectOption('#pop_data_channel', 'Red');
	expect(await page.inputValue('#pop_data_in_black'), 'values of red channel').toBe('0');
	await set('out_white', 100);
	await page.selectOption('#pop_data_channel', 'RGB');
	expect(await page.inputValue('#pop_data_in_black')).toBe('60');
	let after = await confirm(page);

	const layer = after.document.layers[2];
	expect(layer.type).toBe('adjustment');
	expect(JSON.parse(layer.data).rgb.in_black).toBe(60);
	expect(JSON.parse(layer.data).red.out_white).toBe(100);
	expect(after.history - before.history, 'one history step').toBe(1);
	expect(max_difference(live, await get_pixels(page))).toBeGreaterThan(20);
	await h.check_undo_redo(page, before, after);

	//edit with button in layers panel, cancel: nothing changes
	await page.locator('#layer_adjustment').click();
	await set('in_black', 120);
	await page.locator('#popups [data-id="popup_cancel"]').click();
	let state = await h.wait_idle(page);
	expect(state.document).toEqual(after.document);
	expect(state.history).toBe(after.history);

	//edit, reset and confirm
	await page.locator('#layer_adjustment').click();
	await page.locator('#adjustment_reset').click();
	state = await confirm(page);
	expect(state.document.pixels).toBe(before.document.pixels);
	await h.check_undo_redo(page, after, state);

	//cancel of new layer removes it
	await run_target(page, 'layer/adjustment.exposure');
	await set('exposure', 2);
	await page.locator('#popups [data-id="popup_cancel"]').click();
	const cancelled = await h.wait_idle(page);
	expect(cancelled.document).toEqual(state.document);
	expect(cancelled.history).toBe(state.history);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

/**
 * clicks canvas at document position (zoom is 100%)
 */
async function click_canvas(page, x, y) {
	const box = await h.get_canvas_box(page);
	await page.mouse.click(box.x + x + 0.5, box.y + y + 0.5);
	await page.waitForTimeout(100);
}

async function get_document_color(page, x, y) {
	return page.evaluate(({ x, y }) => {
		var canvas = document.createElement('canvas');
		canvas.width = window.AppConfig.WIDTH;
		canvas.height = window.AppConfig.HEIGHT;
		var ctx = canvas.getContext('2d');
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		return Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
	}, { x, y });
}

test('levels dialog: auto, eyedroppers, preview', async ({ page }) => {
	const report = await setup(page);
	//less contrast, so auto has something to do
	await insert(page, get_data('levels', { rgb: { in_black: 0, gamma: 1, in_white: 255, out_black: 60, out_white: 200 } }));
	const before_pixels = await get_pixels(page);
	await run_target(page, 'layer/adjustment.levels');
	const data = () => page.evaluate(() => window.AppConfig.layer.data);
	const start = await h.wait_idle(page);

	await page.locator('#adjustment_auto').click();
	let result = await data();
	//RGB gets only gamma of midtones
	expect({ ...result.rgb, gamma: 1 }, 'auto changes channels, not RGB').toEqual(reference.get_default_data('levels').rgb);
	expect(['red', 'green', 'blue'].some((name) => result[name].in_black > 0 || result[name].in_white < 255)).toBe(true);
	await page.locator('#adjustment_reset').click();

	//black point: color of gradient becomes black, tool does not get the click
	const dark = await get_document_color(page, 10, 280);
	await page.locator('.adjustment_pick[data-pick="black"]').click();
	await click_canvas(page, 10, 280);
	result = await data();
	expect([result.red.in_black, result.green.in_black, result.blue.in_black]).toEqual(dark);
	const after_pick = await get_document_color(page, 10, 280);
	expect(Math.max(...after_pick)).toBeLessThanOrEqual(1);
	const state = await h.wait_idle(page);
	expect(state.history).toBe(start.history);
	expect(state.document.layers.length).toBe(start.document.layers.length);

	//gray point: color becomes neutral
	await page.locator('#adjustment_reset').click();
	await page.locator('.adjustment_pick[data-pick="gray"]').click();
	await expect(page.locator('.adjustment_pick[data-pick="black"]')).not.toHaveClass(/active/);
	await click_canvas(page, 200, 150);
	const gray = await get_document_color(page, 200, 150);
	expect(Math.max(...gray) - Math.min(...gray), 'neutral: ' + gray).toBeLessThanOrEqual(3);

	//white point, then turned off: clicks go to tool again
	await page.locator('.adjustment_pick[data-pick="white"]').click();
	await click_canvas(page, 390, 290);
	result = await data();
	expect(result.blue.in_white).toBeLessThan(255);
	await page.locator('.adjustment_pick[data-pick="white"]').click();
	expect(await page.evaluate(() => document.body.classList.contains('picking_color'))).toBe(false);

	//preview off shows colors without adjustment, values stay
	await page.locator('#pop_data_preview').uncheck();
	await h.wait_idle(page);
	expect(max_difference(before_pixels, await get_pixels(page))).toBe(0);
	await page.locator('#pop_data_preview').check();
	await h.wait_idle(page);
	expect(max_difference(before_pixels, await get_pixels(page))).toBeGreaterThan(20);
	await page.locator('#pop_data_preview').uncheck();
	const after = await confirm(page);
	expect(JSON.parse(after.document.layers[3].data).blue.in_white).toBe(result.blue.in_white);
	expect(max_difference(before_pixels, await get_pixels(page)), 'Ok applies values').toBeGreaterThan(20);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('hue / saturation dialog: color ranges, pick range, colorize', async ({ page }) => {
	const report = await setup(page);
	const set = (name, value) => page.evaluate(({ name, value }) => {
		var input = document.querySelector('#pop_data_' + name);
		input.value = value;
		input.dispatchEvent(new Event('input'));
		input.dispatchEvent(new Event('change'));
	}, { name, value });
	await run_target(page, 'layer/adjustment.hue_saturation');
	const data = () => page.evaluate(() => window.AppConfig.layer.data);
	const bar = () => page.locator('#adjustment_hue_bar').evaluate((element) => element.toDataURL());

	await set('hue', 20);
	const first_bar = await bar();
	await page.selectOption('#pop_data_range', 'Blues');
	expect(await page.inputValue('#pop_data_hue'), 'values of blues').toBe('0');
	expect(await bar(), 'other range is marked').not.toBe(first_bar);
	await set('saturation', -80);
	let result = await data();
	expect(result.hue).toBe(20);
	expect(result.blues).toEqual({ hue: 0, saturation: -80, lightness: 0 });
	await page.selectOption('#pop_data_range', 'Master');
	expect(await page.inputValue('#pop_data_saturation')).toBe('0');

	//click on blue end of gradient selects blues, on white nothing changes
	await page.selectOption('#pop_data_range', 'Reds');
	await page.locator('.adjustment_pick[data-pick="range"]').click();
	await click_canvas(page, 395, 295);
	expect(await page.inputValue('#pop_data_range')).toBe('Blues');
	expect(await page.inputValue('#pop_data_saturation')).toBe('-80');
	await click_canvas(page, 45, 45);
	expect(await page.inputValue('#pop_data_range')).toBe('Blues');
	await page.locator('.adjustment_pick[data-pick="range"]').click();

	//colorize: master only
	await page.locator('#pop_data_colorize').check();
	expect(await page.inputValue('#pop_data_range')).toBe('Master');
	expect(await page.locator('#pop_data_range').isDisabled()).toBe(true);
	await page.locator('#pop_data_colorize').uncheck();
	expect(await page.locator('#pop_data_range').isDisabled()).toBe(false);

	const after = await confirm(page);
	result = JSON.parse(after.document.layers[2].data);
	expect(result.colorize).toBe(false);
	expect(result.blues.saturation).toBe(-80);
	expect(result.hue).toBe(20);
	expect(report.errors).toEqual([]);
	//message about white (gray) color is not error
	expect(await h.get_alert_errors(page)).toEqual([]);
});

/**
 * changes slider or select of dialog
 */
function set_input(page, name, value) {
	return page.evaluate(({ name, value }) => {
		var input = document.querySelector('#pop_data_' + name);
		input.value = value;
		input.dispatchEvent(new Event('input'));
		input.dispatchEvent(new Event('change'));
	}, { name, value });
}
const get_layer_data = (page) => page.evaluate(() => window.AppConfig.layer.data);

test('channel mixer and selective color dialogs: sections keep own values', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await run_target(page, 'layer/adjustment.channel_mixer');
	expect(await page.inputValue('#pop_data_red')).toBe('100');
	await set_input(page, 'green', 30);
	await page.selectOption('#pop_data_output', 'Blue');
	expect(await page.inputValue('#pop_data_blue')).toBe('100');
	expect(await page.inputValue('#pop_data_green')).toBe('0');
	await set_input(page, 'constant', -20);
	await page.locator('#pop_data_monochrome').check();
	expect(await page.inputValue('#pop_data_output')).toBe('Gray');
	expect(await page.locator('#pop_data_output').isDisabled()).toBe(true);
	expect(await page.inputValue('#pop_data_red')).toBe('40');
	expect((await get_layer_data(page)).monochrome).toBe(true);
	await set_input(page, 'red', 70);
	await page.locator('#pop_data_monochrome').uncheck();
	expect(await page.inputValue('#pop_data_output')).toBe('Red');
	expect(await get_layer_data(page)).toEqual({ kind: 'channel_mixer', red: { red: 100, green: 30, blue: 0, constant: 0 },
		green: { red: 0, green: 100, blue: 0, constant: 0 }, blue: { red: 0, green: 0, blue: 100, constant: -20 },
		gray: { red: 70, green: 40, blue: 20, constant: 0 }, monochrome: false });
	await page.locator('#adjustment_reset').click();
	expect(await get_layer_data(page)).toEqual(reference.get_default_data('channel_mixer'));
	expect(await page.inputValue('#pop_data_red')).toBe('100');
	await set_input(page, 'green', 50);
	const after = await confirm(page);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	await run_target(page, 'layer/adjustment.selective_color');
	await set_input(page, 'cyan', 40);
	await page.selectOption('#pop_data_range', 'Neutrals');
	expect(await page.inputValue('#pop_data_cyan')).toBe('0');
	await set_input(page, 'black', -30);
	await page.locator('#pop_data_absolute').check();
	const data = await get_layer_data(page);
	expect([data.reds.cyan, data.neutrals.black, data.absolute]).toEqual([40, -30, true]);
	await confirm(page);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('colorize does not copy values of color range', async ({ page }) => {
	await setup(page);
	await run_target(page, 'layer/adjustment.hue_saturation');
	await set_input(page, 'hue', 20);
	await page.selectOption('#pop_data_range', 'Blues');
	await set_input(page, 'saturation', -80);
	await page.locator('#pop_data_colorize').check();
	const data = await get_layer_data(page);
	expect([data.hue, data.saturation, data.blues.saturation]).toEqual([20, 0, -80]);
});

test('gradient map dialog: add, move, remove, change color', async ({ page }) => {
	const report = await setup(page);
	const before_pixels = await get_pixels(page);
	await run_target(page, 'layer/adjustment.gradient_map');
	const box = await page.locator('#adjustment_gradient').boundingBox();
	const at = (x) => [box.x + 8 + x + 0.5, box.y + 10];
	const stops = async () => (await get_layer_data(page)).stops;

	await page.mouse.move(...at(100));
	await page.mouse.down();
	await page.mouse.move(...at(140), { steps: 3 });
	await page.mouse.up();
	let result = await stops();
	expect(result.length).toBe(3);
	expect(Math.abs(result[1][0] - 140)).toBeLessThanOrEqual(1);
	expect(await page.inputValue('#pop_data_stop_color')).toBe(result[1][1]);

	//color of selected stop, with color picker dialog
	await page.locator('#pop_data_stop_color').click();
	await page.evaluate(() => {
		var input = document.querySelector('#dialog_color_hex');
		input.value = '#12ab34';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		input.dispatchEvent(new Event('change', { bubbles: true }));
	});
	await page.locator('#popups .popup [data-id="popup_ok"]').last().click();
	expect((await stops())[1][1]).toBe('#12ab34');

	//other stop is selected: its color is shown, nothing changes
	await page.mouse.click(...at(0));
	expect(await page.inputValue('#pop_data_stop_color')).toBe('#1d1a5c');
	expect((await stops())[1][1]).toBe('#12ab34');
	await page.locator('#pop_data_reverse').check();
	expect((await get_layer_data(page)).reverse).toBe(true);
	await page.locator('#pop_data_preview').uncheck();
	await h.wait_idle(page);
	expect(max_difference(before_pixels, await get_pixels(page)), 'preview off').toBe(0);
	await page.locator('#pop_data_preview').check();

	await page.mouse.dblclick(...at(140));
	expect((await stops()).length).toBe(2);
	await page.mouse.dblclick(...at(255));
	expect((await stops()).length, 'last 2 colors stay').toBe(2);
	await confirm(page);
	expect(max_difference(before_pixels, await get_pixels(page))).toBeGreaterThan(20);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('black and white dialog, LUT dialog, JSON', async ({ page }) => {
	const report = await setup(page);
	await run_target(page, 'layer/adjustment.black_white');
	await set_input(page, 'reds', 120);
	await page.locator('#pop_data_tint').check();
	expect(await get_layer_data(page)).toEqual(get_data('black_white', { reds: 120, tint: true }));
	await confirm(page);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	const before = await h.wait_idle(page);
	const before_pixels = await get_pixels(page);
	await run_target(page, 'layer/adjustment.color_lookup');
	const load = (name, text) => page.locator('#adjustment_lut_file').setInputFiles({ name: name, mimeType: 'text/plain', buffer: Buffer.from(text) });
	await load('<b>Look</b>.cube', make_cube(17, (r, g, b) => [g * g, 1 - r, Math.sqrt(b) * 0.8 + r * 0.2]));
	await expect(page.locator('#adjustment_lut_name')).toHaveText('<b>Look</b>');
	await load('Broken.cube', 'LUT_3D_SIZE 4');
	await expect.poll(() => h.get_alert_errors(page)).toEqual(['LUT file could not be read. Only .cube files are supported.']);
	await expect(page.locator('#adjustment_lut_name')).toHaveText('<b>Look</b>');
	const after = await confirm(page);
	const pixels = await get_pixels(page);
	expect(max_difference(pixels, adjusted(before_pixels, get_data('color_lookup')))).toBeLessThanOrEqual(1);
	await h.check_undo_redo(page, before, after);

	await page.evaluate(async () => {
		var json = window.Layers.Base_gui.modules['file/save'].export_as_json();
		await window.Layers.Base_gui.modules['file/open'].load_json(json);
	});
	expect((await h.wait_idle(page)).document.pixels).toBe(after.document.pixels);
	expect(report.errors).toEqual([]);
});

test('file with HTML in values of adjustment is safe', async ({ page }) => {
	const report = await setup(page);
	const payload = '"><img src=x onerror="window.__xss=1">';
	for (const data of [
		{ kind: 'vibrance', vibrance: payload, saturation: payload },
		{ kind: 'black_white', reds: payload, tint: true, tint_color: payload },
		{ kind: 'gradient_map', stops: [[payload, payload], [255, payload]], reverse: payload },
		{ kind: 'color_lookup', name: payload, size: payload, table: payload, curve: payload },
	]) {
		await insert(page, data);
		await run_target(page, 'layer/adjustment.edit');
		await expect(page.locator('#adjustment_reset')).toBeVisible();
		await page.locator('#popups [data-id="popup_cancel"]').click();
	}
	expect(await page.evaluate(() => window.__xss)).toBeUndefined();
	expect(report.errors).toEqual([]);
});

test('curves dialog: add, move, remove point', async ({ page }) => {
	const report = await setup(page);
	await run_target(page, 'layer/adjustment.curves');
	const box = await page.locator('#adjustment_curve').boundingBox();
	const at = (x, y) => [box.x + 1 + 8 + x + 0.5, box.y + 1 + 8 + 255 - y + 0.5];
	const points = () => page.evaluate(() => window.AppConfig.layer.data.rgb);

	await page.mouse.move(...at(100, 100));
	await page.mouse.down();
	await page.mouse.move(...at(100, 160), { steps: 3 });
	await page.mouse.up();
	let result = await points();
	expect(result.length).toBe(3);
	expect(Math.abs(result[1][0] - 100)).toBeLessThanOrEqual(1);
	expect(Math.abs(result[1][1] - 160)).toBeLessThanOrEqual(1);

	//point can not pass its neighbour
	await page.mouse.move(...at(100, 160));
	await page.mouse.down();
	await page.mouse.move(...at(400, 160), { steps: 3 });
	await page.mouse.up();
	result = await points();
	expect(result[1][0]).toBe(254);

	await page.mouse.dblclick(...at(254, 160));
	expect(await points()).toEqual([[0, 0], [255, 255]]);
	await confirm(page);
	expect(report.errors).toEqual([]);
});

test('order: added above active layer', async ({ page }) => {
	await setup(page);
	const before = await get_pixels(page);
	await page.evaluate(() => window.Layers.select(window.AppConfig.layers[0].id));
	await run_target(page, 'layer/adjustment.hue_saturation');
	await confirm(page);
	const names = await page.evaluate(() => {
		window.AppConfig.layer.data = { kind: 'hue_saturation', hue: 0, saturation: -100, lightness: 0, colorize: false };
		return window.Layers.get_sorted_layers().map((layer) => layer.type);
	});
	expect(names).toEqual(['image', 'adjustment', 'image']);
	const after = await get_pixels(page);
	//outside top layer is gray, opaque part of top layer (center 140, 110) is not changed
	const i = (10 * 400 + 10) * 4;
	expect(after[i]).toBe(after[i + 1]);
	const k = (110 * 400 + 150) * 4;
	expect(before[k + 3]).toBe(255);
	expect(max_difference(before, after, (x, y) => Math.hypot(x - 140, y - 110) < 50 && (x - 60) % 12 > 5)).toBeLessThanOrEqual(1);
});

test('mask: from selection, painted, not changed outside, geometry, JSON', async ({ page }) => {
	const report = await setup(page);
	const before_pixels = await get_pixels(page);
	await page.evaluate(() => window.Selection.select_rect(100, 80, 120, 90));
	const before = await h.wait_idle(page);

	await run_target(page, 'layer/adjustment.exposure');
	await page.evaluate(() => {
		var input = document.querySelector('#pop_data_exposure');
		input.value = -3;
		input.dispatchEvent(new Event('input'));
	});
	const after = await confirm(page);
	expect(after.document.layers[2].mask).toMatch(/^400,300,true,/);
	expect(after.document.selection).toBe(null);
	await expect(page.locator('#layers canvas.layer_mask')).toHaveCount(1);
	const inside = (x, y) => x >= 100 && x < 220 && y >= 80 && y < 170;
	const masked = await get_pixels(page);
	expect(max_difference(before_pixels, masked, (x, y) => !inside(x, y))).toBe(0);
	expect(max_difference(adjusted(before_pixels, get_data('exposure', { exposure: -3 })), masked, inside)).toBeLessThanOrEqual(1);
	await h.check_undo_redo(page, before, after);

	//brush with white color shows adjustment in other place, in one history step, no new layer
	await page.evaluate(async () => {
		window.AppConfig.COLOR = '#ffffff';
		await window.Layers.Base_gui.GUI_tools.activate_tool('brush');
	});
	await h.wait_idle(page);
	const start = await h.wait_idle(page);
	const canvas = await h.get_canvas_box(page);
	await page.mouse.move(canvas.x + 300, canvas.y + 40);
	await page.mouse.down();
	await page.mouse.move(canvas.x + 340, canvas.y + 40, { steps: 5 });
	await page.mouse.up();
	const painted = await h.wait_idle(page);
	expect(painted.document.layers.length).toBe(3);
	expect(painted.document.layers[2].mask).not.toBe(start.document.layers[2].mask);
	const painted_pixels = await get_pixels(page);
	const i = (40 * 400 + 320) * 4;
	expect(painted_pixels[i + 1]).toBeLessThan(before_pixels[i + 1] - 30);
	await h.check_undo_redo(page, start, painted);

	//effect on mask
	const blur = await page.evaluate(async () => {
		var old = window.AppConfig.layer.mask;
		await window.Layers.Base_gui.modules['effects/common/blur'].save({ value: 5 });
		return { changed: window.AppConfig.layer.mask !== old, filters: window.AppConfig.layer.filters.length };
	});
	expect(blur).toEqual({ changed: true, filters: 0 });
	const blurred = await h.wait_idle(page);

	//layers list follows mask, also after undo
	await run_target(page, 'layer/mask.delete');
	await expect(page.locator('#layers canvas.layer_mask')).toHaveCount(0);
	expect(await page.evaluate(() => window.AppConfig.layer.width)).toBe(null);
	await page.evaluate(() => window.State.undo_action());
	await expect(page.locator('#layers canvas.layer_mask')).toHaveCount(1);
	await h.wait_idle(page);

	//JSON
	await page.evaluate(async () => {
		var json = window.Layers.Base_gui.modules['file/save'].export_as_json();
		await window.Layers.Base_gui.modules['file/open'].load_json(json);
	});
	const opened = await h.wait_idle(page);
	expect(opened.document.pixels).toBe(blurred.document.pixels);
	expect(opened.document.layers[2].mask).toBe(blurred.document.layers[2].mask);

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('clip to layer below, merge, flatten, duplicate', async ({ page }) => {
	const report = await setup(page);
	const before = await get_pixels(page);
	await insert(page, get_data('hue_saturation', { hue: 0, saturation: -100 }));
	const start = await h.wait_idle(page);
	await run_target(page, 'layer/adjustment.clip');
	const clipped = await h.wait_idle(page);
	expect(clipped.document.layers[2].composition).toBe('source-atop');
	const pixels = await get_pixels(page);
	//top layer is 160x120 at 60, 50
	const inside = (x, y) => x >= 60 && x < 220 && y >= 50 && y < 170;
	expect(max_difference(before, pixels, (x, y) => !inside(x, y)), 'background not changed').toBe(0);
	expect(max_difference(before, pixels, inside)).toBeGreaterThan(50);
	await h.check_undo_redo(page, start, clipped);

	//duplicate of clipped adjustment keeps result (desaturated twice)
	await run_target(page, 'layer/duplicate.duplicate');
	await h.wait_idle(page);
	expect(max_difference(pixels, await get_pixels(page))).toBeLessThanOrEqual(1);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	await run_target(page, 'layer/merge.merge');
	const merged = await h.wait_idle(page);
	expect(merged.document.layers.map((layer) => layer.type)).toEqual(['image', 'image']);
	expect(max_difference(pixels, await get_pixels(page))).toBeLessThanOrEqual(2);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	await run_target(page, 'layer/flatten.flatten');
	await h.wait_idle(page);
	expect(max_difference(pixels, await get_pixels(page))).toBeLessThanOrEqual(1);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('render cache matches direct render', async ({ page }) => {
	const report = await setup(page);
	const compare = () => page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var render = async (cache) => {
			layers.renderer.render_cache_enabled = cache;
			for (var i = 0; i < 2; i++) {
				config.need_render = true;
				await frame();
			}
			return layers.ctx.getImageData(0, 0, layers.ctx.canvas.width, layers.ctx.canvas.height).data;
		};
		var direct = await render(false);
		var cached = await render(true);
		var max = 0;
		for (var i = 0; i < direct.length; i++) {
			max = Math.max(max, Math.abs(direct[i] - cached[i]));
		}
		return { max: max, used: layers.renderer.render_cache != null };
	});

	await insert(page, get_data('color_balance'));
	await insert(page, get_data('curves'), { composition: 'source-atop' }); //on adjustment: works as not clipped
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 150;
		canvas.height = 150;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = 'rgba(255, 60, 20, 0.7)';
		ctx.fillRect(20, 20, 120, 90);
		await window.Layers.insert({ name: 'Image', type: 'image', data: canvas, x: 200, y: 100, opacity: 80 });
	});
	await insert(page, get_data('hue_saturation'), { composition: 'source-atop' });
	await insert(page, get_data('levels'), { opacity: 50, composition: 'luminosity' });

	//each layer active
	for (var i = 0; i < 7; i++) {
		await page.evaluate((i) => window.Layers.select(window.AppConfig.layers[i].id), i);
		const result = await compare();
		expect(result.used, 'layer ' + i).toBe(true);
		expect(result.max, 'layer ' + i).toBeLessThanOrEqual(2);
	}
	expect(report.errors).toEqual([]);
});

test('crop and resize keep adjustment of same area', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Selection.select_rect(100, 80, 120, 90));
	await run_target(page, 'layer/adjustment.exposure');
	await confirm(page);
	const result = await page.evaluate(async () => {
		window.AppConfig.layer.data = { kind: 'exposure', exposure: -5, offset: -0.5, gamma: 1 };
		await window.Layers.Base_gui.modules['image/resize'].do_resize({ width: 200, height: 150, mode: 'Basic', layers: 'All' });
		var layer = window.AppConfig.layers[2];
		return [layer.x, layer.y, layer.width, layer.height];
	});
	expect(result).toEqual([0, 0, 200, 150]);
	await h.wait_idle(page);
	const pixel = await page.evaluate(() => {
		var canvas = document.createElement('canvas');
		canvas.width = 200;
		canvas.height = 150;
		var ctx = canvas.getContext('2d');
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		return [Array.from(ctx.getImageData(80, 60, 1, 1).data), Array.from(ctx.getImageData(30, 30, 1, 1).data)];
	});
	expect(pixel[0]).toEqual([0, 0, 0, 255]);
	expect(pixel[1][0]).toBeGreaterThan(100);

	//crop 100x80 at 40, 30: adjusted area (50, 40, 60x45) moves to 10, 10. Second adjustment has no mask.
	await insert(page, get_data('levels'));
	const before = await h.wait_idle(page);
	const before_pixels = await page.evaluate(() => {
		window.__read = (x, y) => {
			var canvas = document.createElement('canvas');
			canvas.width = window.AppConfig.WIDTH;
			canvas.height = window.AppConfig.HEIGHT;
			var ctx = canvas.getContext('2d');
			window.Layers.convert_layers_to_canvas(ctx, null, false);
			return Array.from(ctx.getImageData(x, y, 100, 80).data);
		};
		return window.__read(40, 30);
	});
	await page.evaluate(async () => {
		var tool = window.Layers.Base_gui.GUI_tools.tools_modules.crop.object;
		await window.Layers.Base_gui.GUI_tools.activate_tool('crop');
		tool.Base_selection.set_selection(40, 30, 100, 80);
		await tool.on_params_update();
	});
	const after = await h.wait_idle(page);
	expect([after.document.width, after.document.height]).toEqual([100, 80]);
	expect(after.document.layers[2].mask).toMatch(/^200,160,true,/); //mask keeps its resolution, 400x300
	expect(after.document.layers[3].width).toBe(null);
	const after_pixels = await page.evaluate(() => window.__read(0, 0));
	expect(max_difference(before_pixels, after_pixels)).toBeLessThanOrEqual(3);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('histogram: counts colors after adjustment', () => {
	const pixels = new Uint8ClampedArray([0, 0, 0, 255, 100, 150, 200, 255, 255, 255, 255, 255, 9, 9, 9, 0]);
	const before = reference.count_histogram(pixels);
	expect(before.red[100]).toBe(1);
	expect(before.rgb[Math.round(100 * 0.3 + 150 * 0.59 + 200 * 0.11)]).toBe(1);
	expect(before.rgb[9], 'transparent').toBe(0);
	for (const kind of ['levels', 'curves']) {
		const program = reference.compile_adjustment(get_data(kind));
		const after = reference.count_histogram(pixels, program.lut);
		expect(after).toEqual(reference.count_histogram(adjusted(pixels, get_data(kind))));
	}
});

for (const kind of ['levels', 'curves']) {
	test('Image > ' + kind + ': changes pixels in selection, live histogram', async ({ page }) => {
		const report = await setup(page);
		await page.evaluate(() => {
			window.Layers.select(window.AppConfig.layers[0].id);
			window.Selection.select_rect(50, 50, 200, 150);
		});
		const before = await h.wait_idle(page);
		const layer_pixels = () => page.evaluate(() => {
			var canvas = document.createElement('canvas');
			canvas.width = 400;
			canvas.height = 300;
			var ctx = canvas.getContext('2d');
			ctx.drawImage(window.AppConfig.layer.link, 0, 0);
			return Array.from(ctx.getImageData(0, 0, 400, 300).data);
		});
		const old = await layer_pixels();
		const shortcut = kind == 'levels' ? 'Control+l' : 'Control+m';

		await page.keyboard.press(shortcut);
		const canvas = page.locator(kind == 'levels' ? '#adjustment_histogram' : '#adjustment_curve');
		const histogram = () => canvas.evaluate((element) => element.toDataURL());
		const first = await histogram();
		const data = reference.get_default_data(kind);
		if (kind == 'levels') {
			data.rgb.in_black = 80;
			await page.evaluate(() => {
				var input = document.querySelector('#pop_data_in_black');
				input.value = 80;
				input.dispatchEvent(new Event('input'));
			});
		}
		else {
			const box = await canvas.boundingBox();
			const at = (x, y) => [box.x + 1 + 8 + x + 0.5, box.y + 1 + 8 + 255 - y + 0.5];
			await page.mouse.move(...at(100, 100));
			await page.mouse.down();
			await page.mouse.move(...at(100, 200), { steps: 3 });
			await page.mouse.up();
			data.rgb = [[0, 0], [100, 200], [255, 255]];
		}
		expect(await histogram()).not.toBe(first);
		const live = await h.wait_idle(page);
		expect(live.document.pixels, 'live preview').not.toBe(before.document.pixels);
		expect(live.history).toBe(before.history);
		const after = await confirm(page);
		expect(after.document.pixels).toBe(live.document.pixels);
		expect(after.document.layers.length).toBe(before.document.layers.length);

		const inside = (x, y) => x >= 50 && x < 250 && y >= 50 && y < 200;
		const result = await layer_pixels();
		expect(max_difference(old, result, (x, y) => !inside(x, y))).toBeLessThanOrEqual(1);
		//curve point is set with mouse
		expect(max_difference(adjusted(Uint8ClampedArray.from(old), data), result, inside)).toBeLessThanOrEqual(kind == 'levels' ? 1 : 6);
		expect(after.history - before.history).toBe(1);
		await h.check_undo_redo(page, before, after);

		//reset and cancel
		await page.keyboard.press(shortcut);
		await page.locator('#adjustment_reset').click();
		await page.locator('#popups [data-id="popup_cancel"]').click();
		expect((await h.wait_idle(page)).document).toEqual(after.document);
		expect(report.errors).toEqual([]);
		expect(await h.get_alert_errors(page)).toEqual([]);
	});
}
