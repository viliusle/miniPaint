/*
 * AI features: Image > Remove Background, Select > Subject, Image > AI Upscale, Remove tool, Object Select tool.
 *
 * Background model is replaced with a tiny one, made here, that returns brightness of image: white = subject. Inpaint
 * model too: it makes filled area black. So nothing is downloaded from internet, and exact result is known. Upscale model
 * is the real one, from its copy in src/js/libs/ai/models/.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//models need a lot of memory, so these tests run one after another, not in several workers
test.describe.configure({ mode: 'default' });

const MODEL_URL = 'https://models.test/background.onnx';
const INPAINT_URL = 'https://models.test/inpaint.onnx';
const ENCODER_URL = 'https://models.test/encoder.onnx';
const DECODER_URL = 'https://models.test/decoder.onnx';
const UPSCALE_FILE = 'realesr-general-x4v3.onnx';
const UPSCALE_PATH = path.join(__dirname, '../../src/js/libs/ai/models', UPSCALE_FILE);

/**
 * creates ONNX files. Protobuf is written by hand, fields are from onnx.proto.
 * background: output = average of channels + 0.5. inpaint: result = min(image, mask), mask is 0 in filled area.
 * encoder: brightness of image, 256 x 256. decoder: brightness is the mask, for several points it is changed with labels of
 * points: brighter if all are included, darker if one is excluded.
 */
function make_models() {
	const varint = (value) => {
		const bytes = [];
		do {
			bytes.push((value & 127) | (value > 127 ? 128 : 0));
			value >>= 7;
		} while (value > 0);
		return Buffer.from(bytes);
	};
	const number = (field, value) => Buffer.concat([varint(field << 3), varint(value)]);
	const bytes = (field, ...content) => {
		const data = Buffer.concat(content.map((item) => typeof item == 'string' ? Buffer.from(item) : item));
		return Buffer.concat([varint(field << 3 | 2), varint(data.length), data]);
	};
	const float = (value) => {
		const data = Buffer.alloc(4);
		data.writeFloatLE(value);
		return data;
	};
	//type: 1 = float, 2 = uint8
	const value_info = (field, name, channels, type = 1) => bytes(field, bytes(1, name), bytes(2, bytes(1,
		number(1, type),
		bytes(2, ...[1, channels].map((size) => bytes(1, number(1, size))), ...['h', 'w'].map((name) => bytes(1, bytes(2, name))))
	)));
	const graph = bytes(7,
		bytes(1, bytes(1, 'input'), bytes(2, 'mean'), bytes(4, 'ReduceMean'),
			bytes(5, bytes(1, 'axes'), number(8, 1), number(20, 7)),
			bytes(5, bytes(1, 'keepdims'), number(3, 1), number(20, 2))),
		bytes(1, bytes(1, 'mean'), bytes(1, 'half'), bytes(2, 'output'), bytes(4, 'Add')),
		bytes(2, 'test'),
		bytes(5, number(1, 1), number(2, 1), bytes(8, 'half'), bytes(9, float(0.5))),
		value_info(11, 'input', 3),
		value_info(12, 'output', 1)
	);
	const inpaint_graph = bytes(7,
		bytes(1, bytes(1, 'image'), bytes(1, 'mask'), bytes(2, 'result'), bytes(4, 'Min')),
		bytes(2, 'test'),
		value_info(11, 'image', 3, 2),
		value_info(11, 'mask', 1, 2),
		value_info(12, 'result', 3, 2)
	);
	//constant, type: 1 = float, 7 = int64
	const constant = (name, type, dims, values) => {
		const data = Buffer.alloc(values.length * (type == 7 ? 8 : 4));
		values.forEach((value, i) => type == 7 ? data.writeBigInt64LE(BigInt(value), i * 8) : data.writeFloatLE(value, i * 4));
		return bytes(5, ...dims.map((size) => number(1, size)), number(2, type), bytes(8, name), bytes(9, data));
	};
	const node = (type, inputs, output, ...attributes) => bytes(1, ...inputs.map((name) => bytes(1, name)), bytes(2, output),
		bytes(4, type), ...attributes);
	const ints = (name, ...values) => bytes(5, bytes(1, name), ...values.map((value) => number(8, value)), number(20, 7));
	const int = (name, value) => bytes(5, bytes(1, name), number(3, value), number(20, 2));
	const encoder_graph = bytes(7,
		node('ReduceMean', ['image'], 'mean', ints('axes', 1), int('keepdims', 1)),
		node('AveragePool', ['mean'], 'embedding', ints('kernel_shape', 4, 4), ints('strides', 4, 4)),
		bytes(2, 'test'),
		value_info(11, 'image', 3),
		value_info(12, 'embedding', 1)
	);
	const points_info = bytes(11, bytes(1, 'points'), bytes(2, bytes(1, number(1, 1),
		bytes(2, bytes(1, number(1, 1)), bytes(1, bytes(2, 'n')), bytes(1, number(1, 3))))));
	const masks_info = bytes(12, bytes(1, 'masks'), bytes(2, bytes(1, number(1, 1),
		bytes(2, bytes(1, number(1, 1)), bytes(1, number(1, 4 * 256 * 256 + 4))))));
	const decoder_graph = bytes(7,
		node('Reshape', ['embedding', 'flat_shape'], 'flat'),
		//sum of labels with -1 of the last point: 1 = two included, 0 = included and excluded
		node('Gather', ['points', 'label_index'], 'labels', int('axis', 2)),
		node('ReduceSum', ['labels'], 'sum', int('keepdims', 1)),
		node('Reshape', ['sum', 'sum_shape'], 'sum_flat'),
		node('Mul', ['sum_flat', 'two'], 'double'),
		node('Sub', ['double', 'one'], 'change'),
		node('Add', ['flat', 'change'], 'many'),
		node('Concat', ['many', 'flat', 'flat', 'flat', 'scores'], 'masks', int('axis', 1)),
		bytes(2, 'test'),
		constant('flat_shape', 7, [2], [1, 256 * 256]),
		constant('sum_shape', 7, [2], [1, 1]),
		constant('label_index', 7, [1], [2]),
		constant('two', 1, [1], [2]),
		constant('one', 1, [1], [1]),
		constant('scores', 1, [1, 4], [0, 0.5, 0.9, 0.4]),
		value_info(11, 'embedding', 1),
		points_info,
		masks_info
	);
	const file = (content) => Buffer.concat([number(1, 8), content, bytes(8, number(2, 13))]);
	return { background: file(graph), inpaint: file(inpaint_graph), encoder: file(encoder_graph), decoder: file(decoder_graph) };
}

const { background: model, inpaint: inpaint_model, encoder: encoder_model, decoder: decoder_model } = make_models();
const model_settings = (url, content) => ({
	url: url,
	size: content.length,
	sha256: crypto.createHash('sha256').update(content).digest('hex'),
	host: 'models.test',
});

/**
 * opens app, with test model instead of real one
 *
 * @param {object} [options]
 * @param {function} [options.respond] async function(route), replaces answer of model server
 * @param {function} [options.before_segment] async function(), called before answer with models of Object Select
 * @param {string} [options.worker_code] runs before code of AI worker
 * @returns {Promise<object>} errors, downloads: count of model downloads, upscale_downloads: same for
 *     upscale model, external: other requests outside of the app
 */
async function setup(page, options = {}) {
	const state = { downloads: 0, upscale_downloads: 0, external: [] };
	await page.route((url) => url.hostname != 'localhost' && /^http/.test(url.protocol), async (route) => {
		if (route.request().url() == INPAINT_URL) {
			state.downloads++;
			return route.fulfill({ body: inpaint_model, headers: { 'access-control-allow-origin': '*' } });
		}
		const segment_model = { [ENCODER_URL]: encoder_model, [DECODER_URL]: decoder_model }[route.request().url()];
		if (segment_model) {
			state.downloads++;
			if (options.before_segment) {
				await options.before_segment();
			}
			return route.fulfill({ body: segment_model, headers: { 'access-control-allow-origin': '*' } }).catch(() => null);
		}
		if (route.request().url().endsWith('/' + UPSCALE_FILE)) {
			state.upscale_downloads++;
			return route.fulfill({ body: fs.readFileSync(UPSCALE_PATH), headers: { 'access-control-allow-origin': '*' } });
		}
		if (route.request().url() != MODEL_URL) {
			state.external.push(route.request().url());
			return route.abort();
		}
		state.downloads++;
		if (options.respond) {
			return options.respond(route);
		}
		return route.fulfill({ body: model, headers: { 'access-control-allow-origin': '*' } });
	});
	if (options.worker_code) {
		await page.route(/ai-worker[^/]*\.js$/, async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, body: options.worker_code + ';\n' + await response.text() });
		});
	}
	state.errors = (await h.open_app(page)).errors;
	await page.evaluate((changes) => {
		window.AppConfig.ai_models = changes;
		window.__canvas = function (width, height, draw) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			draw(canvas.getContext('2d'));
			return canvas;
		};
		window.__read = function (source, x, y, width = 1, height = 1) {
			var canvas = window.__canvas(width, height, (ctx) => ctx.drawImage(source, -x, -y));
			return [...canvas.getContext('2d').getImageData(0, 0, width, height).data];
		};
		//black image with white rectangle in the middle
		window.__add_subject = (settings) => window.Layers.insert(Object.assign({
			name: 'Subject',
			type: 'image',
			data: window.__canvas(200, 100, (ctx) => {
				ctx.fillRect(0, 0, 200, 100);
				ctx.fillStyle = '#ffffff';
				ctx.fillRect(50, 25, 100, 50);
			}),
		}, settings));
	}, {
		background: model_settings(MODEL_URL, model),
		inpaint: model_settings(INPAINT_URL, inpaint_model),
		segment: { ...model_settings(ENCODER_URL, encoder_model), decoder: { output: 'masks', ...model_settings(DECODER_URL, decoder_model) } },
	});
	return state;
}

async function run_menu(page, target) {
	await page.evaluate((target) => {
		window.Layers.Base_gui.GUI_menu.emit('select_target', target, { target, parameter: undefined });
	}, target);
}

/** runs menu item, confirms download if needed, and waits for result */
async function run_ai(page, target) {
	await run_menu(page, target);
	await page.waitForFunction(() => window.AppConfig.background_tasks > 0 || document.querySelector('#popups .popup')
		|| document.querySelector('.ajs-message.ajs-error'));
	const ok = page.locator('#popups .popup [data-id="popup_ok"]');
	const asked = await ok.count() > 0;
	if (asked) {
		await ok.click();
	}
	return { asked, state: await h.wait_idle(page, 50000) };
}

const REMOVE = 'image/remove_background.remove_background';
const SUBJECT = 'image/remove_background.select_subject';

/** alpha of layer mask: outside, inside */
const read_mask = (page) => page.evaluate(() => {
	var mask = window.AppConfig.layer.mask;
	return mask && [window.__read(mask, 10, 10)[3], window.__read(mask, 100, 50)[3]];
});

test('remove background: asks before download, adds layer mask, undo', async ({ page }) => {
	const app = await setup(page);
	await page.evaluate(() => window.__add_subject());
	const before = await h.wait_idle(page);

	//cancel: nothing is downloaded
	await run_menu(page, REMOVE);
	await expect(page.locator('#popups .popup')).toContainText('models.test');
	await page.click('#popups [data-id="popup_cancel"]');
	expect(app.downloads).toBe(0);

	const { asked, state: after } = await run_ai(page, REMOVE);
	expect(asked).toBe(true);
	expect(after.history).toBe(before.history + 1);
	const mask = await read_mask(page);
	expect(mask[0]).toBeLessThanOrEqual(1);
	expect(mask[1]).toBeGreaterThanOrEqual(253);
	//pixels are not changed
	expect(await page.evaluate(() => window.__read(window.AppConfig.layer.link, 10, 10))).toEqual([0, 0, 0, 255]);
	await h.check_undo_redo(page, before, after);

	//next time model is taken from browser cache, also after reload of worker
	expect(app.downloads).toBe(1);
	await page.evaluate(() => window.State.undo_action());
	expect((await run_ai(page, REMOVE)).asked).toBe(false);
	expect(app.downloads).toBe(1);
	expect(await h.get_alert_errors(page)).toEqual([]);
	expect(app.external).toEqual([]);
	expect(app.errors).toEqual([]);
});

test('remove background: keeps existing mask, changes only selected area', async ({ page }) => {
	const app = await setup(page);
	await page.evaluate(async () => {
		await window.__add_subject();
		//left half is hidden
		var mask = window.__canvas(200, 100, (ctx) => ctx.fillRect(100, 0, 100, 100));
		window.AppConfig.layer.mask = mask;
		window.AppConfig.layer.mask_enabled = true;
		await window.Selection.select_rect(0, 0, 200, 50);
	});
	const before = await h.wait_idle(page);
	const { state: after } = await run_ai(page, REMOVE);
	const values = await page.evaluate(() => [[60, 40], [140, 40], [190, 40], [190, 90], [10, 90]]
		.map(([x, y]) => Math.round(window.__read(window.AppConfig.layer.mask, x, y)[3] / 255)));
	//hidden before; subject; background; not selected; hidden before
	expect(values).toEqual([0, 1, 0, 1, 0]);
	await h.check_undo_redo(page, before, after);
	expect(app.errors).toEqual([]);
});

test('select subject on moved, resized and rotated layer', async ({ page }) => {
	const app = await setup(page);
	await page.evaluate(async () => {
		await window.__add_subject({ x: 100, y: 100, width: 400, height: 200, rotate: 90 });
		window.AppConfig.WIDTH = 600;
		window.AppConfig.HEIGHT = 400;
	});
	const before = await h.wait_idle(page);
	const { state: after } = await run_ai(page, SUBJECT);
	//center 300 x 200, subject is 200 x 100 before rotation
	const result = await page.evaluate(() => {
		var value = (x, y) => Math.round(window.Selection.get_value(x, y) / 255);
		return [value(300, 200), value(300, 110), value(300, 290), value(240, 200), value(360, 200), value(300, 310)];
	});
	expect(result).toEqual([1, 1, 1, 0, 0, 0]);
	expect(await read_mask(page)).toBeFalsy();
	await h.check_undo_redo(page, before, after);
	expect(app.errors).toEqual([]);
});

test('errors do not change document', async ({ page }) => {
	let answer = { status: 500, body: '' };
	await setup(page, {
		respond: (route) => route.fulfill({ ...answer, headers: { 'access-control-allow-origin': '*' } }),
	});
	await page.evaluate(() => window.__add_subject());
	const before = await h.wait_idle(page);
	const check = async (message) => {
		await run_ai(page, REMOVE);
		await expect(page.locator('.ajs-message.ajs-error').filter({ hasText: message })).toHaveCount(1);
		const after = await h.wait_idle(page);
		expect(after.history).toBe(before.history);
		expect(after.document).toEqual(before.document);
	};
	await check('could not be downloaded (500)');
	//file was changed on server
	const changed = Buffer.from(model);
	changed[changed.length - 1] ^= 1;
	answer = { status: 200, body: changed };
	await check('model is not valid');
	answer = { status: 200, body: Buffer.concat([model, model]) };
	await check('wrong size');
	answer = { status: 200, body: model };

	await page.evaluate(() => window.Layers.insert({
		name: 'Black', type: 'image', data: window.__canvas(50, 50, (ctx) => ctx.fillRect(0, 0, 50, 50)),
	}));
	await run_ai(page, REMOVE);
	await expect(page.locator('.ajs-message.ajs-error').filter({ hasText: 'Subject was not found' })).toHaveCount(1);
	expect(await read_mask(page)).toBeFalsy();
});

test('cancel, and change of layer while model is running', async ({ page }) => {
	let release;
	const app = await setup(page, {
		respond: async (route) => {
			await new Promise((resolve) => { release = resolve; });
			await route.fulfill({ body: model, headers: { 'access-control-allow-origin': '*' } }).catch(() => null);
		},
	});
	await page.evaluate(() => window.__add_subject());
	const before = await h.wait_idle(page);
	const start = async () => {
		await run_menu(page, REMOVE);
		await page.click('#popups [data-id="popup_ok"]');
		await expect(page.locator('.ai_progress')).toContainText('Downloading');
	};

	await start();
	//click on message does not hide it
	await page.locator('.ai_progress span').click();
	await page.waitForTimeout(300);
	await page.locator('.ai_progress button').click();
	const canceled = await h.wait_idle(page);
	expect(canceled.history).toBe(before.history);
	await expect(page.locator('.ai_progress')).toHaveCount(0);
	expect(await h.get_alert_errors(page)).toEqual([]);

	await expect.poll(() => typeof release).toBe('function');
	release = null;
	await start();
	await expect.poll(() => typeof release).toBe('function');
	await page.evaluate(() => window.Layers.Base_gui.modules['image/flip'].vertical());
	release();
	const after = await h.wait_idle(page, 30000);
	expect(after.history).toBe(before.history + 1);
	expect(await read_mask(page)).toBeFalsy();
	await expect(page.locator('.ajs-message.ajs-error')).toContainText('Layer was changed');
	expect(app.errors).toEqual([]);
});

test('layers without pixels show error', async ({ page }) => {
	const app = await setup(page);
	await page.evaluate(() => window.Layers.insert({ name: 'Shape', type: 'rectangle', x: 10, y: 10, width: 50, height: 50,
		is_vector: true, params: {}, render_function: ['rectangle', 'render'] }));
	const before = await h.wait_idle(page);
	await run_ai(page, REMOVE);
	await expect(page.locator('.ajs-message.ajs-error')).toContainText('must contain an image');
	await page.evaluate(() => window.Layers.Base_gui.modules['image/upscale'].do_upscale(2, true));
	await expect(page.locator('.ajs-message.ajs-error').filter({ hasText: 'no image layers' })).toHaveCount(1);
	expect((await h.wait_idle(page)).history).toBe(before.history);
	expect(app.errors).toEqual([]);
});

/** document with photo-like image (bigger than one tile), layer with transparency and mask, and shape */
async function add_upscale_document(page) {
	await page.evaluate(async () => {
		var draw = function (ctx) {
			var { width, height } = ctx.canvas;
			var gradient = ctx.createLinearGradient(0, 0, width, height);
			gradient.addColorStop(0, '#e06020');
			gradient.addColorStop(1, '#2060c0');
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, width, height);
			ctx.fillStyle = '#f0f0e0';
			ctx.beginPath();
			ctx.arc(width / 2, height / 2, height / 3, 0, Math.PI * 2);
			ctx.fill();
		};
		window.AppConfig.WIDTH = 300;
		window.AppConfig.HEIGHT = 120;
		await window.Layers.insert({ name: 'Image', type: 'image', data: window.__canvas(300, 120, draw) });
		await window.Layers.insert({ name: 'Shape', type: 'rectangle', x: 10, y: 20, width: 30, height: 40, is_vector: true,
			params: { fill: true, fill_color: '#00ff00', border: false, border_size: 0, radius: 0 },
			render_function: ['rectangle', 'render'] });
		await window.Layers.insert({ name: 'Round', type: 'image', x: 200, y: 50, width: 100, height: 60,
			data: window.__canvas(50, 30, (ctx) => {
				ctx.fillStyle = '#ffffff';
				ctx.beginPath();
				ctx.arc(25, 15, 12, 0, Math.PI * 2);
				ctx.fill();
			}) });
		window.AppConfig.layer.mask = window.__canvas(50, 30, (ctx) => ctx.fillRect(0, 0, 25, 30));
		window.AppConfig.layer.mask_enabled = true;
		window.AppConfig.layer.styles = { stroke: { size: 2, position: 'outside', color: '#ff0000', opacity: 100 } };
	});
	return h.wait_idle(page);
}

test('upscale whole document 2x', async ({ page }) => {
	const app = await setup(page);
	await add_upscale_document(page);
	//active layer is group
	await page.evaluate(() => window.Layers.Base_gui.modules['layer/group'].group());
	const before = await h.wait_idle(page);
	await page.evaluate(() => { window.__old = window.AppConfig.layers.map((layer) => layer.link); });
	//only its own dialog is confirmed: small model is downloaded without asking, and kept in cache
	const { state: after } = await run_ai(page, 'image/upscale.upscale');
	expect(app.upscale_downloads).toBe(1);
	expect(await page.evaluate(async (file) => {
		var cache = await caches.open((await caches.keys())[0]);
		return (await cache.keys()).filter((request) => request.url.endsWith('/' + file)).length;
	}, UPSCALE_FILE)).toBe(1);

	expect([after.document.width, after.document.height]).toEqual([600, 240]);
	expect(after.history).toBe(before.history + 1);
	const positions = after.document.layers.map((layer) => [layer.x, layer.y, layer.width, layer.height]);
	expect(positions).toEqual([[0, 0, 600, 240], [20, 40, 60, 80], [400, 100, 200, 120], [null, null, null, null]]);
	expect(after.document.layers[2].styles).toContain('"size":4');
	expect(after.document.layers[2].mask).toMatch(/^100,60,true/);

	const result = await page.evaluate(() => {
		var layers = window.AppConfig.layers;
		//result made smaller again is close to original, on all tiles
		var [link, old] = [layers[0].link, window.__old[0]];
		var small = window.__canvas(300, 120, (ctx) => {
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(link, 0, 0, 300, 120);
		});
		var a = window.__read(small, 0, 0, 300, 120);
		var b = window.__read(old, 0, 0, 300, 120);
		return {
			size: [link.width, link.height, layers[2].link.width, layers[2].link.height],
			difference: a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length,
			opaque: window.__read(link, 0, 0, 600, 240).every((value, i) => i % 4 != 3 || value == 255),
			//white circle on transparent: no dark pixels on edges, alpha is enlarged
			round: window.__read(layers[2].link, 0, 0, 100, 60).filter((value, i, all) => i % 4 == 0 && all[i + 3] > 60),
			corner: window.__read(layers[2].link, 0, 0)[3],
		};
	});
	expect(result.size).toEqual([600, 240, 100, 60]);
	expect(result.difference).toBeLessThan(3);
	expect(result.opaque).toBe(true);
	expect(Math.min(...result.round)).toBeGreaterThan(235);
	expect(Math.abs(result.round.length - Math.PI * 24 * 24)).toBeLessThan(120);
	expect(result.corner).toBe(0);

	await h.check_undo_redo(page, before, after);
	expect(app.external).toEqual([]);
	expect(app.errors).toEqual([]);
});

test('upscale active layer enlarges canvas if it is the only layer, after crop', async ({ page }) => {
	const app = await setup(page);
	await page.evaluate(async () => {
		const canvas = document.createElement('canvas');
		canvas.width = 120;
		canvas.height = 80;
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ff0000';
		ctx.fillRect(0, 0, 120, 80);
		//cropped area: left half green, right half blue
		ctx.fillStyle = '#00ff00';
		ctx.fillRect(40, 20, 30, 40);
		ctx.fillStyle = '#0000ff';
		ctx.fillRect(70, 20, 30, 40);
		await window.FileOpen.open_files([{
			file: new File([await new Promise((resolve) => canvas.toBlob(resolve))], 'a.png', { type: 'image/png' }),
		}]);
		const crop = window.Layers.Base_gui.GUI_tools.tools_modules.crop.object;
		await window.Layers.Base_gui.GUI_tools.activate_tool('crop');
		Object.assign(crop.selection, { x: 40, y: 20, width: 60, height: 40 });
		await crop.on_params_update();
	});
	const before = await h.wait_idle(page);
	expect(before.document.layers.length).toBe(1);
	expect([before.document.width, before.document.height]).toEqual([60, 40]);

	await page.evaluate(() => window.Layers.Base_gui.modules['image/upscale'].do_upscale(4, false));
	const after = await h.wait_idle(page);
	expect([after.document.width, after.document.height]).toEqual([240, 160]);
	const { x, y, width, height } = after.document.layers[0];
	expect([x, y, width, height]).toEqual([0, 0, 240, 160]);
	const colors = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = 240;
		canvas.height = 160;
		const ctx = canvas.getContext('2d');
		window.Layers.convert_layers_to_canvas(ctx);
		return [[60, 80], [180, 80]].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
	});
	expect(colors[0][1]).toBeGreaterThan(200);
	expect(colors[0][2]).toBeLessThan(60);
	expect(colors[1][2]).toBeGreaterThan(200);
	expect(colors[1][1]).toBeLessThan(60);
	await h.check_undo_redo(page, before, after);
	expect(await h.get_alert_errors(page)).toEqual([]);
	expect(app.errors).toEqual([]);
});

test('upscale active layer 4x, size limit, change of document', async ({ page }) => {
	const app = await setup(page);
	const before = await add_upscale_document(page);
	await page.evaluate(() => window.Layers.Base_gui.modules['image/upscale'].do_upscale(4, false));
	const after = await h.wait_idle(page);
	expect([after.document.width, after.document.height]).toEqual([300, 120]);
	const { x, y, width, height } = after.document.layers[2];
	expect([x, y, width, height]).toEqual([200, 50, 400, 240]);
	expect(after.document.layers.slice(0, 2)).toEqual(before.document.layers.slice(0, 2));
	await h.check_undo_redo(page, before, after);
	expect(await h.get_alert_errors(page)).toEqual([]);

	//edit while running: result is not used
	await page.evaluate(async () => {
		var running = window.Layers.Base_gui.modules['image/upscale'].do_upscale(2, true);
		await window.Selection.select_all();
		await running;
	});
	await expect(page.locator('.ajs-message.ajs-error')).toContainText('Document was changed');
	expect((await h.wait_idle(page)).history).toBe(after.history + 1);

	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 5000;
		await window.Layers.Base_gui.modules['image/upscale'].do_upscale(4, true);
	});
	await expect(page.locator('.ajs-message.ajs-error').filter({ hasText: 'too big' })).toHaveCount(1);
	expect(app.errors).toEqual([]);
});

const NO_GPU = {
	'without WebGPU': 'Object.defineProperty(navigator, "gpu", { value: undefined })',
	'when GPU fails': 'if (navigator.gpu) GPU.prototype.requestAdapter = async () => ({ info: {}, features: new Set(), limits: {}, '
		+ 'requestDevice: async () => { throw new Error("test") } })',
};
for (const [name, worker_code] of Object.entries(NO_GPU)) {
	test('runs on CPU ' + name, async ({ page }) => {
		const app = await setup(page, { worker_code });
		const sizes = await page.evaluate(async () => {
			await window.Layers.insert({ name: 'Small', type: 'image', data: window.__canvas(24, 16, (ctx) => {
				ctx.fillStyle = '#4080c0';
				ctx.fillRect(0, 0, 24, 16);
			}) });
			var text = '';
			var observer = new MutationObserver(() => { text += document.querySelector('.alertify-notifier').textContent; });
			observer.observe(document.body, { childList: true, subtree: true, characterData: true });
			await window.Layers.Base_gui.modules['image/upscale'].do_upscale(2, false);
			var link = window.AppConfig.layer.link;
			return { size: [link.width, link.height], color: window.__read(link, 24, 16), cpu: text.includes('without GPU') };
		});
		expect(sizes.size).toEqual([48, 32]);
		expect(sizes.cpu).toBe(true);
		[0x40, 0x80, 0xc0, 255].forEach((value, i) => expect(Math.abs(sizes.color[i] - value)).toBeLessThan(8));
		expect(app.errors).toEqual([]);
	});
}

//Remove tool

/**
 * adds opaque layer with gray noise, 300 x 200 in document
 *
 * @param {int} scale pixels of layer in one document pixel
 */
async function add_noise_layer(page, scale) {
	await page.evaluate(async (scale) => {
		var width = 300 * scale, height = 200 * scale;
		var data = window.__canvas(width, height, (ctx) => {
			var image = ctx.createImageData(width, height);
			for (var i = 0; i < image.data.length; i += 4) {
				var value = 100 + Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 100;
				image.data.set([value, value, value, 255], i);
			}
			ctx.putImageData(image, 0, 0);
		});
		await window.Layers.insert({ name: 'Noise', type: 'image', data: data, x: 0, y: 0, width: 300, height: 200 });
		await window.Layers.Base_gui.GUI_tools.activate_tool('remove');
		window.AppConfig.TOOL.attributes.size = 30;
		window.__old_link = window.AppConfig.layer.link;
	}, scale);
	return h.wait_idle(page);
}

/** paints line in document coordinates, confirms download if asked */
async function remove_stroke(page, from, to, { confirm = true } = {}) {
	const box = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	const at = ([x, y]) => [box.x + x * zoom, box.y + y * zoom];
	await page.mouse.move(...at(from));
	await page.mouse.down();
	await page.mouse.move(...at(to), { steps: 10 });
	await page.mouse.up();
	await page.waitForFunction(() => window.AppConfig.background_tasks > 0 || document.querySelector('#popups .popup')
		|| window.Layers.Base_gui.GUI_tools.tools_modules.remove.object.busy === false);
	const ok = page.locator('#popups .popup [data-id="popup_' + (confirm ? 'ok' : 'cancel') + '"]');
	const asked = await ok.count() > 0;
	if (asked) {
		await expect(page.locator('#popups .popup')).toContainText('models.test');
		await ok.click();
	}
	return { asked, state: await h.wait_idle(page, 50000) };
}

/** pixels of active layer: [value of red channel at points], or count of changed pixels outside of rect */
const read_remove_result = (page, points, rect) => page.evaluate(({ points, rect }) => {
	var layer = window.AppConfig.layer;
	var width = layer.width_original, height = layer.height_original;
	var now = window.__read(layer.link, 0, 0, width, height);
	var old = window.__read(window.__old_link, 0, 0, width, height);
	var outside = 0;
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			var i = (y * width + x) * 4;
			var inside = x >= rect[0] && y >= rect[1] && x < rect[2] && y < rect[3];
			if (!inside && [0, 1, 2, 3].some((c) => now[i + c] != old[i + c])) outside++;
		}
	}
	return { values: points.map(([x, y]) => now[(y * width + x) * 4]), outside: outside };
}, { points, rect });

test('remove tool AI: asks before download, fills painted area, undo', async ({ page }) => {
	const app = await setup(page);
	const before = await add_noise_layer(page, 1);

	//cancel: nothing is downloaded or changed
	const canceled = await remove_stroke(page, [100, 100], [150, 100], { confirm: false });
	expect(canceled.asked).toBe(true);
	expect(app.downloads).toBe(0);
	expect(canceled.state.history).toBe(before.history);

	const { asked, state: after } = await remove_stroke(page, [100, 100], [150, 100]);
	expect(asked).toBe(true);
	expect(after.history).toBe(before.history + 1);
	//filled by model with black, only around the stroke (radius 15, 1 pixel more)
	const result = await read_remove_result(page, [[100, 100], [125, 100], [150, 110], [125, 114]], [84, 84, 167, 117]);
	expect(result.values).toEqual([0, 0, 0, 0]);
	expect(result.outside).toBe(0);
	await h.check_undo_redo(page, before, after);

	//model is in cache now, Classic method does not use it
	expect((await remove_stroke(page, [100, 50], [150, 50])).asked).toBe(false);
	expect(await page.evaluate(() => window.__read(window.AppConfig.layer.link, 125, 50)[0])).toBe(0);
	await page.evaluate(() => { window.AppConfig.TOOL.attributes.method.value = 'Classic'; });
	await remove_stroke(page, [100, 150], [150, 150]);
	expect(await page.evaluate(() => window.__read(window.AppConfig.layer.link, 125, 150)[0])).toBeGreaterThanOrEqual(90);
	expect(app.downloads).toBe(1);
	expect(await h.get_alert_errors(page)).toEqual([]);
	expect(app.external).toEqual([]);
	expect(app.errors).toEqual([]);
});

test('remove tool AI: content of lower resolution is refined with details of image', async ({ page }) => {
	const app = await setup(page);
	//big layer: area around the stroke is bigger than model size
	const before = await add_noise_layer(page, 3);
	const { state: after } = await remove_stroke(page, [50, 100], [250, 100]);
	expect(after.history).toBe(before.history + 1);
	//black from model is replaced with noise of image
	const result = await read_remove_result(page, [[150, 300], [450, 300], [600, 300], [750, 330]], [0, 0, 900, 600]);
	for (const value of result.values) {
		expect(value).toBeGreaterThanOrEqual(90);
	}
	const changed = await page.evaluate(() => window.__read(window.AppConfig.layer.link, 450, 300)[0]
		!= window.__read(window.__old_link, 450, 300)[0]);
	expect(changed).toBe(true);
	await h.check_undo_redo(page, before, after);
	expect(await h.get_alert_errors(page)).toEqual([]);
	expect(app.errors).toEqual([]);
});

//recorded actions

const import_action = (page, targets) => page.evaluate((steps) => {
	window.Recorder.import_actions(JSON.stringify({ type: 'miniPaint actions', version: 1, actions: [{ name: 'AI', steps }] }));
}, targets.map((target) => ({ target, params: target == 'image/upscale.upscale' ? { scale: '2x', layers: 'All' } : null })));

test('AI commands are recorded and played, download is asked once before action starts', async ({ page }) => {
	const app = await setup(page);
	await page.evaluate(() => window.__add_subject());
	const before = await h.wait_idle(page);
	await page.evaluate(() => window.Recorder.record());
	expect((await run_ai(page, SUBJECT)).asked).toBe(true);
	await run_ai(page, REMOVE);
	const { state: recorded } = await run_ai(page, 'image/upscale.upscale');
	await page.evaluate(() => window.Recorder.stop());
	const action = await page.evaluate(() => window.Recorder.actions[0]);
	expect(action.steps).toEqual([
		{ target: SUBJECT, parameter: null, params: null },
		{ target: REMOVE, parameter: null, params: null },
		{ target: 'image/upscale.upscale', parameter: null, params: { scale: '2x', layers: 'All' } },
	]);

	await page.evaluate(async () => {
		await window.State.go_to(window.State.action_history_index - 3);
		for (var name of await caches.keys()) await caches.delete(name);
	});
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	const play = () => page.evaluate(() => {
		window.__played = null;
		window.Recorder.play(window.Recorder.actions[0]).then((result) => {
			window.__played = result;
		});
	});
	const popup = page.locator('#popups .popup');
	await play();
	await expect(popup).toContainText('models.test');
	await page.click('#popups [data-id="popup_cancel"]');
	await page.waitForFunction(() => window.__played === false);
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	await expect(page.locator('.actions_blocker')).toHaveCount(0);

	await play();
	await page.click('#popups [data-id="popup_ok"]');
	await page.waitForFunction(() => window.__played === true, null, { timeout: 50000 });
	await expect(popup).toHaveCount(0);
	const played = await h.wait_idle(page);
	expect(played.document).toEqual(recorded.document);
	expect(played.history).toBe(before.history + 1);
	expect(await h.get_alert_errors(page)).toEqual([]);
	expect(app.errors).toEqual([]);
});

test('canceled AI step stops the action', async ({ page }) => {
	const app = await setup(page, { respond: () => {} }); //download never ends
	await page.evaluate(() => window.__add_subject());
	const before = await h.wait_idle(page);
	await import_action(page, [REMOVE, 'image/flip.vertical']);
	await page.evaluate(() => {
		window.Recorder.play(window.Recorder.actions[0]).then((result) => {
			window.__played = result;
		});
	});
	await page.click('#popups [data-id="popup_ok"]');
	await page.locator('.ai_progress button').click();
	await page.waitForFunction(() => window.__played === false);
	expect((await h.wait_idle(page)).document).toEqual(before.document);
	expect((await h.get_alert_errors(page)).join()).toContain('step failed: 1.');
	expect(app.errors).toEqual([]);
});

test('batch with AI: asks once before start, all files are processed', async ({ page }) => {
	const app = await setup(page);
	await import_action(page, [REMOVE]);
	const images = await page.evaluate(() => [200, 240].map((width) => window.__canvas(width, 100, (ctx) => {
		ctx.fillRect(0, 0, width, 100);
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(50, 25, 100, 50);
	}).toDataURL().split(',')[1]));
	await run_menu(page, 'file/batch.batch');
	await page.locator('#batch_files').setInputFiles(images.map((data, i) => (
		{ name: i + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })));
	await page.locator('#pop_data_action').selectOption({ label: 'AI' });
	const ok = page.locator('#popups [data-id="popup_ok"]');

	//canceled: settings are shown again
	await ok.click();
	await expect(page.locator('#popups .popup')).toContainText('models.test');
	await page.click('#popups [data-id="popup_cancel"]');
	await expect(page.locator('#batch_count')).toHaveText('2');
	expect(app.downloads).toBe(0);

	await ok.click();
	await expect(page.locator('#popups .popup')).toContainText('models.test');
	const [download] = await Promise.all([page.waitForEvent('download', { timeout: 50000 }), ok.click()]);
	expect(download.suggestedFilename()).toBe('images.zip');
	await expect(page.locator('#batch_status')).toContainText('Saved files: 2');
	await expect(page.locator('#batch_errors')).toHaveCount(0);
	expect(app.downloads).toBe(1);
	expect(app.external).toEqual([]);
	expect(app.errors).toEqual([]);
});

/** 400 x 200, black. White object, its light part on the right and gray part on the left: see decoder in make_models() */
async function setup_object_select(page, options) {
	const app = await setup(page, options);
	await page.evaluate(async () => {
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 200;
		await window.Layers.insert({ name: 'Objects', type: 'image', data: window.__canvas(400, 200, (ctx) => {
			ctx.fillRect(0, 0, 400, 200);
			ctx.fillStyle = 'rgb(100, 100, 100)';
			ctx.fillRect(50, 50, 50, 100);
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(100, 50, 100, 100);
			ctx.fillStyle = 'rgb(150, 150, 150)';
			ctx.fillRect(200, 50, 50, 100);
		}) });
		await window.Layers.Base_gui.GUI_tools.activate_tool('object_select');
	});
	await h.wait_idle(page);
	return app;
}

async function click_object(page, x, y, key) {
	const box = await h.get_canvas_box(page);
	const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
	if (key) await page.keyboard.down(key);
	await page.mouse.click(box.x + x * zoom, box.y + y * zoom);
	if (key) await page.keyboard.up(key);
	//question about download is asked after check of cache
	await page.waitForTimeout(100);
	if (await page.locator('#popups .popup').count() == 0) {
		return h.wait_idle(page, 30000);
	}
}

/** gray part, white object, light part, background */
const read_parts = (page) => page.evaluate(() => [75, 150, 225, 300]
	.map((x) => Math.round(window.Selection.get_value(x, 100) / 255)));

test('object select: click, Shift and Alt correct the object, undo', async ({ page }) => {
	const app = await setup_object_select(page);
	const before = await h.wait_idle(page);

	//cancel, then accept
	await click_object(page, 150, 100);
	await expect(page.locator('#popups .popup')).toContainText('models.test');
	await page.click('#popups [data-id="popup_cancel"]');
	expect(app.downloads).toBe(0);
	await click_object(page, 150, 100);
	await page.click('#popups [data-id="popup_ok"]');
	const first = await h.wait_idle(page, 30000);
	expect(first.history).toBe(before.history + 1);
	expect(app.downloads).toBe(2);
	expect(await read_parts(page)).toEqual([0, 1, 1, 0]);
	const bounds = await page.evaluate(() => window.Selection.get_bounds());
	for (const [key, value] of Object.entries({ x: 100, y: 50, width: 150, height: 100 })) {
		expect(Math.abs(bounds[key] - value), key).toBeLessThanOrEqual(3);
	}

	await click_object(page, 75, 100, 'Shift');
	expect(await read_parts(page)).toEqual([1, 1, 1, 0]);
	//first object is corrected again, not the one with second point
	await page.evaluate(() => window.State.undo_action());
	const after = await click_object(page, 225, 100, 'Alt');
	expect(await read_parts(page)).toEqual([0, 1, 0, 0]);
	expect(after.history).toBe(before.history + 2);
	await h.check_undo_redo(page, before, after);

	expect(app.downloads).toBe(2);
	expect(await h.get_alert_errors(page)).toEqual([]);
	expect(app.external).toEqual([]);
	expect(app.errors).toEqual([]);
});

test('object select: modes, other image or selection starts new object, all layers', async ({ page }) => {
	const app = await setup_object_select(page);
	await click_object(page, 150, 100);
	await page.click('#popups [data-id="popup_ok"]');
	await h.wait_idle(page, 30000);

	//selection is not made by the tool: Alt subtracts the object, Shift adds it
	await page.evaluate(() => window.Selection.select_all());
	await click_object(page, 150, 100, 'Alt');
	expect(await read_parts(page)).toEqual([1, 0, 0, 1]);
	await page.evaluate(() => window.Selection.select_rect(260, 0, 140, 200));
	await click_object(page, 150, 100, 'Shift');
	expect(await read_parts(page)).toEqual([0, 1, 1, 1]);
	//correction keeps what was selected before the object
	await click_object(page, 225, 100, 'Alt');
	expect(await read_parts(page)).toEqual([0, 1, 0, 1]);

	//image of other layer, so points of old object are not used: Shift adds new object to selection
	await page.evaluate(() => window.Selection.deselect());
	await click_object(page, 150, 100);
	await page.evaluate(() => window.Layers.insert({
		name: 'Cover', type: 'image', x: 0, y: 0, data: window.__canvas(400, 200, (ctx) => {
			ctx.fillRect(0, 0, 400, 200);
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(280, 50, 50, 100);
		}),
	}));
	await click_object(page, 300, 100, 'Shift');
	expect(await read_parts(page)).toEqual([0, 1, 1, 1]);

	//empty layer above: nothing there, but all layers can be used
	await page.evaluate(() => window.Layers.insert({ name: 'Empty', type: 'image', data: window.__canvas(10, 10, () => null) }));
	await click_object(page, 150, 100);
	await expect(page.locator('.ajs-message.ajs-error')).toContainText('nothing to select');
	await page.evaluate(() => {
		window.AppConfig.TOOLS.find((tool) => tool.name == 'object_select').attributes.sample_all_layers = true;
	});
	await click_object(page, 300, 100);
	expect(await read_parts(page)).toEqual([0, 0, 0, 1]);
	expect(app.downloads).toBe(2);
	expect(app.errors).toEqual([]);
});

test('object select: cancel, and change of document while model is running', async ({ page }) => {
	let release;
	const app = await setup_object_select(page, {
		before_segment: () => new Promise((resolve) => { release = resolve; }),
	});
	const before = await h.wait_idle(page);
	const start = async () => {
		release = null;
		const box = await h.get_canvas_box(page);
		const zoom = await page.evaluate(() => window.AppConfig.ZOOM);
		await page.mouse.click(box.x + 150 * zoom, box.y + 100 * zoom);
		await page.click('#popups [data-id="popup_ok"]');
		await expect.poll(() => typeof release).toBe('function');
		await expect(page.locator('.ai_progress')).toContainText('Downloading');
	};
	await start();
	await page.locator('.ai_progress button').click();
	expect((await h.wait_idle(page)).history).toBe(before.history);
	await expect(page.locator('.ai_progress')).toHaveCount(0);
	release();

	await start();
	await page.evaluate(() => window.Layers.Base_gui.modules['image/flip'].vertical());
	const second = release;
	release = null;
	second();
	await expect.poll(() => typeof release).toBe('function');
	release();
	const after = await h.wait_idle(page, 30000);
	expect(after.history).toBe(before.history + 1);
	expect(after.document.selection).toBeNull();
	await expect(page.locator('.ajs-message.ajs-error')).toContainText('Document was changed');
	expect(app.errors).toEqual([]);
});
