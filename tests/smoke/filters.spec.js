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

//with selection only selected part is computed in workers, result inside selection must be the same.
//Not smaller: Chrome unpremultiplies small reads (getImageData, < ~4000 pixels) of semi transparent pixels differently by 1
//level, so strips must have at least 16 rows x 420 pixels.
const SELECTION = { x: 30, y: 150, width: 420, height: 64 };
//can not be split, so it starts at corner of selection
const STARTS_AT_SELECTION = ['effects/dither'];

for (const [module_name, [method, params]] of Object.entries(EFFECTS))
for (const selection of [null, SELECTION]) {
	test(module_name + ' in workers equals main thread' + (selection ? ', with selection' : ''), async ({ page }) => {
		const report = await h.open_app(page);
		const result = await page.evaluate(async ({ module_name, method, params, selection, starts_at_selection }) => {
			var width = 557, height = 331;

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
			var original = read_back(source_data);
			var expected;
			if (selection && starts_at_selection) {
				//read like the effect does: from canvas of selection size
				var part_canvas = document.createElement('canvas');
				part_canvas.width = selection.width;
				part_canvas.height = selection.height;
				var part_ctx = part_canvas.getContext('2d', { willReadFrequently: true });
				part_ctx.drawImage(source, -selection.x, -selection.y);
				var part = part_ctx.getImageData(0, 0, selection.width, selection.height);
				part = module.change(part, params);
				for (var y = 0; y < part.height; y++) {
					source_data.data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4),
						((selection.y + y) * width + selection.x) * 4);
				}
				expected = read_back(source_data);
			}
			else {
				expected = read_back(module.change(source_data, params));
			}
			if (selection) {
				//outside of selection: original pixels
				for (var y = 0; y < height; y++) {
					for (var x = 0; x < width; x++) {
						if (x >= selection.x && x < selection.x + selection.width
							&& y >= selection.y && y < selection.y + selection.height) continue;
						var i = (y * width + x) * 4;
						for (var c = 0; c < 4; c++) expected[i + c] = original[i + c];
					}
				}
				await window.Selection.select_rect(selection.x, selection.y, selection.width, selection.height);
			}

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
		}, { module_name, method, params, selection, starts_at_selection: STARTS_AT_SELECTION.includes(module_name) });

		expect(result.cores, 'test needs more than 1 core to split image into strips').toBeGreaterThan(1);
		expect(result.differences, 'different bytes, first at row ' + result.first_row).toBe(0);
		expect(result.history_added).toBe(1);
		expect(result.background_tasks).toBe(0);
		expect(report.errors, 'JS errors').toEqual([]);
	});
}
