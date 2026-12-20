/*
 * Performance benchmark (production build). Prints a table and saves results to tests/bench/.results/,
 * and compares with the previous run, so effect of core changes can be measured.
 */
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESULTS_DIR = path.join(__dirname, '.results');
const BUILD_DIR = path.join(__dirname, '.build');
const LOAD_RUNS = 3;

const results = {};

function median(values) {
	var sorted = values.slice().sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
}

async function open(page) {
	var start = Date.now();
	await page.goto('/');
	await page.waitForFunction(() => window.Layers && window.State
		&& Object.keys(window.Layers.Base_gui.modules || {}).length > 0
		&& window.AppConfig.need_render === false);
	return Date.now() - start;
}

/**
 * creates image layer in page, returns ms
 */
async function insert_image(page, width, height, seed) {
	return page.evaluate(async ({ width, height, seed }) => {
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d');
		var gradient = ctx.createLinearGradient(0, 0, width, height);
		gradient.addColorStop(0, 'hsl(' + (seed * 40) + ', 80%, 50%)');
		gradient.addColorStop(1, 'hsl(' + (seed * 40 + 180) + ', 80%, 50%)');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, width, height);
		for (var i = 0; i < 200; i++) {
			ctx.fillStyle = 'hsla(' + ((i * 37 + seed * 11) % 360) + ', 70%, 50%, 0.5)';
			ctx.fillRect((i * 997) % width, (i * 613) % height, width / 10, height / 10);
		}
		var data = canvas.toDataURL();

		var start = performance.now();
		await window.Layers.insert({ name: 'Bench ' + seed, type: 'image', data: data });
		var layer = window.AppConfig.layer;
		if (layer.link && layer.link.complete === false) {
			await new Promise((resolve) => layer.link.addEventListener('load', resolve, { once: true }));
		}
		return performance.now() - start;
	}, { width, height, seed });
}

/**
 * forces garbage collection, so heap size shows retained memory, not garbage waiting for collection
 */
async function collect_garbage(page) {
	var session = await page.context().newCDPSession(page);
	await session.send('HeapProfiler.collectGarbage');
	await session.detach();
}

/**
 * draws brush stroke, measures frame intervals and time spent in render() (with GPU flush)
 */
async function measure_brush(page, name) {
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('brush'));
	//let pending renders (e.g. new filters) finish, so only the stroke is measured
	await page.evaluate(async () => {
		var frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		do {
			await frame();
		} while (window.AppConfig.need_render === true);
		await frame();
	});
	await page.evaluate(() => {
		window.__frames = [];
		window.__renders = [];
		window.__frames_stop = false;
		var last = performance.now();
		(function loop(now) {
			window.__frames.push(now - last);
			last = now;
			if (window.__frames_stop !== true) requestAnimationFrame(loop);
		})(last);

		var layers = window.Layers;
		var original = layers.render;
		layers.render = function (force) {
			if (force !== true || window.AppConfig.need_render !== true || window.__frames_stop === true) {
				return original.call(layers, force);
			}
			var start = performance.now();
			original.call(layers, force);
			layers.ctx.getImageData(0, 0, 1, 1); //force flush
			window.__renders.push(performance.now() - start);
		};
	});
	var box = await page.locator('#canvas_minipaint').boundingBox();
	await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
	await page.mouse.down();
	for (var j = 0; j < 60; j++) {
		await page.mouse.move(box.x + box.width * (0.2 + j * 0.01), box.y + box.height * (0.2 + Math.sin(j / 5) * 0.1 + 0.1));
	}
	await page.mouse.up();
	var data = await page.evaluate(() => {
		window.__frames_stop = true;
		return { frames: window.__frames.slice(1), renders: window.__renders };
	});
	//make sure stroke was really drawn
	expect(await page.evaluate(() => window.AppConfig.layer.type)).toBe('brush');
	results[name + ' frame ms (median)'] = Math.round(median(data.frames) * 10) / 10;
	results[name + ' frame ms (max)'] = Math.round(Math.max(...data.frames));
	results[name + ' render ms (median)'] = Math.round(median(data.renders) * 10) / 10;
}

test.describe.configure({ mode: 'serial' });

test('bundle size', async () => {
	var bundle = fs.readFileSync(path.join(BUILD_DIR, 'bundle.js'));
	results['bundle.js KB'] = Math.round(bundle.length / 1024);
	results['bundle.js gzip KB'] = Math.round(zlib.gzipSync(bundle).length / 1024);
});

test('cold load', async ({ browser }) => {
	var times = [];
	var heap = 0;
	for (var i = 0; i < LOAD_RUNS; i++) {
		var context = await browser.newContext();
		var page = await context.newPage();
		times.push(await open(page));
		await collect_garbage(page);
		heap = await page.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : 0);
		await context.close();
	}
	results['load to ready ms (median)'] = median(times);
	results['JS heap after load MB'] = Math.round(heap / 1024 / 1024);
});

test('large image (24 MP)', async ({ page }) => {
	await open(page);
	results['insert 6000x4000 ms'] = Math.round(await insert_image(page, 6000, 4000, 1));

	//pixel effect: convert layer to canvas -> filter -> Update_layer_image_action (undo storage)
	var sharpen = await page.evaluate(async () => {
		//longest time main thread did not respond (UI frozen) while effect was running
		var running = true, max_gap = 0, last = performance.now();
		(function tick() {
			var now = performance.now();
			max_gap = Math.max(max_gap, now - last);
			last = now;
			if (running)
				setTimeout(tick, 0);
		})();

		var start = performance.now();
		await window.Layers.Base_gui.modules['effects/sharpen'].save({ param1: 3 });
		var layer = window.AppConfig.layer;
		if (layer.link && layer.link.complete === false) {
			await new Promise((resolve) => layer.link.addEventListener('load', resolve, { once: true }));
		}
		var total = performance.now() - start;
		running = false;
		max_gap = Math.max(max_gap, performance.now() - last);
		return { total: total, max_gap: max_gap };
	});
	results['sharpen 24 MP ms'] = Math.round(sharpen.total);
	results['sharpen 24 MP longest UI freeze ms'] = Math.round(sharpen.max_gap);

	results['undo 24 MP ms'] = Math.round(await page.evaluate(async () => {
		var start = performance.now();
		await window.State.undo_action();
		var layer = window.AppConfig.layer;
		if (layer.link && layer.link.complete === false) {
			await new Promise((resolve) => layer.link.addEventListener('load', resolve, { once: true }));
		}
		return performance.now() - start;
	}));

	await collect_garbage(page);
	results['JS heap 24 MP MB'] = await page.evaluate(() => Math.round((performance.memory ? performance.memory.usedJSHeapSize : 0) / 1024 / 1024));
});

test('many layers (10 x 3000x2000)', async ({ page }) => {
	await open(page);
	for (var i = 0; i < 10; i++) {
		await insert_image(page, 3000, 2000, i);
	}

	//full composite of all layers, as done on every render
	results['composite 10 layers ms'] = Math.round(await page.evaluate(() => {
		var config = window.AppConfig;
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d');
		var times = [];
		for (var i = 0; i < 5; i++) {
			var start = performance.now();
			window.Layers.convert_layers_to_canvas(ctx, null, false);
			ctx.getImageData(0, 0, 1, 1); //force flush
			times.push(performance.now() - start);
		}
		times.sort((a, b) => a - b);
		return times[2];
	}));

	await measure_brush(page, 'brush');
});

test('open 10 photos at once (4000x2252 JPEG), move one', async ({ page }) => {
	await open(page);
	results['open 10 photos ms'] = Math.round(await page.evaluate(async () => {
		var config = window.AppConfig;
		var frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		var items = [];
		for (var seed = 0; seed < 10; seed++) {
			var canvas = document.createElement('canvas');
			canvas.width = 4000;
			canvas.height = 2252;
			var ctx = canvas.getContext('2d');
			var gradient = ctx.createLinearGradient(0, 0, 4000, 2252);
			gradient.addColorStop(0, 'hsl(' + (seed * 36) + ', 80%, 50%)');
			gradient.addColorStop(1, 'hsl(' + (seed * 36 + 180) + ', 80%, 50%)');
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, 4000, 2252);
			for (var i = 0; i < 300; i++) {
				ctx.fillStyle = 'hsla(' + ((i * 37 + seed * 11) % 360) + ', 70%, 50%, 0.4)';
				ctx.beginPath();
				ctx.arc((i * 997) % 4000, (i * 613) % 2252, 40 + i % 150, 0, 7);
				ctx.fill();
			}
			var blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
			items.push({ file: new File([blob], 'photo' + seed + '.jpg', { type: 'image/jpeg' }) });
		}
		var start = performance.now();
		await window.Layers.Base_gui.modules['file/open'].open_files(items);
		do {
			await frame();
		} while (config.need_render === true);
		return performance.now() - start;
	}));

	//drag top photo with select tool
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	await page.evaluate(() => {
		window.__frames = [];
		window.__frames_stop = false;
		var last = performance.now();
		(function loop(now) {
			window.__frames.push(now - last);
			last = now;
			if (window.__frames_stop !== true) requestAnimationFrame(loop);
		})(last);
	});
	var box = await page.locator('#canvas_minipaint').boundingBox();
	var x = box.x + box.width / 2, y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	for (var j = 0; j < 40; j++) {
		await page.mouse.move(x + j * 5, y + Math.sin(j / 5) * 30, { steps: 4 });
	}
	await page.mouse.up();
	var frames = await page.evaluate(() => {
		window.__frames_stop = true;
		return window.__frames.slice(1);
	});
	expect(await page.evaluate(() => window.AppConfig.layer.x)).not.toBe(0);
	results['move photo frame ms (median)'] = Math.round(median(frames) * 10) / 10;
	results['move photo frame ms (max)'] = Math.round(Math.max(...frames));
});

test('layers with live filters (10 x 3000x2000, blur)', async ({ page }) => {
	await open(page);
	for (var i = 0; i < 10; i++) {
		await insert_image(page, 3000, 2000, i);
		await page.evaluate(() => window.Layers.add_filter(window.AppConfig.layer.id, 'blur', { value: 2 }));
	}
	await measure_brush(page, 'brush with filters');

	//all layers are moved, so layer cache can not be used
	results['move 10 layers with filters render ms (median)'] = Math.round(await page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
		await layers.select(config.layers.filter((layer) => layer.type == 'image').pop().id);
		do {
			await frame();
		} while (config.need_render === true);
		var ctx = layers.ctx;
		var times = [];
		config.mouse.is_drag = true;
		for (var i = 0; i < 40; i++) {
			config.layers.filter((layer) => layer.type == 'image').forEach((layer) => layer.x += 2);
			config.need_render = true;
			var before = times.length;
			var original = layers.render_main;
			layers.render_main = function (...args) {
				var start = performance.now();
				original.apply(layers, args);
				ctx.getImageData(0, 0, 1, 1); //force flush
				times.push(performance.now() - start);
			};
			while (times.length == before) await frame();
			layers.render_main = original;
		}
		config.mouse.is_drag = false;
		times.sort((a, b) => a - b);
		return times[Math.floor(times.length / 2)];
	}) * 10) / 10;
});

test.afterAll(async () => {
	fs.mkdirSync(RESULTS_DIR, { recursive: true });
	var latest_file = path.join(RESULTS_DIR, 'latest.json');
	var previous = fs.existsSync(latest_file) ? JSON.parse(fs.readFileSync(latest_file, 'utf8')) : null;

	var rows = Object.keys(results).map((key) => {
		var row = { metric: key, value: results[key] };
		if (previous && previous.results[key] !== undefined) {
			row.previous = previous.results[key];
			row.change = previous.results[key] ? Math.round((results[key] / previous.results[key] - 1) * 100) + '%' : '';
		}
		return row;
	});
	console.table(rows);

	var run = { date: new Date().toISOString(), results: results };
	fs.writeFileSync(latest_file, JSON.stringify(run, null, '\t'));
	fs.writeFileSync(path.join(RESULTS_DIR, run.date.replace(/[:.]/g, '-') + '.json'), JSON.stringify(run, null, '\t'));
});
