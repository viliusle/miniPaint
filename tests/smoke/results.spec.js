/*
 * Exact results of tools and modules, for which generic tests (no errors, undo / redo) are not enough.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const RED = [255, 0, 0, 255];

/**
 * opens app with document 400x300 and image layers: [{x, y, width, height, draw}], draw (code) is executed in page
 */
async function setup(page, layers) {
	const report = await h.open_app(page);
	await page.evaluate(async (layers) => {
		for (const { draw, ...layer } of [{ width: 400, height: 300, draw: '' }, ...layers]) {
			const canvas = document.createElement('canvas');
			canvas.width = layer.width;
			canvas.height = layer.height;
			new Function('ctx', draw)(canvas.getContext('2d'));
			await window.Layers.insert({ name: 'Test', type: 'image', data: canvas, ...layer });
		}
		//document must not follow size of layers
		window.AppConfig.WIDTH = 400;
		window.AppConfig.HEIGHT = 300;
		window.AppConfig.COLOR = '#ff0000';
		window.AppConfig.ALPHA = 255;
	}, layers);
	await h.wait_idle(page);
	return report;
}

/**
 * returns pixels of active layer (own pixels, without position, filters and styles)
 */
function get_pixels(page, points) {
	return page.evaluate((points) => {
		const link = window.AppConfig.layer.link;
		const canvas = document.createElement('canvas');
		canvas.width = link.width;
		canvas.height = link.height;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(link, 0, 0);
		return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
	}, points);
}

async function fill(page, x, y, params = {}) {
	await page.evaluate(async ({ x, y, params }) => {
		const tools = window.Layers.Base_gui.GUI_tools;
		await tools.activate_tool('fill');
		Object.assign(window.AppConfig.TOOL.attributes, { power: 5, anti_aliasing: false, contiguous: true }, params);
		await tools.tools_modules.fill.object.fill({ x, y });
	}, { x, y, params });
	await h.wait_idle(page);
}

function get_history_length(page) {
	return page.evaluate(() => window.State.action_history_index);
}

//2 white squares on black
const SQUARES = `ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 100, 100);
	ctx.fillStyle = '#fff'; ctx.fillRect(10, 10, 20, 20); ctx.fillRect(60, 60, 20, 20);`;

test('fill: connected area, or all similar pixels', async ({ page }) => {
	const report = await setup(page, [{ width: 100, height: 100, draw: SQUARES }]);
	const points = [[10, 10], [29, 29], [70, 70], [50, 50], [30, 30]];

	await fill(page, 20, 20);
	expect(await get_pixels(page, points)).toEqual([RED, RED, WHITE, BLACK, BLACK]);
	await page.evaluate(() => window.State.undo_action());
	expect(await get_pixels(page, points)).toEqual([WHITE, WHITE, WHITE, BLACK, BLACK]);

	await fill(page, 20, 20, { contiguous: false });
	expect(await get_pixels(page, points)).toEqual([RED, RED, RED, BLACK, BLACK]);
	expect(report.errors).toEqual([]);
});

test('fill: area of 1 pixel', async ({ page }) => {
	await setup(page, [{ width: 100, height: 100,
		draw: 'ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 100, 100); ctx.fillStyle = "#000"; ctx.fillRect(50, 50, 1, 1);' }]);
	await fill(page, 50.5, 50.5);
	expect(await get_pixels(page, [[50, 50], [49, 50], [51, 50]])).toEqual([RED, WHITE, WHITE]);
});

test('fill: layer bigger than document, moved, resized and rotated', async ({ page }) => {
	const draw = `ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 900, 700);
		ctx.fillStyle = '#000'; ctx.fillRect(450, 0, 2, 700);`;
	await setup(page, [{ width: 900, height: 700, x: -100, y: -100, draw }]);
	await fill(page, 10, 10);
	expect(await get_pixels(page, [[0, 0], [110, 110], [449, 699], [451, 600], [500, 600]]))
		.toEqual([RED, RED, RED, BLACK, WHITE]);
	await page.evaluate(() => window.State.undo_action());

	//center of layer is at 200, 150. Turned by 180: left side of document is right side of layer
	await page.evaluate(() => Object.assign(window.AppConfig.layer, { x: -25, y: -25, width: 450, height: 350, rotate: 180 }));
	await fill(page, 50, 150);
	expect(await get_pixels(page, [[100, 350], [449, 350], [452, 350], [899, 699]])).toEqual([WHITE, WHITE, RED, RED]);
});

test('fill: only selected pixels change, empty layer gets new one', async ({ page }) => {
	await setup(page, [{ width: 100, height: 100, draw: 'ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 100, 100);' }]);
	await page.evaluate(() => window.Selection.select_rect(20, 20, 30, 30));
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.Selection.has_selection())).toBe(true);
	await fill(page, 80, 80);
	expect(await get_pixels(page, [[19, 30], [20, 20], [49, 49], [50, 49], [80, 80]])).toEqual([WHITE, RED, RED, WHITE, WHITE]);

	await page.evaluate(() => window.Layers.insert({}));
	await h.wait_idle(page);
	await fill(page, 30, 30);
	const layer = await page.evaluate(() => {
		const { x, y, width, height, type } = window.AppConfig.layer;
		return { x, y, width, height, type };
	});
	expect(layer).toEqual({ x: 0, y: 0, width: 400, height: 300, type: 'image' });
	expect(await get_pixels(page, [[19, 30], [30, 30], [80, 80]])).toEqual([[0, 0, 0, 0], RED, [0, 0, 0, 0]]);
});

test('resize: layers keep their proportions to document', async ({ page }) => {
	const report = await setup(page, [{ width: 100, height: 60, x: 40, y: 20, draw: 'ctx.fillRect(0, 0, 100, 60);' }]);
	const resize = async (params) => {
		await page.evaluate((params) => window.Layers.Base_gui.modules['image/resize'].do_resize({
			width: '', height: '', width_percent: '', height_percent: '', mode: 'Basic', ...params }), params);
		await h.wait_idle(page);
		const result = await page.evaluate(() => {
			const C = window.AppConfig;
			return [[C.WIDTH, C.HEIGHT], ...C.layers.filter((layer) => layer.type == 'image')
				.map((layer) => [layer.x, layer.y, layer.width, layer.height, layer.link.width, layer.link.height])];
		});
		await page.evaluate(() => window.State.undo_action());
		await h.wait_idle(page);
		return result;
	};

	const half = [[200, 150], [0, 0, 200, 150, 200, 150], [20, 10, 50, 30, 50, 30]];
	for (const mode of ['Basic', 'Lanczos']) {
		expect(await resize({ width_percent: 50, height_percent: 50, layers: 'All', mode }), mode).toEqual(half);
	}
	expect(await resize({ width_percent: 50, layers: 'All' })).toEqual(half);
	expect(await resize({ width: 200, layers: 'All' })).toEqual(half);
	expect(await resize({ height: 150, layers: 'All' })).toEqual(half);
	expect(await resize({ width: 200, height: 600, layers: 'All' }))
		.toEqual([[200, 600], [0, 0, 200, 600, 200, 600], [20, 40, 50, 120, 50, 120]]);

	//active layer: its own size, document and position do not change
	const background = [0, 0, 400, 300, 400, 300];
	expect(await resize({ width: 50, layers: 'Active' })).toEqual([[400, 300], background, [40, 20, 50, 30, 50, 30]]);
	expect(await resize({ height_percent: 200, layers: 'Active' })).toEqual([[400, 300], background, [40, 20, 200, 120, 200, 120]]);

	//undo after each resize restored everything
	const before = await get_history_length(page);
	expect(await page.evaluate(() => window.Layers.Base_gui.modules['image/resize'].do_resize({
		width: '', height: '', width_percent: '', height_percent: '', mode: 'Basic', layers: 'All' }))).toBe(false);
	expect(await get_history_length(page)).toBe(before);
	expect(await page.evaluate(() => [window.AppConfig.layer.width, window.AppConfig.layer.height])).toEqual([100, 60]);
	expect(report.errors).toEqual([]);
});

test('resize: active layer enlarges canvas if it is the only layer and fills it, after crop', async ({ page }) => {
	const report = await setup(page, []);
	const get_sizes = () => page.evaluate(() => {
		const { WIDTH, HEIGHT, layers } = window.AppConfig;
		return [[WIDTH, HEIGHT], ...layers.map((layer) => [layer.x, layer.y, layer.width, layer.height])];
	});
	const resize = async (params) => {
		await page.evaluate((params) => window.Layers.Base_gui.modules['image/resize'].do_resize({
			width: '', height: '', width_percent: '', height_percent: '', mode: 'Basic', layers: 'Active', ...params }), params);
		await h.wait_idle(page);
		return get_sizes();
	};
	await page.evaluate(async () => {
		const gui_tools = window.Layers.Base_gui.GUI_tools;
		await gui_tools.activate_tool('crop');
		const crop = gui_tools.tools_modules.crop.object;
		Object.assign(crop.selection, { x: 100, y: 50, width: 200, height: 100 });
		await crop.on_params_update();
	});
	await h.wait_idle(page);
	const cropped = [[200, 100], [0, 0, 200, 100]];
	expect(await get_sizes()).toEqual(cropped);

	for (const params of [{ width_percent: 400 }, { width: 800 }, { width_percent: 400, mode: 'Lanczos' }]) {
		expect(await resize(params)).toEqual([[800, 400], [0, 0, 800, 400]]);
		await page.evaluate(() => window.State.undo_action());
		await h.wait_idle(page);
		expect(await get_sizes()).toEqual(cropped);
	}

	//smaller layer: canvas stays, also when layer that does not fill it is enlarged
	expect(await resize({ width_percent: 50 })).toEqual([[200, 100], [0, 0, 100, 50]]);
	expect(await resize({ width_percent: 400 })).toEqual([[200, 100], [0, 0, 400, 200]]);
	expect(report.errors).toEqual([]);
});

test('resize: stretched layer enlarges canvas after crop', async ({ page }) => {
	const report = await setup(page, []);
	const before = await h.wait_idle(page);
	//crop area does not match pixels of layer, so layer goes over the edges of document
	for (const scale of [3, 4, 10]) {
		const sizes = await page.evaluate(async (scale) => {
			const config = window.AppConfig;
			const canvas = document.createElement('canvas');
			canvas.width = Math.ceil(400 / scale);
			canvas.height = 300 / scale;
			Object.assign(config.layer, { link: canvas, width: 400, height: 300, width_original: canvas.width,
				height_original: canvas.height });
			window.Layers.invalidate_render_cache();
			const gui_tools = window.Layers.Base_gui.GUI_tools;
			await gui_tools.activate_tool('crop');
			const crop = gui_tools.tools_modules.crop.object;
			Object.assign(crop.selection, { x: 46, y: 35, width: 152, height: 113 });
			await crop.on_params_update();
			const is_over = config.layer.x < -1 || config.layer.y < -1;
			await window.Layers.Base_gui.modules['image/resize'].do_resize({ width: '', height: '', width_percent: 200,
				height_percent: '', mode: 'Basic', layers: 'Active' });
			return [is_over, config.WIDTH, config.HEIGHT];
		}, scale);
		expect(sizes, 'scale ' + scale).toEqual([true, 304, 226]);
		await h.wait_idle(page);
		await page.evaluate(async () => {
			await window.State.undo_action();
			await window.State.undo_action();
		});
		const after = await h.wait_idle(page);
		expect([after.document.width, after.document.height]).toEqual([before.document.width, before.document.height]);
	}
	expect(report.errors).toEqual([]);
});

test('crop: stretched layer still covers whole crop area', async ({ page }) => {
	//4 colored parts, borders between them are inside of crop area
	const report = await setup(page, [{ width: 40, height: 30, draw: `ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 40, 30);
		ctx.fillStyle = '#00ff00'; ctx.fillRect(12, 0, 28, 10);
		ctx.fillStyle = '#0000ff'; ctx.fillRect(0, 10, 12, 20);` }]);
	const get_document = (x, y, width, height) => page.evaluate(([x, y, width, height]) => {
		const canvas = document.createElement('canvas');
		canvas.width = window.AppConfig.WIDTH;
		canvas.height = window.AppConfig.HEIGHT;
		const ctx = canvas.getContext('2d');
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		return [...ctx.getImageData(x, y, width, height).data];
	}, [x, y, width, height]);

	//enlarged 10 times, and made smaller
	for (const [width, height] of [[400, 300], [30, 20]]) {
		await page.evaluate(([width, height]) => {
			Object.assign(window.AppConfig.layer, { width, height });
			window.Layers.invalidate_render_cache();
			window.AppConfig.need_render = true;
		}, [width, height]);
		const before = await h.wait_idle(page);
		//crop area does not match pixels of layer
		const area = width == 400 ? [45, 35, 152, 113] : [4, 3, 17, 13];
		const expected = await get_document(...area);
		await page.evaluate(async ([x, y, width, height]) => {
			const gui_tools = window.Layers.Base_gui.GUI_tools;
			await gui_tools.activate_tool('crop');
			const crop = gui_tools.tools_modules.crop.object;
			Object.assign(crop.selection, { x, y, width, height });
			await crop.on_params_update();
		}, area);
		const after = await h.wait_idle(page);
		expect([after.document.width, after.document.height]).toEqual(area.slice(2));

		const result = await get_document(0, 0, area[2], area[3]);
		const difference = expected.reduce((max, value, i) => Math.max(max, Math.abs(value - result[i])), 0);
		expect(difference, width + 'x' + height).toBeLessThanOrEqual(3);
		await h.check_undo_redo(page, before, after);
		await page.evaluate(() => window.State.undo_action());
		await h.wait_idle(page);
	}
	expect(report.errors).toEqual([]);
});

test('crop: layer outside of crop area is only moved', async ({ page }) => {
	const report = await setup(page, [{ x: 300, y: 20, width: 50, height: 40, draw: `ctx.fillStyle = '#ff0000';
		ctx.fillRect(0, 0, 50, 40);` }]);
	const before = await h.wait_idle(page);
	const layer = await page.evaluate(async () => {
		const gui_tools = window.Layers.Base_gui.GUI_tools;
		await gui_tools.activate_tool('crop');
		const crop = gui_tools.tools_modules.crop.object;
		Object.assign(crop.selection, { x: 10, y: 5, width: 200, height: 100 });
		await crop.on_params_update();
		const { x, y, width, height, link } = window.AppConfig.layer;
		return [x, y, width, height, link.width, link.height];
	});
	expect(layer).toEqual([290, 15, 50, 40, 50, 40]);
	await h.check_undo_redo(page, before, await h.wait_idle(page));
	expect(report.errors).toEqual([]);
});

test('resize: active vector layer', async ({ page }) => {
	await setup(page, []);
	const size = await page.evaluate(async () => {
		await window.Layers.insert({ name: 'Shape', type: 'rectangle', render_function: ['rectangle', 'render'], is_vector: true,
			x: 10, y: 10, width: 80, height: 40,
			params: { border_size: 0, border: false, fill: true, border_color: '#000000', fill_color: '#00ff00', radius: 0 } });
		await window.Layers.Base_gui.modules['image/resize'].do_resize({ width: 40, mode: 'Basic', layers: 'Active' });
		const { x, y, width, height } = window.AppConfig.layer;
		return [x, y, width, height];
	});
	expect(size).toEqual([10, 10, 40, 20]);
});

test('resize: brush, pencil, polygon, bezier and text layers are scaled with document', async ({ page }) => {
	const report = await setup(page, []);
	await page.evaluate(async () => {
		const shape_params = { size: 2, border_size: 0, border: false, fill: true, border_color: '#000000', fill_color: '#00ff00', radius: 0 };
		const insert = (layer) => window.Layers.insert({ is_vector: true, render_function: [layer.type, 'render'], ...layer });
		await insert({ name: 'Brush', type: 'brush', x: 20, y: 20, width: 100, height: 50,
			data: [[[0, 0, 6], [100, 0, 6], [100, 50, 6]]], params: { size: 6, pressure: false } });
		await insert({ name: 'Pencil', type: 'pencil', x: 40, y: 40, width: 20, height: 20,
			data: [[0, 0, 4], [20, 20, 4], null, [20, 0, 4]], params: { size: 4 } });
		await insert({ name: 'Polygon', type: 'polygon', x: 0, y: 0, width: null, height: null, rotate: null,
			data: [{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 60, y: 90 }], params: shape_params });
		await insert({ name: 'Bezier', type: 'bezier_curve', x: 100, y: 100, width: null, height: null, rotate: null,
			data: { start: { x: 0, y: 0 }, cp1: { x: 50, y: 0 }, cp2: { x: 50, y: 100 }, end: { x: 100, y: 100 } }, params: shape_params });
		await insert({ name: 'Text', type: 'text', x: 100, y: 100, width: 200, height: 80, rotate: 0,
			params: { boundary: 'box', kerning: 'metrics', text_direction: 'ltr', wrap_direction: 'ttb', halign: 'left', valign: 'top', wrap: 'word' },
			data: [[{ text: 'Hello', meta: { family: 'Arial', size: 30, stroke_size: 2, leading: 10, kerning: -2 } }]] });
	});
	await h.wait_idle(page);
	const resize = async (params) => {
		await page.evaluate((params) => window.Layers.Base_gui.modules['image/resize'].do_resize({
			width: '', height: '', width_percent: '', height_percent: '', mode: 'Basic', layers: 'All', ...params }), params);
		await h.wait_idle(page);
	};
	const get = (name) => page.evaluate((name) => {
		const { x, y, width, height, data } = window.AppConfig.layers.find((layer) => layer.name == name);
		return JSON.parse(JSON.stringify({ x, y, width, height, data }));
	}, name);

	await resize({ width_percent: 50 });
	expect(await page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT])).toEqual([200, 150]);
	expect(await get('Brush')).toEqual({ x: 10, y: 10, width: 50, height: 25, data: [[[0, 0, 3], [50, 0, 3], [50, 25, 3]]] });
	expect(await get('Pencil')).toEqual({ x: 20, y: 20, width: 10, height: 10, data: [[0, 0, 2], [10, 10, 2], null, [10, 0, 2]] });
	expect((await get('Polygon')).data).toEqual([{ x: 5, y: 5 }, { x: 55, y: 5 }, { x: 30, y: 45 }]);
	expect(await get('Bezier')).toMatchObject({ x: 100, y: 100,
		data: { start: { x: -50, y: -50 }, cp1: { x: -25, y: -50 }, cp2: { x: -25, y: 0 }, end: { x: 0, y: 0 } } });
	const text = await get('Text');
	expect([text.x, text.y, text.width, text.height]).toEqual([50, 50, 100, 40]);
	expect(text.data[0][0].meta).toEqual({ family: 'Arial', size: 15, stroke_size: 1, leading: 5, kerning: -1 });

	//text does not grow on repeated resize
	await resize({ width_percent: 200 });
	await resize({ width_percent: 50 });
	await resize({ width_percent: 200 });
	expect((await get('Text')).data[0][0].meta).toEqual({ family: 'Arial', size: 30, stroke_size: 2, leading: 10, kerning: -2 });
	expect(await get('Brush')).toMatchObject({ x: 20, y: 20, width: 100, height: 50 });
	expect(report.errors).toEqual([]);
});

test('resize: size limit, group and several selected layers', async ({ page }) => {
	const report = await setup(page, [
		{ width: 100, height: 60, x: 40, y: 20, draw: 'ctx.fillRect(0, 0, 100, 60);' },
		{ width: 50, height: 50, x: 200, y: 100, draw: 'ctx.fillRect(0, 0, 50, 50);' },
	]);
	const rects = () => page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.type == 'image')
		.map((layer) => [layer.x, layer.y, layer.width, layer.height]));
	const resize = (params) => page.evaluate((params) => window.Layers.Base_gui.modules['image/resize'].do_resize({
		width: '', height: '', width_percent: '', height_percent: '', mode: 'Basic', ...params }), params);

	//too big: nothing changes, one message
	const before = await get_history_length(page);
	expect(await resize({ width_percent: 5000, layers: 'All' })).toBe(false);
	expect(await get_history_length(page)).toBe(before);
	expect(await page.evaluate(() => [window.AppConfig.WIDTH, window.AppConfig.HEIGHT])).toEqual([400, 300]);

	//several selected layers: their box is resized, its top left corner stays
	await page.evaluate(() => {
		const images = window.AppConfig.layers.filter((layer) => layer.type == 'image');
		window.AppConfig.layer = images[1];
		window.Layers.set_extra_selection([images[2].id]);
	});
	await resize({ width_percent: 50, layers: 'Active' });
	await h.wait_idle(page);
	expect(await rects()).toEqual([[0, 0, 400, 300], [40, 20, 50, 30], [120, 60, 25, 25]]);
	await page.evaluate(() => window.State.undo_action());
	await h.wait_idle(page);

	//group: its layers are resized
	await page.evaluate(async () => {
		const config = window.AppConfig;
		const images = config.layers.filter((layer) => layer.type == 'image');
		await window.Layers.insert({ name: 'Group', type: 'group' });
		const group = config.layer;
		group.parent_id = 0;
		group.order = images[2].order + 1;
		images[1].parent_id = group.id;
		images[2].parent_id = group.id;
		window.Layers.set_extra_selection([]);
		window.Layers.invalidate_render_cache();
	});
	await resize({ width: 105, layers: 'Active' });
	await h.wait_idle(page);
	expect(await rects()).toEqual([[0, 0, 400, 300], [40, 20, 50, 30], [120, 60, 25, 25]]);
	expect(report.errors).toEqual([]);
});

test('valencia: color is applied', async ({ page }) => {
	await setup(page, [{ width: 100, height: 100, draw: 'ctx.fillRect(0, 0, 100, 100);' }]);
	await page.evaluate(() => window.Layers.Base_gui.modules['effects/instagram/valencia'].valencia());
	await h.wait_idle(page);
	const [[r, g, b, a]] = await get_pixels(page, [[50, 50]]);
	//black gets purple tint
	expect(r).toBeGreaterThan(g + 10);
	expect(b).toBeGreaterThan(g + 10);
	expect(a).toBe(255);
});

/**
 * runs function that changes active layer and waits until it is done, returns all its pixels as [r, g, b, a] list
 */
async function change_layer(page, module, method, ...args) {
	await page.evaluate(({ module, method, args }) => window.Layers.Base_gui.modules[module][method](...args), { module, method, args });
	await h.wait_idle(page);
	return page.evaluate(() => {
		const link = window.AppConfig.layer.link;
		const canvas = document.createElement('canvas');
		canvas.width = link.width;
		canvas.height = link.height;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(link, 0, 0);
		const data = ctx.getImageData(0, 0, link.width, link.height).data;
		return Array.from({ length: data.length / 4 }, (_, i) => [...data.subarray(i * 4, i * 4 + 4)]);
	});
}

test('auto adjust: each channel uses full range', async ({ page }) => {
	const report = await setup(page, [{ width: 101, height: 50, draw: `
		for (let x = 0; x <= 100; x++) {
			ctx.fillStyle = 'rgb(' + (50 + x) + ',' + (80 + x) + ',' + (100 + x) + ')';
			ctx.fillRect(x, 0, 1, 50);
		}` }]);
	const pixels = await change_layer(page, 'image/auto_adjust', 'auto_adjust');
	expect(pixels[0]).toEqual(BLACK);
	expect(pixels[100]).toEqual(WHITE);
	for (const value of pixels[50]) {
		expect(value).toBeGreaterThan(120);
	}
	await page.evaluate(() => window.State.undo_action());
	expect(await get_pixels(page, [[0, 0]])).toEqual([[50, 80, 100, 255]]);
	expect(report.errors).toEqual([]);
});

/**
 * adds image layer 50x50 to open document and makes it active, draw (code) is executed in page
 */
async function add_layer(page, draw) {
	await page.evaluate(async (draw) => {
		const canvas = document.createElement('canvas');
		canvas.width = 50;
		canvas.height = 50;
		new Function('ctx', draw)(canvas.getContext('2d'));
		await window.Layers.insert({ name: 'Test', type: 'image', data: canvas, width: 50, height: 50 });
	}, draw);
	await h.wait_idle(page);
}

test('auto contrast: same levels in all channels, colors keep their tint', async ({ page }) => {
	const report = await setup(page, [{ width: 101, height: 50, draw: `
		for (let x = 0; x <= 100; x++) {
			ctx.fillStyle = 'rgb(' + (50 + x) + ',' + (80 + x) + ',' + (100 + x) + ')';
			ctx.fillRect(x, 0, 1, 50);
		}` }]);
	const pixels = await change_layer(page, 'image/auto_adjust', 'auto_contrast');
	//darkest channel of darkest pixel becomes black, brightest of brightest white, blue tint stays
	expect(pixels[0][0]).toBe(0);
	expect(pixels[100][2]).toBe(255);
	expect(pixels[0][2]).toBeGreaterThan(pixels[0][0] + 50);
	expect(pixels[100][2]).toBeGreaterThan(pixels[100][0] + 50);
	expect(report.errors).toEqual([]);
});

test('auto adjust: dark image gets lighter midtones, one color and full range do not change', async ({ page }) => {
	//gray gradient with mostly dark values: black and white already used, only midtones change
	const report = await setup(page, [{ width: 256, height: 20, draw: `
		for (let x = 0; x < 256; x++) {
			const v = Math.round(x * x / 255);
			ctx.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
			ctx.fillRect(x, 0, 1, 20);
		}` }]);
	let pixels = await change_layer(page, 'image/auto_adjust', 'auto_adjust');
	expect(pixels[0]).toEqual(BLACK);
	expect(pixels[255]).toEqual(WHITE);
	expect(pixels[128][0]).toBeGreaterThan(64 + 5);
	for (const method of ['auto_adjust', 'auto_contrast']) {
		await page.evaluate(() => window.State.undo_action());
		pixels = await change_layer(page, 'image/auto_adjust', method);
		expect(pixels[128][0], method).toBeGreaterThan(64 + 5);
		expect(pixels[128][0], method).toBe(pixels[128][2]);
	}

	//one color: levels are limited, color does not change
	await add_layer(page, 'ctx.fillStyle = "rgb(100, 120, 140)"; ctx.fillRect(0, 0, 50, 50);');
	for (const method of ['auto_adjust', 'auto_contrast']) {
		pixels = await change_layer(page, 'image/auto_adjust', method);
		expect(pixels[0], method).toEqual([100, 120, 140, 255]);
	}

	//black and white: nothing to adjust, no history step
	await add_layer(page, 'ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 50, 50); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, 25, 50);');
	const before = await get_history_length(page);
	for (const method of ['auto_adjust', 'auto_contrast']) {
		await change_layer(page, 'image/auto_adjust', method);
		expect(await get_history_length(page), method).toBe(before);
	}
	expect(report.errors).toEqual([]);
});

//subject (gradient 32-160) on big background: background must not pull gamma to its limit. Value 96 before; only
//stretch (without gamma) gives 74 on white, 152 on black. Gamma at its limit gave 21 and 197.
for (const [background, min, max] of [['#fdfdfd', 60, 130], ['#020202', 130, 185]]) {
	test('auto adjust: background ' + background + ' does not change midtones of subject much', async ({ page }) => {
		const report = await setup(page, [{ width: 400, height: 300, draw: `
			ctx.fillStyle = '${background}';
			ctx.fillRect(0, 0, 400, 300);
			for (let x = 0; x <= 128; x++) {
				ctx.fillStyle = 'rgb(' + (32 + x) + ',' + (32 + x) + ',' + (32 + x) + ')';
				ctx.fillRect(140 + x, 60, 1, 180);
			}` }]);
		for (const method of ['auto_adjust', 'auto_contrast']) {
			const pixels = await change_layer(page, 'image/auto_adjust', method);
			const value = pixels[100 * 400 + 140 + 64][0];
			expect(value, method).toBeGreaterThan(min);
			expect(value, method).toBeLessThan(max);
			await page.evaluate(() => window.State.undo_action());
			await h.wait_idle(page);
		}
		expect(report.errors).toEqual([]);
	});
}

test('auto adjust: transparent layer and selection outside of layer change nothing', async ({ page }) => {
	const report = await setup(page, [{ width: 50, height: 50, draw: '' }]);
	const before = await get_history_length(page);
	await change_layer(page, 'image/auto_adjust', 'auto_adjust');
	expect(await get_history_length(page)).toBe(before);

	await add_layer(page, 'ctx.fillStyle = "rgb(100, 120, 140)"; ctx.fillRect(0, 0, 50, 50);');
	await page.evaluate(() => window.Selection.select_rect(200, 200, 30, 30));
	await h.wait_idle(page);
	const selected = await get_history_length(page);
	await change_layer(page, 'image/auto_adjust', 'auto_contrast');
	expect(await get_history_length(page)).toBe(selected);
	expect(report.errors).toEqual([]);
});

test('decrease colors: count of colors, exact colors, dithering, grey', async ({ page }) => {
	const report = await setup(page, [{ width: 128, height: 60, draw: `
		for (let x = 0; x < 128; x++) {
			ctx.fillStyle = 'rgb(' + x * 2 + ',' + (255 - x) + ',' + (x % 8) * 20 + ')';
			ctx.fillRect(x, 0, 1, 60);
		}` }]);
	async function run(params) {
		await page.evaluate(() => window.Layers.Base_gui.modules['image/decrease_colors'].decrease_colors());
		await page.evaluate((params) => {
			for (const [name, value] of Object.entries(params)) {
				const input = document.getElementById('pop_data_' + name);
				if (typeof value == 'boolean') input.checked = value;
				else input.value = value;
			}
			window.POP.save();
		}, params);
		await h.wait_idle(page);
		await page.waitForTimeout(300); //workers
		await h.wait_idle(page);
		const result = await page.evaluate(() => {
			const link = window.AppConfig.layer.link;
			const canvas = document.createElement('canvas');
			canvas.width = link.width;
			canvas.height = link.height;
			const ctx = canvas.getContext('2d');
			ctx.drawImage(link, 0, 0);
			const data = new Uint32Array(ctx.getImageData(0, 0, link.width, link.height).data.buffer);
			return [...new Set(data)].map((color) => [color & 255, color >> 8 & 255, color >> 16 & 255]);
		});
		await page.evaluate(() => window.State.undo_action());
		return result;
	}
	for (const dithering of [false, true]) {
		const colors = await run({ colors: 6, dithering });
		expect(colors.length).toBeGreaterThan(3);
		expect(colors.length).toBeLessThanOrEqual(6);
	}
	const grey = await run({ colors: 4, greyscale: true });
	expect(grey.length).toBeLessThanOrEqual(4);
	expect(grey.every(([r, g, b]) => r == g && g == b)).toBe(true);
	//all colors fit: nothing changes
	expect((await run({ colors: 256 })).length).toBe(128);
	expect(report.errors).toEqual([]);
});

test('histogram: only selected pixels are counted', async ({ page }) => {
	const report = await setup(page, [{ width: 100, height: 100, draw: `
		ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 50, 100);
		ctx.fillStyle = '#fff'; ctx.fillRect(50, 0, 50, 100);` }]);
	const read = () => page.evaluate(() => {
		window.Layers.Base_gui.modules['image/histogram'].histogram();
		const result = ['total', 'average', 'median'].map((name) => document.getElementById('histogram_' + name).textContent);
		window.POP.hide();
		return result;
	});
	const all = await read();
	expect(all[1]).toBe('127.5');
	await page.evaluate(() => window.Selection.select_rect(60, 10, 20, 20));
	const selected = await read();
	expect(selected.slice(1)).toEqual(['255', '255']);
	expect(parseInt(all[0].replace(/\D/g, ''))).toBe(parseInt(selected[0].replace(/\D/g, '')) * 25);
	expect(report.errors).toEqual([]);
});

test('histogram: feathered selection keeps colors, whole image', async ({ page }) => {
	const report = await setup(page, [{ width: 100, height: 100, draw: `
		ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, 100, 100);` }]);
	const read = (source) => page.evaluate((source) => {
		window.Layers.Base_gui.modules['image/histogram'].histogram();
		const select = document.getElementById('pop_data_source');
		select.value = source;
		select.dispatchEvent(new Event('change'));
		const result = ['total', 'average', 'deviation', 'median']
			.map((name) => document.getElementById('histogram_' + name).textContent);
		window.POP.hide();
		return result;
	}, source);
	await page.evaluate(async () => {
		await window.Selection.select_rect(20, 20, 40, 40);
		await window.Selection.feather(10);
	});
	//partly selected pixels count partly, but keep their color (no 0 or 255 from premultiplied alpha)
	for (const source of ['Layer', 'Image']) {
		const [total, average, deviation, median] = await read(source);
		expect([average, deviation, median]).toEqual(['128', '0', '128']);
		expect(Math.abs(parseInt(total) - 1600)).toBeLessThan(50);
	}
	await page.evaluate(() => window.Selection.select_rect(0, 0, 400, 300));
	//transparent part of document is not counted
	expect(await read('Image')).toEqual(['10000', '128', '0', '128']);
	expect(report.errors).toEqual([]);
});

test('color to alpha: looks the same over removed color', async ({ page }) => {
	const report = await setup(page, [{ width: 40, height: 10, draw: `
		['#ffffff', '#000000', '#ff0000', '#ff8080'].forEach((color, i) => {
			ctx.fillStyle = color;
			ctx.fillRect(i * 10, 0, 10, 10);
		});` }]);
	const pixels = await change_layer(page, 'tools/color_to_alpha', 'save', { color: '#ffffff', transparency: 0, opacity: 100 });
	expect(pixels[5][3]).toBe(0);
	expect(pixels[15]).toEqual(BLACK);
	expect(pixels[25]).toEqual(RED);
	expect(pixels[35]).toEqual([255, 0, 0, 127]);
	expect(report.errors).toEqual([]);
});

test('color to alpha: thresholds make near colors transparent and far colors opaque', async ({ page }) => {
	const report = await setup(page, [{ width: 30, height: 10, draw: `
		['#f0f0f0', '#ff8080', '#000000'].forEach((color, i) => {
			ctx.fillStyle = color;
			ctx.fillRect(i * 10, 0, 10, 10);
		});` }]);
	const pixels = await change_layer(page, 'tools/color_to_alpha', 'save', { color: '#ffffff', transparency: 10, opacity: 40 });
	expect(pixels[5][3]).toBe(0);
	expect(pixels[15]).toEqual([255, 128, 128, 255]);
	expect(pixels[25]).toEqual(BLACK);
	expect(report.errors).toEqual([]);
});

test('color to alpha: transparency threshold does not shift colors', async ({ page }) => {
	const report = await setup(page, [{ width: 10, height: 10, draw: `
		ctx.fillStyle = '#c89664';
		ctx.fillRect(0, 0, 10, 10);` }]);
	const pixels = await change_layer(page, 'tools/color_to_alpha', 'save', { color: '#ffffff', transparency: 30, opacity: 100 });
	//same color as with threshold 0, only alpha is lower
	const expected = [165, 82, 0, 112];
	pixels[5].forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(2));
	expect(report.errors).toEqual([]);
});

test('color to alpha: keep original colors changes only alpha', async ({ page }) => {
	const report = await setup(page, [{ width: 20, height: 10, draw: `
		['#ff8080', '#000000'].forEach((color, i) => {
			ctx.fillStyle = color;
			ctx.fillRect(i * 10, 0, 10, 10);
		});` }]);
	const pixels = await change_layer(page, 'tools/color_to_alpha', 'save',
		{ color: '#ffffff', transparency: 0, opacity: 100, keep_colors: true });
	const expected = [255, 128, 128, 127];
	pixels[5].forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(2));
	expect(pixels[15]).toEqual(BLACK);
	expect(report.errors).toEqual([]);
});

test('replace color: shades keep lightness, alpha is multiplied', async ({ page }) => {
	const report = await setup(page, [{ width: 50, height: 10, draw: `
		['#ff0000', '#800000', '#000000', '#ffffff', 'rgba(255, 0, 0, 0.5)'].forEach((color, i) => {
			ctx.fillStyle = color;
			ctx.fillRect(i * 10, 0, 10, 10);
		});` }]);
	const pixels = await change_layer(page, 'tools/replace_color', 'save',
		{ target: '#ff0000', replacement: '#0000ff', power: 20, alpha: 255, mode: 'Advanced' });
	expect(pixels[5]).toEqual([0, 0, 255, 255]);
	expect(pixels[15]).toEqual([0, 0, 128, 255]);
	expect(pixels[25]).toEqual(BLACK);
	expect(pixels[35]).toEqual(WHITE);
	expect(pixels[45]).toEqual([0, 0, 255, 128]);
	await page.evaluate(() => window.State.undo_action());
	const faded = await change_layer(page, 'tools/replace_color', 'save',
		{ target: '#ff0000', replacement: '#0000ff', power: 20, alpha: 128, mode: 'Simple' });
	expect(faded[5]).toEqual([0, 0, 255, 128]);
	expect(faded[45]).toEqual([0, 0, 255, 64]);
	expect(report.errors).toEqual([]);
});

test('bulge / pinch: size of circle changes, Alt switches mode', async ({ page }) => {
	const report = await setup(page, [{ width: 200, height: 200, draw: `
		ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 200, 200);
		ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(100, 100, 25, 0, Math.PI * 2); ctx.fill();` }]);
	const count = () => page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 200;
		const ctx = canvas.getContext('2d');
		ctx.drawImage(window.AppConfig.layer.link, 0, 0);
		const data = ctx.getImageData(0, 0, 200, 200).data;
		return { dark: data.filter((value, i) => i % 4 == 0 && value < 128).length, corner: data[0], alpha: Math.min(...data.filter((v, i) => i % 4 == 3)) };
	});
	const before = await count();
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('bulge_pinch'));
	const place = await page.evaluate(() => {
		const canvas_el = document.getElementById('canvas_minipaint');
		const border = canvas_el.getBoundingClientRect();
		const rect = { left: border.left + canvas_el.clientLeft, top: border.top + canvas_el.clientTop, x: border.left + canvas_el.clientLeft, y: border.top + canvas_el.clientTop };
		const start = window.Layers.get_world_coords(0, 0);
		return { x: rect.x + (100 - start.x) * window.AppConfig.ZOOM, y: rect.y + (100 - start.y) * window.AppConfig.ZOOM };
	});
	for (const alt of [false, true]) {
		const history = await get_history_length(page);
		await page.mouse.move(place.x, place.y);
		if (alt) await page.keyboard.down('Alt');
		await page.mouse.down();
		await page.waitForTimeout(400);
		await page.mouse.up();
		if (alt) await page.keyboard.up('Alt');
		await h.wait_idle(page);
		const after = await count();
		if (alt) expect(after.dark).toBeLessThan(before.dark * 0.9);
		else expect(after.dark).toBeGreaterThan(before.dark * 1.1);
		expect([after.corner, after.alpha]).toEqual([255, 255]);
		expect(await get_history_length(page)).toBe(history + 1);
		await page.evaluate(() => window.State.undo_action());
		expect((await count()).dark).toBe(before.dark);
	}
	expect(report.errors).toEqual([]);
});

test('flip: rotated layer is mirrored as it is seen', async ({ page }) => {
	//center of layer is at 120, 110. Its top left quarter is red
	const report = await setup(page, [{ width: 40, height: 20, x: 100, y: 100,
		draw: 'ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 40, 20); ctx.fillStyle = "#f00"; ctx.fillRect(0, 0, 20, 10);' }]);
	//center of red part, relative to center of layer
	for (const [rotate, x, y] of [[0, -10, -5], [90, 5, -10], [180, 10, 5], [270, -5, 10], [20, -6, -6]]) {
		await page.evaluate((rotate) => {
			window.AppConfig.layer.rotate = rotate;
			window.Layers.invalidate_render_cache();
			window.Selection.select_rect(119, 95, 10, 10);
		}, rotate);
		const start = await h.wait_idle(page);
		for (const [mode, sx, sy] of [['horizontal', -1, 1], ['vertical', 1, -1]]) {
			await page.evaluate((mode) => window.Layers.Base_gui.modules['image/flip'][mode](), mode);
			const end = await h.wait_idle(page);
			const result = await page.evaluate((points) => {
				const canvas = document.createElement('canvas');
				canvas.width = window.AppConfig.WIDTH;
				canvas.height = window.AppConfig.HEIGHT;
				const ctx = canvas.getContext('2d');
				window.Layers.convert_layers_to_canvas(ctx, null, false);
				return points.map(([x, y]) => [...ctx.getImageData(120 + x, 110 + y, 1, 1).data]);
			}, [[x * sx, y * sy], [-x * sx, y * sy], [x * sx, -y * sy], [-x * sx, -y * sy]]);
			expect(result, mode + ' ' + rotate).toEqual([RED, WHITE, WHITE, WHITE]);
			if (rotate % 90 == 0) {
				//selection follows it
				const bounds = await page.evaluate(() => window.Selection.get_bounds());
				expect(bounds, 'selection ' + mode + ' ' + rotate).toEqual({
					x: mode == 'horizontal' ? 111 : 119, y: mode == 'vertical' ? 115 : 95, width: 10, height: 10 });
			}
			await h.check_undo_redo(page, start, end);
			await page.evaluate(() => window.State.undo_action());
			await h.wait_idle(page);
		}
	}
	expect(report.errors).toEqual([]);
});
