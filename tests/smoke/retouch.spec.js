/*
 * Retouching tools: healing brush, dodge / burn, smudge. Pixel math is tested in node, tools in app. Undo, selection and
 * layer mask are tested for all tools in tools.spec.js, selection-apply.spec.js and mask.spec.js.
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

function load_source(file, names) {
	var code = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'libs', file), 'utf8');
	code = code.replace(/^import .*$/gm, '').replace(/^export /gm, '');
	return new Function('inpaint', code + '\nreturn { ' + names + ' };')(() => {
		throw new Error('source image is given, must not be called');
	});
}
const retouch = load_source('retouch.js', 'get_dab_strength, get_dabs_rect, add_coverage, get_dodge_burn_table, apply_table, Smudge');
const { heal } = load_source('inpaint/heal-core.js', 'heal');

/**
 * opens app with one image layer 300x200, draw (code) is executed in page
 */
async function setup(page, draw) {
	const report = await h.open_app(page);
	await page.evaluate(async (draw) => {
		var canvas = document.createElement('canvas');
		canvas.width = 300;
		canvas.height = 200;
		new Function('ctx', draw)(canvas.getContext('2d'));
		await window.Layers.insert({ name: 'Test', type: 'image', data: canvas });
	}, draw);
	await h.wait_idle(page);
	return report;
}

async function activate(page, name, values) {
	await page.evaluate(async ({ name, values }) => {
		await window.Layers.Base_gui.GUI_tools.activate_tool(name);
		for (var key in values) {
			var attribute = window.AppConfig.TOOL.attributes[key];
			if (typeof attribute == 'object') attribute.value = values[key];
			else window.AppConfig.TOOL.attributes[key] = values[key];
		}
	}, { name, values });
	return h.wait_idle(page);
}

async function drag(page, points, { steps = 10, modifier } = {}) {
	const box = await page.locator('#canvas_minipaint').boundingBox();
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const at = ([x, y]) => [box.x + x * zoom, box.y + y * zoom];
	if (modifier) await page.keyboard.down(modifier);
	await page.mouse.move(...at(points[0]));
	await page.mouse.down();
	for (const point of points.slice(1)) {
		await page.mouse.move(...at(point), { steps: steps });
	}
	await page.mouse.up();
	if (modifier) await page.keyboard.up(modifier);
	return h.wait_idle(page);
}

/**
 * returns function(x, y) => [r, g, b, a] of active layer pixels
 */
async function read_layer(page) {
	const result = await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		var canvas = document.createElement('canvas');
		canvas.width = layer.width_original;
		canvas.height = layer.height_original;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(layer.link, 0, 0);
		return { width: canvas.width, data: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data) };
	});
	return (x, y) => result.data.slice((y * result.width + x) * 4, (y * result.width + x) * 4 + 4);
}

test('math: dodge and burn tables', () => {
	for (const range of ['Shadows', 'Midtones', 'Highlights']) {
		const dodge = retouch.get_dodge_burn_table(range, 0.5);
		const burn = retouch.get_dodge_burn_table(range, -0.5);
		for (var i = 0; i < 256; i++) {
			expect(dodge[i]).toBeGreaterThanOrEqual(i - 0.001);
			expect(burn[i]).toBeLessThanOrEqual(i + 0.001);
			if (i > 0) {
				expect(dodge[i], 'order of tones stays').toBeGreaterThanOrEqual(dodge[i - 1]);
				expect(burn[i]).toBeGreaterThanOrEqual(burn[i - 1]);
			}
		}
	}
	const change = (range, value) => retouch.get_dodge_burn_table(range, 0.5)[value] - value;
	expect(change('Shadows', 30)).toBeGreaterThan(change('Shadows', 200));
	expect(change('Midtones', 128)).toBeGreaterThan(change('Midtones', 10));
	expect(change('Midtones', 128)).toBeGreaterThan(change('Midtones', 245));
	expect(change('Highlights', 200)).toBeGreaterThan(change('Highlights', 30));
});

test('math: overlapping dabs of stroke do not add up', () => {
	const once = new Uint8Array(60 * 60);
	const twice = new Uint8Array(60 * 60);
	const dab = { x: 30, y: 30, rx: 15, ry: 10 };
	retouch.add_coverage(once, 60, 60, dab, 0.5);
	retouch.add_coverage(twice, 60, 60, dab, 0.5);
	retouch.add_coverage(twice, 60, 60, dab, 0.5);
	expect(Array.from(twice)).toEqual(Array.from(once));
	expect(once[30 * 60 + 30]).toBe(255);
	expect(once[30 * 60 + 42]).toBeGreaterThan(0); //ellipse
	expect(once[42 * 60 + 30]).toBe(0);
});

test('math: smudge on one color changes nothing, also half transparent and near image edge', () => {
	const pixels = new Uint8ClampedArray(40 * 40 * 4);
	for (var i = 0; i < pixels.length; i += 4) pixels.set([200, 100, 50, 128], i);
	const before = Array.from(pixels);
	const smudge = new retouch.Smudge(8, 8, 0.5, 0.9);
	for (var x = -5; x < 45; x++) {
		smudge.apply(pixels, { x: 0, y: 0, width: 40, height: 40 }, { x: x, y: 3, rx: 8, ry: 8 });
	}
	var max = 0;
	for (var i = 0; i < pixels.length; i++) max = Math.max(max, Math.abs(pixels[i] - before[i]));
	expect(max).toBeLessThanOrEqual(1);
});

test('math: healing keeps texture and takes colors of surroundings', () => {
	const width = 90, height = 70;
	const image = new Uint8ClampedArray(width * height * 4);
	const source = new Uint8ClampedArray(width * height * 4);
	const expected = new Uint8ClampedArray(width * height * 4);
	const mask = new Uint8Array(width * height);
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			const i = y * width + x;
			//same fine texture on linear gradient and on flat color
			const texture = ((x * 7 + y * 13) % 5) * 4;
			const light = 60 + x + y * 0.5;
			mask[i] = Math.hypot(x - 45, y - 35) < 25 ? 1 : 0;
			expected.set([light + texture, light + texture, 200 - light / 2 + texture, 255], i * 4);
			source.set([120 + texture, 90 + texture, 30 + texture, 255], i * 4);
			image.set(mask[i] ? [255, 0, 0, 255] : expected.slice(i * 4, i * 4 + 4), i * 4);
		}
	}
	const result = heal(image, mask, width, height, source);
	var max = 0;
	for (var i = 0; i < result.length; i++) {
		if (!mask[i >> 2]) expect(result[i]).toBe(image[i]);
		max = Math.max(max, Math.abs(result[i] - expected[i]));
	}
	//linear gradient is exact solution
	expect(max).toBeLessThanOrEqual(3);
});

test('math: healing with no known pixels around', () => {
	const image = new Uint8ClampedArray(10 * 10 * 4).fill(255);
	const source = new Uint8ClampedArray(10 * 10 * 4).map((value, i) => i % 4 == 3 ? 255 : 100);
	const result = heal(image, new Uint8Array(100).fill(1), 10, 10, source);
	expect(Array.from(result)).toEqual(Array.from(source));
});

test('dodge and burn: direction, Alt, transparency, result does not depend on mouse speed', async ({ page }) => {
	const report = await setup(page, "ctx.fillStyle = 'rgba(128, 128, 128, 0.5)'; ctx.fillRect(0, 0, 300, 100);"
		+ "ctx.fillStyle = '#808080'; ctx.fillRect(0, 100, 300, 100);");
	const before = await activate(page, 'dodge_burn',
		{ size: 30, mode: 'Dodge', range: 'Midtones', exposure: 50, hardness: 50 });
	const after = await drag(page, [[40, 120], [250, 120]], { steps: 40 });
	await drag(page, [[40, 170], [250, 170]], { steps: 2 });
	await drag(page, [[40, 50], [250, 50]], { modifier: 'Alt' });
	const pixel = await read_layer(page);

	const value = Math.round(retouch.get_dodge_burn_table('Midtones', 0.5)[128]);
	expect(Math.abs(pixel(150, 120)[0] - value), 'dodge').toBeLessThanOrEqual(1);
	for (var x = 60; x < 230; x++) {
		for (var y = -15; y < 15; y++) {
			expect(Math.abs(pixel(x, 120 + y)[0] - pixel(x, 170 + y)[0]), 'slow and fast stroke').toBeLessThanOrEqual(3);
		}
	}
	expect(pixel(150, 145)).toEqual([128, 128, 128, 255]);
	expect(pixel(150, 50)[0], 'burn with Alt').toBeLessThan(110);
	expect(pixel(150, 50)[3], 'alpha stays').toBe(pixel(5, 5)[3]);
	expect(after.history - before.history).toBe(1);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('smudge carries color', async ({ page }) => {
	const report = await setup(page, "ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 300, 200);"
		+ "ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 100, 200);");
	await activate(page, 'smudge', { size: 30, hardness: 50, strength: 60 });
	await drag(page, [[80, 60], [200, 60]]);
	var pixel = await read_layer(page);
	expect(pixel(105, 60)[0]).toBeLessThan(60);
	expect(pixel(150, 60)[0], 'color fades').toBeGreaterThan(150);
	expect(pixel(190, 60)[0]).toBeGreaterThan(245);
	expect(pixel(110, 100)).toEqual([255, 255, 255, 255]);

	//100%: first color is never replaced
	await activate(page, 'smudge', { size: 30, hardness: 50, strength: 100 });
	await drag(page, [[60, 150], [250, 150]]);
	pixel = await read_layer(page);
	expect(pixel(240, 150)[0]).toBeLessThan(5);
	expect(report.errors).toEqual([]);
});

for (const name of ['dodge_burn', 'smudge', 'heal', 'blur', 'sharpen', 'desaturate']) {
	test('rotated and resized layer: ' + name, async ({ page }) => {
		const report = await setup(page, "for (var x = 0; x < 300; x += 4) { ctx.fillStyle = 'hsl(' + x + ', 60%, 40%)'; ctx.fillRect(x, 0, 4, 200); }"
			+ "ctx.fillStyle = '#ffffff'; ctx.fillRect(145, 95, 10, 10);");
		await page.evaluate(() => Object.assign(window.AppConfig.layer, { x: 40, y: 60, width: 200, height: 80, rotate: 30 }));
		const before = await activate(page, name, name == 'blur' ? { size: 20, strength: 5 } : { size: 20 });
		const old = await read_layer(page);
		//in direction of layer rotation, through its center (140, 100)
		const cos = Math.cos(Math.PI / 6), sin = Math.sin(Math.PI / 6);
		const after = await drag(page, [[140 - 50 * cos, 100 - 50 * sin], [140 + 50 * cos, 100 + 50 * sin]]);
		const pixel = await read_layer(page);
		//center line of image: document distance 50 is 75 px of image. Radius of brush is 25 px vertically.
		const is_changed = (x, y) => JSON.stringify(old(x, y)) != JSON.stringify(pixel(x, y));
		const count = (y) => [...Array(100).keys()].filter((i) => is_changed(100 + i, y)).length;
		expect(count(100), 'changed on the line').toBeGreaterThan({ heal: 5, sharpen: 15 }[name] || 50); //sharpen changes only edges
		if (['smudge', 'heal'].includes(name)) expect(is_changed(150, 100), 'center').toBe(true); //others do not change white
		if (name == 'heal') expect(Math.min(...pixel(150, 100).slice(0, 3)), 'white spot is removed').toBeLessThan(120);
		expect(count(50)).toBe(0);
		expect(count(150)).toBe(0);
		expect(is_changed(40, 100)).toBe(false);
		await h.check_undo_redo(page, before, after);
		expect(report.errors).toEqual([]);
		expect(await h.get_alert_errors(page)).toEqual([]);
	});
}

//values of tool, middle and end of stroke that starts at (195, 90), bulge is held on edge
const GROW = {
	blur: { values: { size: 20, hardness: 100, strength: 5 }, middle: [215, 90], end: [240, 90] },
	smudge: { values: { size: 20, hardness: 100, strength: 80 }, middle: [215, 90], end: [240, 90] },
	bulge_pinch: { values: { size: 30, strength: 100 }, middle: [200, 90], end: [201, 90], hold: 500 },
};
for (const name of Object.keys(GROW)) {
	test(name + ': layer grows when pixels are moved over its edge', async ({ page }) => {
		const report = await setup(page, "ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 300, 200);");
		await page.evaluate(async () => {
			var canvas = document.createElement('canvas');
			canvas.width = 100;
			canvas.height = 80;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = '#ff0000';
			ctx.fillRect(0, 0, 100, 80);
			await window.Layers.insert({ name: 'Small', type: 'image', data: canvas, x: 100, y: 50 });
		});
		const { values, middle: middle_point, end, hold } = GROW[name];
		const before = await activate(page, name, values);
		const get_layer = () => page.evaluate(() => {
			var layer = window.AppConfig.layer;
			return [layer.x, layer.y, layer.width, layer.height, layer.width_original, layer.height_original];
		});
		//starts at edge: layer grows with first dab
		const box = await page.locator('#canvas_minipaint').boundingBox();
		const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
		const at = ([x, y]) => [box.x + x * zoom, box.y + y * zoom];
		await page.mouse.move(...at([195, 90]));
		await page.mouse.down();
		await page.mouse.move(...at(middle_point), { steps: 5 });
		if (hold) await page.waitForTimeout(hold);
		const middle = await get_layer();
		expect([middle[0], middle[1], middle[3]], 'layer grows with stroke, not to document').toEqual([100, 50, 80]);
		expect(middle[2]).toBeGreaterThan(105);
		expect(middle[2]).toBeLessThan(140);
		const after = await drag(page, [middle_point, end]);
		expect(await page.evaluate(() => window.AppConfig.layer.link_canvas), 'preview is removed').toBeUndefined();
		const [x, y, width, height, width_original, height_original] = await get_layer();
		expect([x, y, height]).toEqual([100, 50, 80]);
		expect(width).toBeGreaterThan(105);
		expect(width, 'only to visible pixels').toBeLessThan(150);
		expect([width_original, height_original]).toEqual([width, height]);
		const pixel = await read_layer(page);
		expect(pixel(103, 40)[3], 'pixels moved over edge').toBeGreaterThan(0);
		expect(pixel(50, 10), 'other pixels stay').toEqual([255, 0, 0, 255]);
		expect(after.history - before.history).toBe(1);
		await h.check_undo_redo(page, before, after);

		//inside of layer: does not grow
		await drag(page, [[130, 90], [160, 90]]);
		const size = await page.evaluate(() => [window.AppConfig.layer.width, window.AppConfig.layer.height]);
		expect(size).toEqual([width, height]);
		expect(report.errors).toEqual([]);
		expect(await h.get_alert_errors(page)).toEqual([]);
	});
}

test('healing brush: automatic and sampled texture', async ({ page }) => {
	//gradient with lines, 2 spots. Other colors on the left, with same lines.
	const report = await setup(page, `
		var gradient = ctx.createLinearGradient(100, 0, 300, 0);
		gradient.addColorStop(0, '#604020');
		gradient.addColorStop(1, '#c0a080');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, 300, 200);
		ctx.fillStyle = '#204080';
		ctx.fillRect(0, 0, 100, 200);
		ctx.fillStyle = 'rgba(0, 0, 0, 0.15)';
		for (var y = 0; y < 200; y += 10) ctx.fillRect(0, y, 300, 4);
		ctx.fillStyle = '#ff0000';
		ctx.fillRect(176, 56, 9, 9);
		ctx.fillRect(176, 146, 9, 9);
	`);
	const original = await read_layer(page);
	const before = await activate(page, 'heal', { size: 24, source: 'Automatic' });
	const after = await drag(page, [[180, 60], [182, 60]], { steps: 2 });
	var pixel = await read_layer(page);
	//same column, 3 periods of lines higher: pixels that were not under the spot
	const check = (top) => {
		var max = 0;
		for (var y = top; y < top + 9; y++) {
			for (var x = 176; x < 185; x++) {
				for (var c = 0; c < 3; c++) {
					max = Math.max(max, Math.abs(pixel(x, y)[c] - original(x, y - 30)[c]));
				}
			}
		}
		return max;
	};
	expect(check(56), 'spot is removed').toBeLessThanOrEqual(25);
	expect(pixel(180, 150)).toEqual(original(180, 150));
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//sampled, no source
	const sampled_start = await activate(page, 'heal', { size: 24, source: 'Sampled' });
	await drag(page, [[180, 150], [182, 150]], { steps: 2 });
	expect((await h.get_alert_errors(page)).join()).toContain('Source is empty');
	//source: blue area, same phase of lines
	await drag(page, [[50, 110], [50, 110]], { modifier: 'Alt' });
	const sampled = await drag(page, [[180, 150], [182, 150]], { steps: 2 });
	pixel = await read_layer(page);
	expect(check(146), 'texture of source, colors of surroundings').toBeLessThanOrEqual(12);
	expect(sampled.history - sampled_start.history, 'source is not in history').toBe(1);
	expect(report.errors).toEqual([]);
});
