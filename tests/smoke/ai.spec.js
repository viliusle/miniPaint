/*
 * AI features: Image > Remove Background, Select > Subject, Image > AI Upscale.
 *
 * Background model is replaced with a tiny one, made here, that returns brightness of image: white = subject. So nothing
 * is downloaded from internet, and exact result is known. Upscale model is part of the app, the real one is used.
 */
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

//models need a lot of memory, so these tests run one after another, not in several workers
test.describe.configure({ mode: 'default' });

const MODEL_URL = 'https://models.test/background.onnx';

/**
 * creates ONNX file: output = average of channels + 0.5. Protobuf is written by hand, fields are from onnx.proto
 */
function make_model() {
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
	const value_info = (field, name, channels) => bytes(field, bytes(1, name), bytes(2, bytes(1,
		number(1, 1),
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
	return Buffer.concat([number(1, 8), graph, bytes(8, number(2, 13))]);
}

const model = make_model();

/**
 * opens app, with test model instead of real one
 *
 * @param {object} [options]
 * @param {function} [options.respond] async function(route), replaces answer of model server
 * @param {string} [options.worker_code] runs before code of AI worker
 * @returns {Promise<object>} errors, downloads: count of model downloads, external: other requests outside of the app
 */
async function setup(page, options = {}) {
	const state = { downloads: 0, external: [] };
	await page.route((url) => url.hostname != 'localhost' && /^http/.test(url.protocol), async (route) => {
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
		window.AppConfig.ai_models = { background: changes };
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
		url: MODEL_URL,
		size: model.length,
		sha256: crypto.createHash('sha256').update(model).digest('hex'),
		host: 'models.test',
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
	const { state: after } = await run_ai(page, 'image/upscale.upscale');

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
