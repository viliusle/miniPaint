/*
 * Effects process only selected part of layer, or without selection whole layer, also outside of document
 * (libs/filters/effect-area.js). Result in selection must be the same as when whole layer is processed (gradients, centers and
 * sizes belong to whole layer, neighbour pixels are used), and other pixels must not change.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const LAYER = { width: 500, height: 400 };
//place of layer in document, which is smaller than layer
const PLACE = { x: -170, y: -90 };
const DOCUMENT = { width: 200, height: 150 };
const WHOLE = { x: 0, y: 0, ...LAYER };
const SELECTED = { x: 190, y: 110, width: 90, height: 70 }; //layer pixels

//module -> [method, params, options]. max: biggest allowed difference of color, average: of all colors.
const NOISE = { max: 60, average: 2.5 }; //blur starts at random offset that depends on pixel position
const CSS = { max: 2, css: true };
const EFFECTS = {
	'effects/black_and_white': ['save', { level: 120, dithering: false }],
	'effects/blueprint': ['blueprint', null],
	'effects/denoise': ['save', { param1: 20 }],
	'effects/dot_screen': ['save', { size: 3 }, { max: 12 }],
	'effects/edge': ['edge', null],
	'effects/emboss': ['emboss', null],
	'effects/heatmap': ['heatmap', null],
	'effects/mosaic': ['save', { size: 7 }],
	'effects/oil': ['save', { param1: 2, param2: 32 }],
	'effects/pencil': ['pencil', null],
	'effects/sharpen': ['save', { param1: 3 }],
	'effects/solarize': ['solarize', null],
	'effects/tilt_shift': ['save', { param1: 4, param2: 50, param3: 0, param4: 20, param5: 100, param6: 60, param7: 3, param8: 1 }, NOISE],
	'effects/vignette': ['save', { param1: 0.1, param2: 1 }],
	'effects/zoom_blur': ['save', { param1: 0.3, param2: 400, param3: 60 }, NOISE],
	'effects/unsharp_mask': ['save', { amount: 150, radius: 6 }, NOISE],
	'effects/lens_blur': ['save', { radius: 8, brightness: 50, angle: 10 }, NOISE],
	'effects/motion_blur': ['save', { angle: 30, distance: 40 }],
	'effects/swirl': ['save', { angle: 270, radius: 40, x: 45, y: 35 }],
	'effects/hexagonal_pixelate': ['save', { size: 12 }],
	'effects/gradient_map': ['save', { shadows: '#1d1a5c', highlights: '#ffc04d', reverse: false }],
	'tools/color_to_alpha': ['save', { color: '#40c080', transparency: 5, opacity: 90 }],
	'tools/replace_color': ['save', { target: '#40c080', replacement: '#ff0000', power: 40, alpha: 200, mode: 'Advanced' }],
	'effects/instagram/1977': ['1977', null],
	'effects/instagram/aden': ['aden', null, { max: 3 }],
	'effects/instagram/clarendon': ['clarendon', null],
	'effects/instagram/gingham': ['gingham', null],
	'effects/instagram/inkwell': ['inkwell', null],
	'effects/instagram/lofi': ['lofi', null],
	'effects/instagram/toaster': ['toaster', null],
	'effects/instagram/valencia': ['valencia', null],
	'effects/instagram/xpro2': ['xpro2', null],
	//css filters: pixels are changed only with selection, otherwise they are layer filters
	'effects/common/blur': ['blur', { value: 6 }, { max: 6, css: true }],
	'effects/common/shadow': ['shadow', { x: 15, y: -10, value: 4, color: '#000000' }, CSS],
	'effects/common/invert': ['invert', { value: 100 }, CSS],
	//result is random, or starts at corner of area: only other pixels are compared
	'effects/grains': ['save', { level: 30 }, { random: true }],
	'effects/scribble': ['save', { density: 40, chaos: 50, length: 200, line_width: 0.6, detail: 50, ink: '#111111', paper: '#ffffff', transparent: false, seed: 1 }, { random: true }],
	'effects/vintage': ['save', { level: 50 }, { random: true }],
	'image/vibrance': ['save', { level: 0.5 }],
};

/**
 * adds layer, then defines window.__test helpers
 */
async function prepare(page) {
	await page.evaluate(async (LAYER) => {
		var canvas = document.createElement('canvas');
		canvas.width = LAYER.width;
		canvas.height = LAYER.height;
		var ctx = canvas.getContext('2d');
		var gradient = ctx.createLinearGradient(0, 0, LAYER.width, LAYER.height);
		gradient.addColorStop(0, '#ff6020');
		gradient.addColorStop(0.5, '#40c080');
		gradient.addColorStop(1, '#3050ff');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, LAYER.width, LAYER.height);
		for (var i = 0; i < 300; i++) {
			ctx.fillStyle = ['#ffffff', '#202020', '#d0b040', '#8030a0'][i % 4];
			ctx.fillRect((i * 97) % LAYER.width, (i * 61) % LAYER.height, 5 + i % 9, 4 + i % 13);
		}
		//transparent hole, next to selection edge
		ctx.clearRect(250, 150, 60, 50);
		await window.Layers.insert({ name: 'Area test', type: 'image', data: canvas });

		window.__test = {
			place(x, y, width, height) {
				window.AppConfig.WIDTH = width;
				window.AppConfig.HEIGHT = height;
				window.AppConfig.layer.x = x;
				window.AppConfig.layer.y = y;
			},
			read() {
				var copy = document.createElement('canvas');
				copy.width = LAYER.width;
				copy.height = LAYER.height;
				var ctx = copy.getContext('2d', { willReadFrequently: true });
				ctx.drawImage(window.AppConfig.layer.link, 0, 0);
				return ctx.getImageData(0, 0, LAYER.width, LAYER.height).data;
			},
			//premultiplied differences inside of rect, and count of different pixels outside
			compare(a, b, outside, rect) {
				var result = { max: 0, average: 0, outside: 0, changed: 0 };
				for (var y = 0; y < LAYER.height; y++) {
					for (var x = 0; x < LAYER.width; x++) {
						var i = (y * LAYER.width + x) * 4;
						var inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
						for (var c = 0; c < 4; c++) {
							if (!inside) {
								if (b[i + c] != outside[i + c]) result.outside++;
								continue;
							}
							if (b[i + c] != outside[i + c]) result.changed++;
							var difference = c == 3 ? Math.abs(a[i + 3] - b[i + 3])
								: Math.abs(a[i + c] * a[i + 3] - b[i + c] * b[i + 3]) / 255;
							result.max = Math.max(result.max, difference);
							result.average += difference;
						}
					}
				}
				result.average /= rect.width * rect.height * 4;
				return result;
			},
		};
	}, LAYER);
	await h.wait_idle(page);
}

for (const [module_name, [method, params, options = {}]] of Object.entries(EFFECTS)) {
	test('area of effect: ' + module_name, async ({ page }) => {
		const report = await h.open_app(page);
		await prepare(page);
		const result = await page.evaluate(async ({ module_name, method, params, css, LAYER, PLACE, DOCUMENT, WHOLE, SELECTED }) => {
			var module = window.Layers.Base_gui.modules[module_name];
			var T = window.__test;
			var run = () => css ? module.apply_to_pixels(params, method) : module[method](params);
			var original = T.read();

			//whole layer is inside of document
			T.place(0, 0, LAYER.width, LAYER.height);
			await run();
			var reference = T.read();
			await window.State.undo_action();

			//part of layer is outside of document: it is changed too
			T.place(PLACE.x, PLACE.y, DOCUMENT.width, DOCUMENT.height);
			await run();
			var whole = T.compare(reference, T.read(), original, WHOLE);
			await window.State.undo_action();
			var undone = T.compare(original, T.read(), original, WHOLE);

			await window.Selection.select_rect(SELECTED.x + PLACE.x, SELECTED.y + PLACE.y, SELECTED.width, SELECTED.height);
			await run();
			var selected = T.compare(reference, T.read(), original, SELECTED);
			return { whole, undone, selected };
		}, { module_name, method, params, css: options.css, LAYER, PLACE, DOCUMENT, WHOLE, SELECTED });

		for (const name of ['whole', 'selected']) {
			expect(result[name].outside, name + ': changed outside of area').toBe(0);
			expect(result[name].changed, name + ': changed inside').toBeGreaterThan(0);
			if (!options.random) {
				expect(result[name].max, name + ': difference from whole layer').toBeLessThanOrEqual(options.max ?? 2);
				expect(result[name].average, name + ': average difference').toBeLessThanOrEqual(options.average ?? 0.5);
			}
		}
		expect([result.undone.max, result.undone.outside], 'undo').toEqual([0, 0]);
		expect(report.errors).toEqual([]);
	});
}

test('only needed pixels are given to effect', async ({ page }) => {
	const report = await h.open_app(page);
	await prepare(page);
	const sizes = await page.evaluate(async ({ PLACE, DOCUMENT, SELECTED }) => {
		var module = window.Layers.Base_gui.modules['effects/denoise'];
		var change = module.change;
		var sizes = [];
		module.change = function (canvas) {
			sizes.push([canvas.width, canvas.height]);
			return change.apply(this, arguments);
		};
		window.__test.place(PLACE.x, PLACE.y, DOCUMENT.width, DOCUMENT.height);
		await module.save({ param1: 20 });
		await window.Selection.select_rect(SELECTED.x + PLACE.x, SELECTED.y + PLACE.y, SELECTED.width, SELECTED.height);
		await module.save({ param1: 20 });
		return sizes;
	}, { PLACE, DOCUMENT, SELECTED });
	//whole layer, then selection with 8 pixels around it
	expect(sizes).toEqual([[500, 400], [106, 86]]);
	expect(report.errors).toEqual([]);
});
