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
				...others.map((settings, i) => ({ canvas: clipped[i], x: -30, composition: 'source-atop', ...settings })),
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
