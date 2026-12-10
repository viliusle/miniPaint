/*
 * Effects that run in workers (libs/filters/filters.js), split into strips: result saved to layer must be
 * exactly the same as running the filter on main thread in one piece (module's change(), used by preview).
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//module -> [method, params]. Params are chosen so that strips need overlap rows / alignment.
const EFFECTS = {
	'effects/sharpen': ['save', { param1: 3 }],
	'effects/box_blur': ['save', { param1: 4, param2: 6, param3: 3 }],
	'effects/dither': ['save', { param1: 4 }],
	'effects/enrich': ['save', {}],
	'effects/oil': ['save', { param1: 3, param2: 16 }],
	'effects/mosaic': ['save', { size: 7 }],
	'effects/edge': ['edge', null],
	'effects/emboss': ['emboss', null],
	'effects/solarize': ['solarize', null],
};

for (const [module_name, [method, params]] of Object.entries(EFFECTS)) {
	test(module_name + ' in workers equals main thread', async ({ page }) => {
		const report = await h.open_app(page);
		const result = await page.evaluate(async ({ module_name, method, params }) => {
			var width = 257, height = 331;

			//noisy image with gradients and partly transparent pixels
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			var ctx = canvas.getContext('2d');
			var image = ctx.createImageData(width, height);
			var seed = 12345;
			function random() {
				seed = (seed * 1103515245 + 12345) & 0x7fffffff;
				return seed / 0x7fffffff;
			}
			for (var y = 0; y < height; y++) {
				for (var x = 0; x < width; x++) {
					var i = (y * width + x) * 4;
					image.data[i] = (x * 255 / width + random() * 60) | 0;
					image.data[i + 1] = (y * 255 / height + random() * 60) | 0;
					image.data[i + 2] = ((x + y) % 64 < 32 ? 220 : 30) + random() * 30;
					image.data[i + 3] = x < 40 ? 128 : 255;
				}
			}
			ctx.putImageData(image, 0, 0);
			await window.Layers.insert({ name: 'Filter test', type: 'image', data: canvas });

			var module = window.Layers.Base_gui.modules[module_name];
			var layer = window.AppConfig.layer;

			function read_back(image_data) {
				//same canvas round trip (premultiplied alpha) as layer pixels
				var c = document.createElement('canvas');
				c.width = image_data.width;
				c.height = image_data.height;
				c.getContext('2d').putImageData(image_data, 0, 0);
				return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
			}

			var source = window.Layers.convert_layer_to_canvas(layer.id, true);
			var source_data = source.getContext('2d').getImageData(0, 0, width, height);
			var expected = read_back(module.change(source_data, params));

			var history_before = window.State.action_history.length;
			await module[method](params);

			var actual_canvas = window.Layers.convert_layer_to_canvas(layer.id, true);
			var actual = Array.from(actual_canvas.getContext('2d').getImageData(0, 0, width, height).data);
			var differences = 0, first = -1;
			for (var k = 0; k < expected.length; k++) {
				if (expected[k] !== actual[k]) {
					differences++;
					if (first < 0) first = k;
				}
			}
			return {
				differences: differences,
				first_row: first < 0 ? null : Math.floor(first / 4 / width),
				history_added: window.State.action_history.length - history_before,
				background_tasks: window.AppConfig.background_tasks,
				cores: navigator.hardwareConcurrency,
			};
		}, { module_name, method, params });

		expect(result.cores, 'test needs more than 1 core to split image into strips').toBeGreaterThan(1);
		expect(result.differences, 'different bytes, first at row ' + result.first_row).toBe(0);
		expect(result.history_added).toBe(1);
		expect(result.background_tasks).toBe(0);
		expect(report.errors, 'JS errors').toEqual([]);
	});
}
