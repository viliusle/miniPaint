/*
 * Layers clipped to layer below: result must be the same as one layer that has pixels of all of them, with opacity,
 * composition and shadow of the bottom one.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const SHADOW = [{ id: 1, name: 'shadow', params: { x: 15, y: 15, value: 4, color: '#000000' } }];

//settings: [bottom layer, first clipped layer, second clipped layer]
const CASES = {
	'normal': [{}, {}, {}],
	'opacity': [{ opacity: 50 }, {}, {}],
	'multiply': [{ composition: 'multiply' }, {}, {}],
	'multiply with opacity': [{ composition: 'multiply', opacity: 60 }, { opacity: 40 }, { opacity: 70 }],
	'shadow': [{ filters: SHADOW }, {}, {}],
	'shadow with opacity': [{ filters: SHADOW, opacity: 50 }, {}, {}],
	'top one is hidden': [{ opacity: 50 }, {}, { visible: false }],
	'bottom one is hidden': [{ visible: false }, {}, {}],
};

test('clipped layers follow the layer below them', async ({ page }) => {
	const report = await h.open_app(page);
	const result = await page.evaluate(async (cases) => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var make = (draw) => {
			var canvas = document.createElement('canvas');
			canvas.width = 300;
			canvas.height = 200;
			draw(canvas.getContext('2d'));
			return canvas;
		};
		//bottom layer has smooth edges, part of it is outside of document
		var base = make((ctx) => {
			ctx.fillStyle = '#ff8000';
			ctx.arc(90, 100, 80, 0, Math.PI * 2);
			ctx.fill();
		});
		var clipped = [['#ffff00', 90, 0], ['#0000ff', 0, 110]].map(([color, x, y]) => make((ctx) => {
			ctx.fillStyle = color;
			ctx.fillRect(x, y, 300, 200);
		}));
		var background = make((ctx) => {
			ctx.fillStyle = '#00c8ff';
			ctx.fillRect(0, 0, 220, 200);
		});

		var open = async (list) => {
			await window.FileOpen.load_document({
				info: { width: 300, height: 200, layer_active: 1 },
				layers: list.map(({ canvas, ...settings }, i) => ({
					id: i + 1, order: i + 1, parent_id: 0, name: 'Layer ' + i, type: 'image', visible: true, opacity: 100,
					composition: 'source-over', filters: [], styles: null, rotate: 0,
					x: 0, y: 0, width: 300, height: 200, width_original: 300, height_original: 200, ...settings,
				})),
				data: list.map(({ canvas }, i) => ({ id: i + 1, data: canvas })),
			}, 'test', 'Test');
			//saved image
			var ctx = make(() => {}).getContext('2d');
			layers.convert_layers_to_canvas(ctx, null, false);
			//screen
			config.need_render = true;
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			return [ctx, layers.ctx].map((ctx) => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data);
		};
		var get_difference = (a, b) => a.reduce((max, value, i) => Math.max(max, Math.abs(value - b[i])), 0);

		var result = {};
		for (var name in cases) {
			var [bottom, ...others] = cases[name];
			var images = await open([
				{ canvas: background },
				{ canvas: base, x: -30, ...bottom },
				...others.map((settings, i) => ({ canvas: clipped[i], x: -30, clipped: true, ...settings })),
			]);
			var merged = make((ctx) => {
				ctx.drawImage(base, 0, 0);
				ctx.globalCompositeOperation = 'source-atop';
				others.forEach((settings, i) => {
					ctx.globalAlpha = settings.visible === false ? 0 : (settings.opacity || 100) / 100;
					ctx.drawImage(clipped[i], 0, 0);
				});
			});
			var expected = await open([{ canvas: background }, { canvas: merged, x: -30, ...bottom }]);
			result[name] = images.map((image, i) => get_difference(image, expected[i]));
		}
		return result;
	}, CASES);

	for (const name in CASES) {
		const [saved, screen] = result[name];
		expect.soft(saved, name + ', saved image').toBeLessThanOrEqual(3);
		expect.soft(screen, name + ', screen').toBeLessThanOrEqual(3);
	}
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

/**
 * opens document with bottom layer (red, left half) and 2 layers clipped to it: green (top half), blue (bottom half).
 * Adds helpers: __frame() renders main canvas, __pixels(ctx) returns colors of 4 corners.
 */
async function open_clip_group(page) {
	await page.evaluate(async () => {
		var make = (color, x, y, width, height) => {
			var canvas = document.createElement('canvas');
			canvas.width = 300;
			canvas.height = 200;
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = color;
			ctx.fillRect(x, y, width, height);
			return canvas;
		};
		var images = [make('#ff0000', 0, 0, 150, 200), make('#00ff00', 0, 0, 300, 100), make('#0000ff', 0, 100, 300, 100)];
		await window.FileOpen.load_document({
			info: { width: 300, height: 200, layer_active: 3 },
			layers: images.map((canvas, i) => ({
				id: i + 1, order: i + 1, parent_id: 0, name: 'Layer ' + i, type: 'image', visible: true, opacity: 100,
				composition: 'source-over', clipped: i > 0, filters: [], styles: null, rotate: 0,
				x: 0, y: 0, width: 300, height: 200, width_original: 300, height_original: 200,
			})),
			data: images.map((canvas, i) => ({ id: i + 1, data: canvas })),
		}, 'test', 'Test');

		window.__frame = async () => {
			window.AppConfig.need_render = true;
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		};
		window.__pixels = (ctx) => {
			var { width, height } = ctx.canvas;
			return [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([x, y]) => {
				var [r, g, b, a] = ctx.getImageData(Math.floor(width * x), Math.floor(height * y), 1, 1).data;
				return a == 0 ? '-' : r > 200 ? 'red' : g > 200 ? 'green' : b > 200 ? 'blue' : 'other';
			}).join(' ');
		};
	});
}

test('clipped layers are shown as frames of GIF and animation', async ({ page }) => {
	const report = await h.open_app(page);
	await open_clip_group(page);
	const result = await page.evaluate(async () => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var gif_frames = () => config.layers.map((layer) => {
			var canvas = document.createElement('canvas');
			canvas.width = 300;
			canvas.height = 200;
			var ctx = canvas.getContext('2d', { willReadFrequently: true });
			layers.convert_layers_to_canvas(ctx, layer.id, false);
			return window.__pixels(ctx);
		});
		var result = { gif: gif_frames() };
		config.layers[0].visible = false;
		result.gif_hidden = gif_frames();
		config.layers[0].visible = true;

		var animation = layers.Base_gui.GUI_tools.tools_modules.animation.object;
		//ticks are called here, without waiting for the timer
		animation.start(1000000);
		result.animation = [];
		for (var i = 0; i < 3; i++) {
			animation.play(animation);
			await window.__frame();
			result.animation.push(window.__pixels(layers.ctx));
		}
		animation.stop();
		await window.__frame();
		result.stopped = window.__pixels(layers.ctx);
		return result;
	});
	const frames = ['red - red -', 'green green - -', '- - blue blue'];
	expect(result.gif).toEqual(frames);
	expect(result.gif_hidden).toEqual(['- - - -', ...frames.slice(1)]);
	expect(result.animation).toEqual(frames);
	expect(result.stopped).toBe('green - blue -');
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('shadow and mask of layer with clipped layers are cached', async ({ page }) => {
	const report = await h.open_app(page);
	await open_clip_group(page);
	const result = await page.evaluate(async (shadow) => {
		var layers = window.Layers;
		var config = window.AppConfig;
		var layer = config.layers[0];
		var mask = document.createElement('canvas');
		mask.width = 300;
		mask.height = 200;
		mask.getContext('2d').fillRect(0, 0, 100, 200);
		layer.mask = mask;
		layer.mask_enabled = true;
		layer.filters = shadow;
		//only main canvas
		layers.render_preview = () => {};

		//shadow is drawn by effect module, count its calls
		var module = layers.filter_renderer.get_filter_modules('shadow')[0];
		var render_pre = module.render_pre;
		var count = 0;
		module.render_pre = function () {
			count++;
			return render_pre.apply(this, arguments);
		};
		var runs = [];
		var frame = async () => {
			count = 0;
			await window.__frame();
			runs.push(count);
		};
		await frame();
		var masked = layer._mask_render?.canvas;
		await frame();
		config.layers[1].opacity = 50;
		await frame();
		await frame();
		module.render_pre = render_pre;
		return { runs, mask_cached: masked != null && layer._mask_render.canvas === masked };
	}, SHADOW);
	expect(result.runs).toEqual([1, 0, 1, 0]);
	expect(result.mask_cached).toBe(true);
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('files of older versions: clipping was composition of layer', async ({ page }) => {
	const report = await h.open_app(page);
	await open_clip_group(page);
	const result = await page.evaluate(async () => {
		var json = JSON.parse(window.FileSave.export_as_json());
		var saved = json.layers.map((layer) => [layer.clipped, layer.composition]);
		for (var layer of json.layers) {
			if (layer.clipped) layer.composition = 'source-atop';
			delete layer.clipped;
		}
		await window.FileOpen.load_json(json);
		await window.__frame();
		return { saved, opened: window.AppConfig.layers.map((layer) => [layer.clipped, layer.composition]), pixels: window.__pixels(window.Layers.ctx) };
	});
	const expected = [[false, 'source-over'], [true, 'source-over'], [true, 'source-over']];
	expect(result.saved).toEqual(expected);
	expect(result.opened).toEqual(expected);
	expect(result.pixels).toBe('green - blue -');
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});

test('merge of clipped layers looks the same', async ({ page }) => {
	const report = await h.open_app(page);
	await open_clip_group(page);
	//ids of selected layers: clipped with clipped, clipped with its base, all; [result is clipped, count of layers]
	const cases = [[[3], true, 2], [[2], false, 2], [[3, 2], true, 2], [[3, 2, 1], false, 1]];
	for (const [ids, clipped, count] of cases) {
		const result = await page.evaluate(async (ids) => {
			window.AppConfig.layers.find((layer) => layer.id == 3).composition = 'screen';
			await window.Layers.select(ids[0]);
			window.Layers.set_extra_selection(ids);
			await window.__frame();
			var before = window.__pixels(window.Layers.ctx);
			window.Layers.Base_gui.modules['layer/merge'].merge();
			await new Promise((resolve) => setTimeout(resolve, 300));
			await window.__frame();
			var merged = window.AppConfig.layers.find((layer) => layer.name.endsWith('merged'));
			var result = { before, after: window.__pixels(window.Layers.ctx), clipped: merged.clipped, count: window.AppConfig.layers.length };
			await window.State.undo_action();
			return result;
		}, ids);
		await h.wait_idle(page);
		expect.soft(result.count, String(ids)).toBe(count);
		expect.soft(result.clipped, String(ids)).toBe(clipped);
		if (ids.length != 2 && ids[0] != 3) {
			expect.soft(result.after, String(ids)).toBe(result.before);
		}
		//outside of bottom layer nothing is visible
		expect.soft(result.after.split(' ')[1], String(ids)).toBe('-');
	}
	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});
