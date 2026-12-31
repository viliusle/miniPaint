/*
 * Brush engine: math of strokes (in node), pen pressure in every painting tool, events between frames, several fingers,
 * hardness, spacing, presets, erase and clone. Undo, selection and layer mask are tested for all tools in tools.spec.js,
 * selection-apply.spec.js and mask.spec.js.
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const engine = (() => {
	var code = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'libs', 'brush-engine.js'), 'utf8');
	code = code.replace(/^import .*$/gm, '').replace(/^export /gm, '');
	return new Function(code + '\nreturn { Pressure, Stabilizer, Curve, Dab_walker };')();
})();

//math

test('math: smoothing does not depend on count of events, ends at pointer', () => {
	const path = [[0, 0], [100, 0], [100, 80], [30, 120]];
	const run = (parts) => {
		const stabilizer = new engine.Stabilizer(10);
		stabilizer.add({ x: 0, y: 0, size: 5 });
		const ends = [];
		for (var i = 1; i < path.length; i++) {
			for (var j = 1; j <= parts; j++) {
				var result = stabilizer.add({
					x: path[i - 1][0] + (path[i][0] - path[i - 1][0]) * j / parts,
					y: path[i - 1][1] + (path[i][1] - path[i - 1][1]) * j / parts,
					size: 5,
				});
			}
			ends.push(result[result.length - 1]);
		}
		return { ends, stabilizer };
	};
	const one = run(1);
	const many = run(37);
	one.ends.forEach((point, i) => {
		expect(point.x).toBeCloseTo(many.ends[i].x, 6);
		expect(point.y).toBeCloseTo(many.ends[i].y, 6);
	});
	expect(one.ends[0].x, 'brush is behind the pointer').toBeCloseTo(90, 2);
	expect(one.stabilizer.finish()).toEqual([{ x: 30, y: 120, size: 5 }]);
	expect(one.stabilizer.finish()).toEqual([]);

	const off = new engine.Stabilizer(0);
	for (const [x, y] of path) expect(off.add({ x, y, size: 1 })).toEqual([{ x, y, size: 1 }]);
});

test('math: smoothing removes shaking', () => {
	const stabilizer = new engine.Stabilizer(20);
	var max = 0;
	for (var x = 0; x <= 400; x++) {
		for (const point of stabilizer.add({ x: x, y: x % 2 ? 2 : -2, size: 1 })) {
			if (x > 100) max = Math.max(max, Math.abs(point.y));
		}
	}
	expect(max).toBeLessThan(0.6);
});

test('math: dabs have equal distances for any length of lines, spacing follows size', () => {
	const run = (xs, spacing, size) => {
		const walker = new engine.Dab_walker(spacing);
		return xs.flatMap((x) => walker.add({ x: x, y: 0, size: size(x) }));
	};
	const a = run([0, 100], 0.25, () => 20);
	const b = run([0, 1, 7, 7, 33.3, 90, 100], 0.25, () => 20);
	expect(a.length).toBe(21);
	expect(b.length).toBe(21);
	a.forEach((dab, i) => {
		expect(dab.x).toBeCloseTo(i * 5, 6);
		expect(b[i].x).toBeCloseTo(i * 5, 6);
	});
	expect(run([0, 10], 0.1, () => 1).length, 'at least 1 pixel').toBe(11);

	const tapered = run([0, 200], 0.5, (x) => 10 + x / 10);
	for (var i = 2; i < tapered.length; i++) {
		expect(tapered[i].x - tapered[i - 1].x).toBeGreaterThan(tapered[i - 1].x - tapered[i - 2].x);
	}
});

test('math: curve is continuous and ends at last point', () => {
	const curve = new engine.Curve(0.05);
	const result = [[0, 0], [50, 0], [50, 50], [100, 50]].flatMap(([x, y]) => curve.add({ x, y, size: 2 }));
	result.push(...curve.get_tail());
	expect(result[0]).toEqual({ x: 0, y: 0, size: 2 });
	expect(result[result.length - 1]).toEqual({ x: 100, y: 50, size: 2 });
	//corner is rounded: 50,0 is not reached
	expect(Math.min(...result.map((point) => Math.hypot(point.x - 50, point.y)))).toBeGreaterThan(5);
	//no sharp turns
	for (var i = 2; i < result.length; i++) {
		const angle = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
		expect(Math.abs(angle(result[i - 2], result[i - 1]) - angle(result[i - 1], result[i]))).toBeLessThan(0.3);
	}
});

test('math: pressure', () => {
	const mouse = new engine.Pressure();
	expect(mouse.add('mouse', 0.5)).toBe(1);
	const finger = new engine.Pressure();
	expect([finger.add('touch', 1), finger.add('touch', 0), finger.add('touch', 0.5)]).toEqual([1, 1, 1]);
	const pen = new engine.Pressure();
	expect(pen.add('pen', 0.25)).toBe(0.5);
	expect(pen.add('pen', 0.5)).toBe(1);
	expect(pen.add('pen', 0.9)).toBe(1.8);
	expect(pen.add('pen', 1), 'input error when pen is lifted').toBe(1.8);
	expect(pen.add('pen', 0)).toBe(1.8);
});

test('math: alpha of points is kept by every step', () => {
	const pen = new engine.Pressure();
	expect(pen.get_alpha(), 'without pressure').toBe(1);
	pen.add('pen', 0.3);
	expect(pen.get_alpha()).toBe(0.3);

	const stabilizer = new engine.Stabilizer(5);
	const curve = new engine.Curve();
	const walker = new engine.Dab_walker(0.1);
	const dabs = [];
	for (const [x, alpha] of [[0, 0.2], [50, 0.2], [100, 1], [150, 1]]) {
		for (const point of stabilizer.add({ x, y: 0, size: 10, alpha })) {
			for (const curved of curve.add(point)) dabs.push(...walker.add(curved));
		}
	}
	for (const point of [...stabilizer.finish(), ...curve.get_tail()]) dabs.push(...walker.add(point));
	expect(dabs.every((dab) => dab.alpha >= 0.2 - 1e-9 && dab.alpha <= 1 + 1e-9)).toBe(true);
	expect(dabs[0].alpha).toBeCloseTo(0.2, 6);
	expect(dabs[dabs.length - 1].alpha).toBeCloseTo(1, 6);
	for (var i = 1; i < dabs.length; i++) expect(dabs[i].alpha).toBeGreaterThanOrEqual(dabs[i - 1].alpha - 1e-9);
	expect(new engine.Curve().add({ x: 0, y: 0, size: 1 })[0], 'no alpha if points have none').toEqual({ x: 0, y: 0, size: 1 });
});

//app

async function setup(page, draw = "ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 300, 200);") {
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

async function activate(page, name, values = {}) {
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

async function get_position(page) {
	const box = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	return ([x, y]) => [box.x + x * zoom, box.y + y * zoom];
}

async function drag(page, points, { steps = 10, up = true, options = {} } = {}) {
	const at = await get_position(page);
	await page.mouse.move(...at(points[0]));
	await page.mouse.down(options);
	for (const point of points.slice(1)) {
		await page.mouse.move(...at(point), { steps: steps });
	}
	if (!up) return;
	await page.mouse.up(options);
	return h.wait_idle(page);
}

/**
 * horizontal stroke with pen, pressure is list of values
 */
async function pen_stroke(page, y, pressure, from = 40, to = 260) {
	const at = await get_position(page);
	const session = await page.context().newCDPSession(page);
	const send = (type, x, force) => {
		const [px, py] = at([x, y]);
		return session.send('Input.dispatchMouseEvent', { type: type, x: px, y: py, force: force, pointerType: 'pen',
			button: 'left', buttons: type == 'mouseReleased' ? 0 : 1, clickCount: 1 });
	};
	await send('mousePressed', from, pressure[0]);
	for (var i = 1; i <= 20; i++) {
		await send('mouseMoved', from + (to - from) * i / 20, pressure[Math.floor(i / 21 * pressure.length)]);
	}
	await send('mouseReleased', to, 0);
	await session.detach();
	return h.wait_idle(page);
}

/**
 * returns function(x, y) => [r, g, b, a] of document, or of active layer pixels
 */
async function read(page, layer_pixels = false) {
	const result = await page.evaluate((layer_pixels) => {
		var config = window.AppConfig;
		var canvas = document.createElement('canvas');
		canvas.width = layer_pixels ? config.layer.width_original : config.WIDTH;
		canvas.height = layer_pixels ? config.layer.height_original : config.HEIGHT;
		var ctx = canvas.getContext('2d');
		if (layer_pixels) ctx.drawImage(config.layer.link, 0, 0);
		else window.Layers.convert_layers_to_canvas(ctx, null, false);
		return { width: canvas.width, data: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data) };
	}, layer_pixels);
	const pixel = (x, y) => result.data.slice((y * result.width + x) * 4, (y * result.width + x) * 4 + 4);
	pixel.data = result.data;
	return pixel;
}

function max_difference(a, b) {
	var max = a.data.length == b.data.length ? 0 : Infinity;
	for (var i = 0; i < a.data.length; i++) max = Math.max(max, Math.abs(a.data[i] - b.data[i]));
	return max;
}

/**
 * screen pixels of main canvas
 */
async function read_screen(page) {
	const data = await page.evaluate(async () => {
		window.AppConfig.need_render = true;
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		var canvas = document.getElementById('canvas_minipaint');
		return Array.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
	});
	return { data };
}

async function finish(page, report) {
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
}

const TEXTURE = "for (var y = 0; y < 200; y += 2) for (var x = 0; x < 300; x += 2) {"
	+ " var v = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;"
	+ " ctx.fillStyle = 'hsl(' + Math.round(v * 360) + ', 70%, ' + Math.round(30 + v * 1000 % 40) + '%)'; ctx.fillRect(x, y, 2, 2); }";
const TOOLS = ['brush', 'pencil', 'erase', 'clone', 'remove', 'heal', 'blur', 'sharpen', 'desaturate', 'smudge', 'dodge_burn'];

for (const name of TOOLS) {
	test('pen pressure changes size: ' + name, async ({ page }) => {
		const report = await setup(page, TEXTURE);
		await page.evaluate(() => window.AppConfig.COLOR = '#ff00ff');
		const values = { size: 20, pressure: true, hardness: 100, smoothing: 0, strength: name == 'blur' ? 5 : 80 };
		if (name == 'remove') values.method = 'Classic'; //AI method is tested in ai.spec.js
		const before = await activate(page, name, values);
		if (name == 'clone') {
			const at = await get_position(page);
			await page.mouse.click(...at([100, 20]), { button: 'right' });
		}
		const old = await read(page);
		//size 8, then size 32
		const after = await pen_stroke(page, 100, [0.2, 0.8]);
		const pixel = await read(page);
		//counts changed rows in columns
		const height = (from, to) => {
			var count = 0;
			for (var y = 0; y < 200; y++) {
				var changed = 0;
				for (var x = from; x < to; x++) {
					if (Math.max(...pixel(x, y).map((value, i) => Math.abs(value - old(x, y)[i]))) > 3) changed++;
				}
				if (changed > 2) count++;
			}
			return count;
		};
		const light = height(60, 110);
		const strong = height(190, 240);
		expect(light, 'light pressure').toBeGreaterThan(3);
		expect(light, 'light pressure').toBeLessThan(13);
		expect(strong, 'strong pressure').toBeGreaterThan(24);
		expect(strong, 'strong pressure').toBeLessThan(38);
		expect(after.history - before.history).toBe(1);
		await h.check_undo_redo(page, before, after);
		await finish(page, report);
	});
}

test('positions between frames are used', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'brush', { size: 4, smoothing: 0 });
	await page.evaluate(() => {
		var canvas = document.getElementById('canvas_minipaint');
		var box = canvas.getBoundingClientRect();
		var zoom = window.AppConfig.ZOOM;
		//document pixels start inside of border
		var options = (x, y) => ({ clientX: box.left + canvas.clientLeft + x * zoom, clientY: box.top + canvas.clientTop + y * zoom, pointerId: 1, isPrimary: true,
			pointerType: 'mouse', button: 0, buttons: 1, pressure: 0.5, bubbles: true });
		canvas.dispatchEvent(new PointerEvent('pointerdown', options(50, 100)));
		var points = [];
		for (var i = 1; i <= 20; i++) points.push([50 + i * 5, 100 + Math.round(Math.sin(i / 20 * Math.PI) * 50)]);
		canvas.dispatchEvent(new PointerEvent('pointermove', { ...options(150, 100),
			coalescedEvents: points.map((point) => new PointerEvent('pointermove', options(...point))) }));
		canvas.dispatchEvent(new PointerEvent('pointerup', { ...options(150, 100), buttons: 0 }));
	});
	await h.wait_idle(page);
	const pixel = await read(page);
	expect(pixel(100, 149)[0], 'arc, not straight line').toBeLessThan(50);
	expect(pixel(100, 100)[0]).toBe(255);
	expect(await page.evaluate(() => window.AppConfig.layer.data[0].length)).toBeGreaterThan(19);
	await finish(page, report);
});

test('two fingers paint two strokes in one history step', async ({ page }) => {
	const report = await setup(page);
	//without this setting two fingers zoom, see touch.spec.js
	await page.evaluate(() => window.Layers.Base_gui.Tools_settings.save_setting('multi_touch_painting', true));
	const before = await activate(page, 'brush', { size: 10 });
	const at = await get_position(page);
	const session = await page.context().newCDPSession(page);
	const point = (id, x, y) => {
		const [px, py] = at([x, y]);
		return { x: px, y: py, id: id };
	};
	const touch = (type, points) => session.send('Input.dispatchTouchEvent', { type: type, touchPoints: points });
	await touch('touchStart', [point(0, 50, 50)]);
	await touch('touchStart', [point(0, 50, 50), point(1, 50, 150)]);
	for (var i = 1; i <= 10; i++) {
		await touch('touchMove', [point(0, 50 + i * 20, 50), point(1, 50 + i * 20, 150)]);
	}
	await touch('touchEnd', [point(1, 250, 150)]);
	await touch('touchEnd', []);
	const after = await h.wait_idle(page);
	const pixel = await read(page);
	expect(pixel(150, 50)[0]).toBe(0);
	expect(pixel(150, 150)[0]).toBe(0);
	expect(pixel(150, 100)[0], 'strokes are not connected').toBe(255);
	expect(after.history - before.history).toBe(1);
	expect(await page.evaluate(() => window.AppConfig.layer.data.length)).toBe(2);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

for (const values of [{ hardness: 0 }, { hardness: 60, spacing: 5 }, { hardness: 100, spacing: 200 }, { hardness: 100 },
	{ hardness: 100, pressure: true }, { hardness: 100, opacity: 50 }, { hardness: 0, opacity: 60, flow: 40 },
	{ hardness: 100, spacing: 5, flow: 30, pressure_flow: true }]) {
	test('brush: preview, result, undo, saved file: ' + JSON.stringify(values), async ({ page }) => {
		const report = await setup(page);
		const before = await activate(page, 'brush', { size: 20, spacing: 10, smoothing: 10, ...values });
		await drag(page, [[30, 60], [150, 30], [270, 60]], { up: false });
		await page.waitForTimeout(100);
		const preview = await read_screen(page);
		await page.mouse.up();
		await h.wait_idle(page);
		const result = await read_screen(page);
		//end of stroke can change: brush goes to the pointer
		const width = await page.evaluate(() => document.getElementById('canvas_minipaint').width);
		var max = 0;
		for (var i = 0; i < result.data.length; i++) {
			if ((i >> 2) % width < width * 0.7) max = Math.max(max, Math.abs(result.data[i] - preview.data[i]));
		}
		expect(max, 'preview equals result').toBeLessThanOrEqual(values.hardness == 100 && !values.spacing ? 3 : 8);

		//second stroke goes to the same layer, also partly outside of document
		const after = await drag(page, [[30, 120], [290, 190], [100, 150]]);
		expect(after.document.layers.length).toBe(2);
		expect(after.history - before.history).toBe(2);
		const pixel_after = await read(page);
		await page.evaluate(async () => { await window.State.undo_action(); await window.State.undo_action(); });
		expect((await h.wait_idle(page)).document).toEqual(before.document);
		await page.evaluate(async () => { await window.State.redo_action(); await window.State.redo_action(); });
		const redone = await h.wait_idle(page);
		expect(redone.document.layers).toEqual(after.document.layers);
		//soft dabs are drawn by GPU into canvas of other size, so rounding can differ
		expect(max_difference(pixel_after, await read(page))).toBeLessThanOrEqual(1);

		//image drawn during strokes equals image drawn from data
		const pixel = await read(page);
		expect(Math.min(...[...Array(200).keys()].map((y) => pixel(60, y)[0])), 'something is painted').toBeLessThan(240);
		await page.evaluate(async () => {
			var json = window.Layers.Base_gui.modules['file/save'].export_as_json();
			await window.Layers.Base_gui.modules['file/open'].load_json(json);
		});
		await h.wait_idle(page);
		expect(max_difference(pixel, await read(page))).toBeLessThanOrEqual(2);
		await finish(page, report);
	});
}

test('brush: opacity of whole stroke with alpha of color, flow adds up', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.AppConfig.ALPHA = 128);
	await activate(page, 'brush', { size: 20, hardness: 100, opacity: 80, flow: 100, smoothing: 0 });
	//over itself, then other stroke over it
	await drag(page, [[40, 40], [260, 40], [40, 40]]);
	expect(await page.evaluate(() => window.AppConfig.layer.params.opacity), 'with alpha of color').toBe(40);
	await drag(page, [[150, 20], [150, 60]]);
	await page.evaluate(() => window.AppConfig.ALPHA = 255);
	await activate(page, 'brush', { opacity: 100, flow: 25, spacing: 10 });
	await drag(page, [[40, 100], [260, 100]]);
	await drag(page, [[40, 150], [260, 150], [40, 150], [260, 150]], { steps: 30 });
	await activate(page, 'brush', { opacity: 50, flow: 25 });
	await drag(page, [[40, 180], [260, 180], [40, 180], [260, 180], [40, 180], [260, 180], [40, 180], [260, 180]], { steps: 30 });
	const pixel = await read(page);
	const value = (x, y) => 255 - pixel(x, y)[0];
	expect(Math.abs(value(100, 40) - 102), 'stroke does not cover itself').toBeLessThanOrEqual(2);
	expect(Math.abs(value(150, 40) - 163), 'strokes add up').toBeLessThanOrEqual(3);
	expect(Math.abs(value(150, 100) - 64), 'one pass: flow').toBeLessThanOrEqual(8);
	expect(value(150, 150), 'flow adds up in one stroke').toBeGreaterThan(value(150, 100) + 40);
	expect(value(150, 180), 'flow adds up to opacity').toBeGreaterThan(100);
	expect(value(150, 180), 'flow adds up to opacity').toBeLessThanOrEqual(129);
	expect(value(150, 100 + 8), 'soft edge of thin part').toBeLessThan(value(150, 100));
	await finish(page, report);
});

test('pen pressure changes flow', async ({ page }) => {
	const report = await setup(page);
	const before = await activate(page, 'brush', { size: 20, hardness: 100, flow: 100, pressure: false, pressure_flow: true, smoothing: 0 });
	const after = await pen_stroke(page, 100, [0.2, 0.9]);
	const pixel = await read(page);
	const value = (x) => 255 - pixel(x, 100)[0];
	expect(value(85), 'light pressure').toBeGreaterThan(20);
	expect(value(85), 'light pressure').toBeLessThan(90);
	expect(value(215), 'strong pressure').toBeGreaterThan(200);
	expect(await page.evaluate(() => window.AppConfig.layer.data[0][0].length), 'alpha is saved').toBe(4);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

for (const name of ['brush', 'pencil', 'erase', 'blur']) {
	test('Shift + click: straight line from end of previous stroke: ' + name, async ({ page }) => {
		const report = await setup(page, TEXTURE);
		await page.evaluate(() => window.AppConfig.COLOR = '#ff00ff');
		await activate(page, name, { size: 10, hardness: 100, smoothing: 30, strength: 80 });
		const old = await read(page);
		await drag(page, [[40, 60], [60, 60]], { steps: 2 });
		const before = await h.wait_idle(page);
		const at = await get_position(page);
		await page.keyboard.down('Shift');
		await page.mouse.click(...at([240, 150]));
		await page.keyboard.up('Shift');
		const after = await h.wait_idle(page);
		const pixel = await read(page);
		const changed = (x, y) => Math.max(...pixel(x, y).map((value, i) => Math.abs(value - old(x, y)[i]))) > 3;
		for (var t = 0; t <= 1; t += 0.05) {
			const x = Math.round(60 + 180 * t), y = Math.round(60 + 90 * t);
			expect(changed(x, y), 'on line ' + x + ', ' + y).toBe(true);
		}
		expect(changed(150, 140), 'only the line').toBe(false);
		expect(after.history - before.history).toBe(1);
		await h.check_undo_redo(page, before, after);
		await finish(page, report);
	});
}

test('brush: hardness, spacing', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'brush', { size: 40, hardness: 0, spacing: 10, smoothing: 0 });
	await drag(page, [[40, 50], [260, 50]]);
	await activate(page, 'brush', { size: 40, hardness: 100 });
	await drag(page, [[40, 120], [260, 120]]);
	await activate(page, 'brush', { size: 10, spacing: 200 });
	await drag(page, [[40, 180], [260, 180]]);
	const pixel = await read(page);

	const soft = [...Array(20).keys()].map((y) => pixel(150, 50 + y)[0]);
	expect(soft[0]).toBeLessThan(5);
	expect(soft.filter((value) => value > 20 && value < 235).length, 'soft edge').toBeGreaterThan(5);
	for (var i = 1; i < soft.length; i++) expect(soft[i]).toBeGreaterThanOrEqual(soft[i - 1] - 1);
	const hard = [...Array(30).keys()].map((y) => pixel(150, 120 + y)[0]);
	expect(hard.filter((value) => value > 20 && value < 235).length, 'hard edge').toBeLessThanOrEqual(1);
	expect(hard[18]).toBe(0);
	expect(hard[21]).toBe(255);

	//dots at 40, 60, 80...
	for (var x = 40; x <= 240; x += 20) {
		expect(pixel(x, 180)[0], 'dot ' + x).toBe(0);
		expect(pixel(x + 10, 180)[0], 'space ' + x).toBe(255);
	}
	await finish(page, report);
});

test('brush layer of old version: rendered as before, new stroke gets own layer', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		await window.Layers.insert({ type: 'brush', name: 'Old', data: [[[10, 10, 8], [200, 10, 8], [200, 100, 8]]],
			params: { size: 8, pressure: false }, render_function: ['brush', 'render'], x: 20, y: 20, width: 190, height: 90,
			rotate: null, is_vector: true, color: '#0000ff' });
	});
	await h.wait_idle(page);
	const pixel = await read(page);
	expect(pixel(100, 30)).toEqual([0, 0, 255, 255]);
	expect(pixel(220, 80)).toEqual([0, 0, 255, 255]);
	await activate(page, 'brush', { size: 8 });
	const after = await drag(page, [[40, 150], [100, 150]]);
	expect(after.document.layers.length).toBe(3);
	expect(after.document.layers[1].params).toBe('{"size":8,"pressure":false}');
	await finish(page, report);
});

test('long line of old version has round corners', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(async () => {
		//right, then down, 10 px between points
		var line = [];
		for (var i = 0; i <= 10; i++) line.push([i * 10, 0, 6]);
		for (var i = 1; i <= 10; i++) line.push([100, i * 10, 6]);
		await window.Layers.insert({ type: 'brush', name: 'Old', data: [line], params: { size: 6, pressure: false },
			render_function: ['brush', 'render'], x: 20, y: 20, width: 100, height: 100, rotate: null, is_vector: true,
			color: '#0000ff' });
	});
	await h.wait_idle(page);
	const pixel = await read(page);
	const BLUE = [0, 0, 255, 255];
	//start, middle of both sides, end (smoothed line stops a bit before the last point)
	for (const [x, y] of [[21, 20], [70, 20], [120, 70], [120, 112]]) {
		expect(pixel(x, y)).toEqual(BLUE);
	}
	//corner is cut
	expect(pixel(121, 19)).not.toEqual(BLUE);
	expect(pixel(115, 25)).toEqual(BLUE);
	expect(report.errors).toEqual([]);
});

test('presets: apply, change, save, reload, delete', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'brush');
	const select = page.locator('#action_attributes #preset');
	const values = () => page.evaluate(() => {
		var attributes = window.AppConfig.TOOL.attributes;
		return [attributes.preset.value, attributes.size, attributes.hardness.value, attributes.spacing.value,
			attributes.smoothing.value, attributes.pressure];
	});
	const set_number = async (key, value) => {
		const input = page.locator('#action_attributes .item.' + key + ' input');
		await input.fill(String(value));
		await input.blur();
	};

	await set_number('size', 33);
	await select.selectOption('Soft Round');
	expect(await values()).toEqual(['Soft Round', 33, 0, 10, 10, false]);
	await expect(page.locator('#action_attributes .item.hardness input')).toHaveValue('0');
	await set_number('hardness', 45);
	expect(await values()).toEqual(['Custom', 33, 45, 10, 10, false]);
	await expect(select).toHaveValue('Custom');

	//save
	await select.selectOption('[Save Preset...]');
	await page.locator('#popups input').first().fill('My <b>soft</b> brush');
	await page.locator('#popups [data-id="popup_ok"]').click();
	expect((await values())[0]).toBe('My bsoft/b brush');
	await expect(select).toHaveValue('My bsoft/b brush');
	await select.selectOption('Ink Pen');
	expect(await values()).toEqual(['Ink Pen', 33, 100, 10, 40, true]);

	//after reload, also in eraser
	page.removeAllListeners('dialog');
	page.on('dialog', (dialog) => dialog.accept()); //question on exit
	await page.reload();
	await page.waitForFunction(() => window.Layers && window.Layers.Base_gui && Object.keys(window.Layers.Base_gui.modules || {}).length > 0);
	expect(await values(), 'last numbers are remembered').toEqual(['Custom', 33, 100, 10, 40, false]);
	await activate(page, 'erase');
	await select.selectOption('My bsoft/b brush');
	expect(await values()).toEqual(['My bsoft/b brush', 33, 45, 10, 10, false]);

	//delete
	await select.selectOption('[Delete Preset...]');
	await page.locator('#popups [data-id="popup_ok"]').click();
	expect(await select.locator('option', { hasText: 'My bsoft/b brush' }).count()).toBe(0);
	expect((await values())[0]).toBe('Custom');
	await finish(page, report);
});

test('erase: opacity of whole stroke, soft edge, square, rotated and resized layer', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.AppConfig.ALPHA = 128);
	await activate(page, 'erase', { size: 30, hardness: 100 });
	await drag(page, [[40, 40], [260, 40], [40, 40]]);
	var pixel = await read(page, true);
	expect(Math.abs(pixel(150, 40)[3] - 127), 'repeated movement in one stroke').toBeLessThanOrEqual(1);
	await page.evaluate(() => window.AppConfig.ALPHA = 255);
	await activate(page, 'erase', { hardness: 0 });
	await drag(page, [[40, 100], [260, 100]]);
	await activate(page, 'erase', { size: 1, circle: false });
	await drag(page, [[40.5, 150.5], [80.5, 150.5]], { steps: 2 });
	pixel = await read(page, true);
	expect(pixel(150, 100)[3]).toBeLessThan(5);
	expect(pixel(150, 110)[3]).toBeGreaterThan(20);
	expect(pixel(150, 110)[3]).toBeLessThan(235);
	for (var x = 40; x <= 80; x++) expect(pixel(x, 150)[3], 'single pixels').toBe(0);
	expect([pixel(60, 149)[3], pixel(60, 151)[3], pixel(39, 150)[3], pixel(81, 150)[3]]).toEqual([255, 255, 255, 255]);

	//center of layer stays in place
	await page.evaluate(() => Object.assign(window.AppConfig.layer, { x: 75, y: 0, width: 150, height: 200, rotate: 90 }));
	const before = await activate(page, 'erase', { size: 20, circle: true, hardness: 100 });
	const after = await drag(page, [[150, 100], [152, 100]], { steps: 1 });
	pixel = await read(page, true);
	expect(pixel(150, 100)[3]).toBe(0);
	expect(pixel(150 + 17, 100)[3], 'wider in pixels of layer').toBe(0);
	expect(pixel(150 + 25, 110)[3]).toBeGreaterThan(0);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

test('erase cuts brush strokes, keeps other strokes', async ({ page }) => {
	const report = await setup(page);
	await activate(page, 'brush', { size: 6, smoothing: 0 });
	await drag(page, [[40, 50], [260, 50]]);
	await drag(page, [[40, 150], [40, 150]]);
	const before = await activate(page, 'erase', { size: 30 });
	const after = await drag(page, [[150, 20], [150, 80]], { steps: 2 });
	const pixel = await read(page);
	expect(pixel(150, 50)[0]).toBe(255);
	expect(pixel(80, 50)[0]).toBe(0);
	expect(pixel(220, 50)[0]).toBe(0);
	expect(pixel(40, 150)[0], 'single point stays').toBe(0);
	expect(await page.evaluate(() => window.AppConfig.layer.type)).toBe('brush');
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

test('clone: exact copy, Alt + click, previous layer, resized and rotated layer', async ({ page }) => {
	const report = await setup(page, TEXTURE);
	const original = await read(page, true);
	await activate(page, 'clone', { size: 30, hardness: 100 });
	await page.keyboard.down('Alt');
	await drag(page, [[60, 50], [60, 50]]);
	await page.keyboard.up('Alt');
	const before = await h.wait_idle(page);
	const after = await drag(page, [[200, 120], [230, 120]]);
	var pixel = await read(page, true);
	for (var x = 195; x < 235; x++) {
		for (var y = 112; y < 128; y++) expect(pixel(x, y)).toEqual(original(x - 140, y - 70));
	}
	expect(pixel(200, 140)).toEqual(original(200, 140));
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//from layer below into empty resized and rotated layer
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 100;
		canvas.height = 100;
		await window.Layers.insert({ name: 'Top', type: 'image', data: canvas, x: 50, y: 0, width: 200, height: 200 });
		window.AppConfig.layer.rotate = 90;
	});
	await activate(page, 'clone', { source_layer: 'Previous' });
	const at = await get_position(page);
	await page.mouse.click(...at([60, 50]), { button: 'right' });
	await drag(page, [[150, 60], [152, 60]], { steps: 1 });
	const document_pixel = await read(page);
	//average color, pixels are resampled
	const average = (pixel, left, top) => [0, 1, 2].map((c) => {
		var sum = 0;
		for (var x = left; x < left + 12; x++) for (var y = top; y < top + 12; y++) sum += pixel(x, y)[c];
		return sum / 144;
	});
	const expected = average(original, 54, 44);
	average(document_pixel, 144, 54).forEach((value, c) => expect(Math.abs(value - expected[c])).toBeLessThan(6));
	const top = await read(page, true);
	expect(top(50, 50)[3], 'other part of layer stays empty').toBe(0);
	await finish(page, report);
});

test('clone: layer grows when stroke goes over its edge', async ({ page }) => {
	const report = await setup(page, TEXTURE);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 100;
		canvas.height = 80;
		var ctx = canvas.getContext('2d');
		for (var y = 0; y < 80; y += 4) for (var x = 0; x < 100; x += 4) {
			ctx.fillStyle = 'rgb(' + (x * 2) + ', ' + (y * 3) + ', ' + ((x + y) % 256) + ')';
			ctx.fillRect(x, y, 4, 4);
		}
		await window.Layers.insert({ name: 'Small', type: 'image', data: canvas, x: 100, y: 50 });
	});
	const original = await read(page);
	await activate(page, 'clone', { size: 20, hardness: 100 });
	const at = await get_position(page);
	const layer = () => page.evaluate(() => {
		var layer = window.AppConfig.layer;
		return [layer.x, layer.y, layer.width, layer.height, layer.width_original, layer.height_original];
	});

	//right: source (110, 60), painted 70, 40 further
	await page.mouse.click(...at([110, 60]), { button: 'right' });
	const before = await h.wait_idle(page);
	const after = await drag(page, [[180, 100], [260, 100]]);
	var [x, y, width, height, width_original, height_original] = await layer();
	expect([x, y]).toEqual([100, 50]);
	expect(width).toBeGreaterThan(165);
	expect(width).toBeLessThan(185);
	expect(height).toBe(80);
	expect([width_original, height_original]).toEqual([width, height]);
	var pixel = await read(page);
	for (var px = 185; px < 265; px += 3) {
		for (var py = 96; py < 104; py++) expect(pixel(px, py)).toEqual(original(px - 70, py - 40));
	}
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);

	//left and up: source (180, 110), painted 60, 50 back
	const middle = await read(page);
	await page.mouse.click(...at([180, 110]), { button: 'right' });
	await drag(page, [[120, 60], [60, 40]]);
	[x, y, width, height] = await layer();
	expect(x).toBeLessThan(55);
	expect(x).toBeGreaterThan(40);
	expect(y).toBeLessThan(32);
	pixel = await read(page);
	expect(pixel(62, 41)).toEqual(middle(122, 91));
	expect(pixel(118, 59)).toEqual(middle(178, 109));
	const small = await read(page, true);
	expect(small(Math.round(250 - x), Math.round(40 - y))[3], 'new area outside of stroke is empty').toBe(0);
	await finish(page, report);
});

test('clone: rotated layer grows when stroke goes over its edge', async ({ page }) => {
	const report = await setup(page, TEXTURE);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 100;
		canvas.height = 80;
		var ctx = canvas.getContext('2d');
		for (var y = 0; y < 80; y += 4) for (var x = 0; x < 100; x += 4) {
			ctx.fillStyle = 'rgb(' + (x * 2) + ', ' + (y * 3) + ', ' + ((x + y) % 256) + ')';
			ctx.fillRect(x, y, 4, 4);
		}
		await window.Layers.insert({ name: 'Small', type: 'image', data: canvas, x: 100, y: 50 });
		window.AppConfig.layer.rotate = 90;
	});
	//turned around center (150, 90): covers x 110 - 190, y 40 - 140
	const original = await read(page);
	await activate(page, 'clone', { size: 20, hardness: 100 });
	const at = await get_position(page);
	await page.mouse.click(...at([120, 90]), { button: 'right' });
	const before = await h.wait_idle(page);
	const after = await drag(page, [[185, 90], [230, 90]]);
	const layer = await page.evaluate(() => {
		var layer = window.AppConfig.layer;
		return { rotate: layer.rotate, width: layer.width, height: layer.height,
			width_original: layer.width_original, height_original: layer.height_original,
			center: [layer.x + layer.width / 2, layer.y + layer.height / 2] };
	});
	expect(layer.rotate).toBe(90);
	//grows along rotated y axis of layer
	expect(layer.width).toBe(100);
	expect(layer.height).toBeGreaterThan(125);
	expect(layer.height).toBeLessThan(140);
	expect([layer.width_original, layer.height_original]).toEqual([layer.width, layer.height]);
	expect(layer.center[1]).toBeCloseTo(90, 5);
	expect(layer.center[0]).toBeGreaterThan(160);
	var pixel = await read(page);
	for (var px = 195; px < 226; px += 3) {
		for (var py = 86; py < 95; py++) expect(pixel(px, py)).toEqual(original(px - 65, py));
	}
	for (const [px, py] of [[120, 50], [180, 130], [150, 60], [215, 70]]) {
		expect(pixel(px, py), 'not painted: ' + px + ', ' + py).toEqual(original(px, py));
	}
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

/**
 * texture document with clone tool, source is set with right click
 */
async function setup_clone(page, source, values = {}) {
	const report = await setup(page, TEXTURE);
	const original = await read(page);
	await activate(page, 'clone', { size: 20, hardness: 100, ...values });
	const at = await get_position(page);
	await page.mouse.click(...at(source), { button: 'right' });
	return { report, original, at, before: await h.wait_idle(page) };
}

/**
 * pixels around x, y must be copied from dx, dy further
 */
function expect_copied(pixel, original, x, y, dx, dy) {
	for (var i = -4; i <= 4; i++) {
		for (var j = -4; j <= 4; j++) expect(pixel(x + i, y + j)).toEqual(original(x + i - dx, y + j - dy));
	}
}

const get_clone = (page, key) => page.evaluate((key) =>
	window.Layers.Base_gui.GUI_tools.tools_modules.clone.object[key], key);

test('clone: Shift + click continues previous stroke', async ({ page }) => {
	const { report, original, before } = await setup_clone(page, [60, 50]);
	await drag(page, [[150, 100], [150, 100]]);
	await page.keyboard.down('Shift');
	await drag(page, [[200, 100], [200, 100]]);
	await page.keyboard.up('Shift');
	const after = await h.wait_idle(page);
	const pixel = await read(page);
	for (const x of [150, 175, 200]) expect_copied(pixel, original, x, 100, 90, 50);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});

test('clone: aligned strokes keep distance to source', async ({ page }) => {
	const { report, original, at } = await setup_clone(page, [60, 50]);
	await drag(page, [[150, 60], [150, 60]]);
	await drag(page, [[200, 60], [200, 60]]);
	var pixel = await read(page);
	expect_copied(pixel, original, 150, 60, 90, 10);
	expect_copied(pixel, original, 200, 60, 140, 10);

	await activate(page, 'clone', { aligned: true });
	await page.mouse.click(...at([60, 120]), { button: 'right' });
	await drag(page, [[150, 150], [150, 150]]);
	await drag(page, [[200, 160], [200, 160]]);
	pixel = await read(page);
	expect_copied(pixel, original, 150, 150, 90, 30);
	expect_copied(pixel, original, 200, 160, 90, 30);

	//new source starts new distance
	await page.mouse.click(...at([30, 30]), { button: 'right' });
	await drag(page, [[250, 100], [250, 100]]);
	expect_copied(await read(page), original, 250, 100, 220, 70);
	await finish(page, report);
});

test('clone: source mark is shown and follows stroke', async ({ page }) => {
	const { report, at } = await setup_clone(page, [60, 50]);
	const marks = () => page.evaluate(async () => {
		var tool = window.Layers.Base_gui.GUI_tools.tools_modules.clone.object;
		var list = [];
		tool.draw_source_mark = function (ctx, x, y) {
			list.push([Math.round(x), Math.round(y)]);
			Object.getPrototypeOf(Object.getPrototypeOf(tool)).draw_source_mark.call(tool, ctx, x, y);
		};
		window.AppConfig.need_render = true;
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		delete tool.draw_source_mark;
		return list.pop();
	});
	const near = (mark, x, y) => {
		expect(Math.abs(mark[0] - x)).toBeLessThanOrEqual(1);
		expect(Math.abs(mark[1] - y)).toBeLessThanOrEqual(1);
	};
	near(await marks(), 60, 50);
	const with_mark = await read_screen(page);
	await drag(page, [[150, 100], [180, 110]], { up: false });
	near(await marks(), 90, 60);
	await page.mouse.up();
	near(await marks(), 60, 50);
	await activate(page, 'clone', { aligned: true });
	await page.mouse.move(...at([200, 120]));
	near(await marks(), 110, 70);
	await activate(page, 'brush');
	expect(max_difference(await read_screen(page), with_mark), 'mark is drawn on screen').toBeGreaterThan(50);
	await finish(page, report);
});

test('clone: long press chooses source without painting, right click during stroke is ignored', async ({ page }) => {
	const { report, original, at, before } = await setup_clone(page, [60, 50]);
	const session = await page.context().newCDPSession(page);
	const [x, y] = at([200, 120]);
	await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
	await page.waitForTimeout(2300);
	await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	const after = await h.wait_idle(page);
	expect(after.document).toEqual(before.document);
	expect(after.history).toBe(before.history);
	const source = await get_clone(page, 'clone_coords');
	expect(Math.abs(source.x - 200)).toBeLessThanOrEqual(1);
	expect(Math.abs(source.y - 120)).toBeLessThanOrEqual(1);
	expect(await page.locator('.notification_success').count(), 'one message for each source').toBe(2);

	//mouse: waiting before stroke does not cancel it
	await page.mouse.click(...at([60, 50]), { button: 'right' });
	const old_source = await get_clone(page, 'clone_coords');
	await page.mouse.move(...at([150, 100]));
	await page.mouse.down();
	await page.waitForTimeout(2300);
	await page.mouse.move(...at([180, 100]), { steps: 3 });
	await page.mouse.down({ button: 'right' });
	await page.mouse.up({ button: 'right' });
	await page.mouse.move(...at([210, 100]), { steps: 3 });
	await page.mouse.up();
	expect((await h.wait_idle(page)).history - before.history).toBe(1);
	expect(await get_clone(page, 'clone_coords')).toEqual(old_source);
	const pixel = await read(page);
	for (const px of [150, 180, 210]) expect_copied(pixel, original, px, 100, 90, 50);
	expect(await get_clone(page, 'copy'), 'source image is released').toBe(null);
	expect(await page.evaluate(() =>
		typeof window.Layers.Base_gui.GUI_tools.tools_modules.clone.object.get_params_hash())).toBe('string');
	await finish(page, report);
});

test('clone: previous layer is copied as it looks', async ({ page }) => {
	const report = await setup(page, TEXTURE);
	const original = await read(page);
	const before = await page.evaluate(async () => {
		var make = (color) => {
			var canvas = document.createElement('canvas');
			canvas.width = 300;
			canvas.height = 200;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.fillRect(0, 0, 300, 200);
			return canvas;
		};
		await window.Layers.insert({ name: 'Red', type: 'image', data: make('#ff0000') });
		await window.Layers.insert({ name: 'Empty' });
		return window.State.action_history_index;
	});
	await activate(page, 'clone', { size: 20, hardness: 100, source_layer: 'Previous' });
	const at = await get_position(page);
	const history = (await h.wait_idle(page)).history;
	expect(history).toBeGreaterThanOrEqual(before);

	//choosing source does not change document, locked layer is not changed
	await page.mouse.click(...at([60, 50]), { button: 'right' });
	expect((await h.wait_idle(page)).history).toBe(history);
	const set_red = (values) => page.evaluate((values) => {
		var layer = window.AppConfig.layers.find((item) => item.name == 'Red');
		if (values.mask) {
			//left half is visible
			values.mask = document.createElement('canvas');
			values.mask.width = 300;
			values.mask.height = 200;
			values.mask.getContext('2d').fillRect(0, 0, 60, 200);
		}
		Object.assign(layer, values);
		window.Layers.invalidate_render_cache();
	}, values);
	const top = () => read(page, true);

	await drag(page, [[150, 30], [150, 30]]);
	expect((await top())(150, 30)).toEqual([255, 0, 0, 255]);
	await set_red({ opacity: 50 });
	await drag(page, [[200, 30], [200, 30]]);
	const alpha = (await top())(200, 30)[3];
	expect(alpha).toBeGreaterThan(125);
	expect(alpha).toBeLessThan(130);
	await set_red({ opacity: 100, mask: true });
	await drag(page, [[150, 80], [150, 80]]);
	expect((await top())(146, 80)).toEqual([255, 0, 0, 255]);
	expect((await top())(154, 80)[3], 'hidden by mask').toBe(0);
	await set_red({ visible: false });
	await drag(page, [[200, 80], [200, 80]]);
	expect_copied(await top(), original, 200, 80, 140, 30);

	//group
	await set_red({ visible: true, mask: null });
	await page.evaluate(async () => {
		var config = window.AppConfig;
		var top_id = config.layer.id;
		await window.Layers.insert({ name: 'Group', type: 'group' });
		var group = config.layer;
		var red = config.layers.find((item) => item.name == 'Red');
		group.order = red.order;
		red.parent_id = group.id;
		group.parent_id = null;
		config.layer = config.layers.find((item) => item.id == top_id);
		window.Layers.invalidate_render_cache();
	});
	expect(await page.evaluate(() => window.Layers.find_previous(window.AppConfig.layer.id).type)).toBe('group');
	await drag(page, [[250, 80], [250, 80]]);
	expect((await top())(250, 80)).toEqual([255, 0, 0, 255]);
	await finish(page, report);
});

test('clone: locked empty layer shows one error', async ({ page }) => {
	await setup(page, TEXTURE);
	await page.evaluate(async () => {
		await window.Layers.insert({ name: 'Empty' });
		window.AppConfig.layer.locked = true;
	});
	await activate(page, 'clone', { source_layer: 'Previous' });
	const at = await get_position(page);
	await page.mouse.click(...at([60, 50]), { button: 'right' });
	const before = await h.wait_idle(page);
	const after = await drag(page, [[150, 100], [150, 100]]);
	expect(after.document).toEqual(before.document);
	expect(await h.get_alert_errors(page)).toEqual(['Layer is locked.']);
});

test('moving canvas with space does not paint', async ({ page }) => {
	const report = await setup(page);
	const before = await activate(page, 'brush', { size: 10 });
	await page.locator('#canvas_minipaint').hover();
	await page.keyboard.down('Space');
	await drag(page, [[50, 50], [150, 100]], { up: false });
	expect(await page.evaluate(() => window.AppConfig.mouse.is_drag)).toBeFalsy();
	await page.mouse.up();
	await page.keyboard.up('Space');
	const after = await h.wait_idle(page);
	expect(after.document).toEqual(before.document);
	await finish(page, report);
});

test('right button does not paint, stroke ends when pointer is canceled', async ({ page }) => {
	const report = await setup(page);
	const before = await activate(page, 'brush', { size: 10 });
	const right = await drag(page, [[50, 50], [150, 100]], { options: { button: 'right' } });
	expect(right.document).toEqual(before.document);

	await drag(page, [[50, 50], [150, 50]], { up: false });
	await page.evaluate(() => {
		document.getElementById('canvas_minipaint').dispatchEvent(new PointerEvent('pointercancel',
			{ pointerId: 1, isPrimary: true, pointerType: 'mouse', bubbles: true }));
	});
	const at = await get_position(page);
	await page.mouse.move(...at([150, 180]));
	await page.mouse.up();
	const after = await h.wait_idle(page);
	const pixel = await read(page);
	expect(pixel(100, 50)[0]).toBe(0);
	expect(pixel(150, 150)[0]).toBe(255);
	expect(after.history - before.history).toBe(1);
	await h.check_undo_redo(page, before, after);
	await finish(page, report);
});
