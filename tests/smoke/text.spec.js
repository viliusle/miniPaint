/*
 * Text tool: typing, style of letters, input with IME, undo while typing, layers without text.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const INPUT = 'text_tool_keyboard_input';

async function setup(page) {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		window.AppConfig.SNAP = false;
		await window.Layers.insert({ name: 'Empty', type: null });
		await window.Layers.Base_gui.GUI_tools.activate_tool('text');
	});
	await h.wait_idle(page);
	return report;
}

async function click(page, x, y) {
	const point = await page.evaluate(([x, y]) => {
		const rect = document.getElementById('canvas_minipaint').getBoundingClientRect();
		const start = window.Layers.get_world_coords(0, 0);
		const zoom = window.AppConfig.ZOOM;
		return [Math.round(rect.x + (x - start.x) * zoom), Math.round(rect.y + (y - start.y) * zoom)];
	}, [x, y]);
	await page.mouse.move(...point);
	await page.mouse.down();
	await page.mouse.up();
	await h.wait_idle(page);
}

/**
 * runs code with active text layer and its editor
 */
const edit = (page, code) => page.evaluate((code) => {
	const tool = window.Layers.Base_gui.GUI_tools.tools_modules.text.object;
	const layer = window.AppConfig.layer;
	const result = new Function('tool', 'layer', 'editor', code)(tool, layer, tool.get_editor(layer));
	window.AppConfig.need_render = true;
	return result;
}, code);

/**
 * text of active layer: lines of [text, style], without default color and size (size depends on document)
 */
const get_lines = async (page) => {
	const lines = await page.evaluate(() => JSON.parse(JSON.stringify(window.AppConfig.layer.data)));
	return lines.map((line) => line.map(({ text, meta: { fill_color, size, ...meta } }) => {
		expect([undefined, '#000000']).toContain(fill_color);
		return [text, meta];
	}));
};

const get_layers = (page) => page.evaluate(() => window.AppConfig.layers.filter((layer) => layer.type == 'text')
	.map((layer) => ({ id: layer.id, text: layer.data.map((line) => line.map((span) => span.text).join('')).join('\n') })));

const select_layer = (page, id) => page.locator('#layers .item .layer_name[data-id="' + id + '"], #layers .item[data-id="' + id + '"]').first().click();

const is_typing = (page) => page.evaluate((id) => document.activeElement.id == id, INPUT);

const bold = (page) => page.locator('#action_attributes #bold').click();

test('style for next letters: new line and pasted lines keep old text', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.type('abc');
	await page.keyboard.press('Control+b');
	await page.keyboard.press('Enter');
	await page.keyboard.type('def');
	expect(await get_lines(page)).toEqual([[['abc', {}], ['', { bold: true }]], [['def', { bold: true }]]]);

	await page.keyboard.press('Control+b');
	await page.keyboard.insertText('1\n2\n3');
	expect((await get_layers(page))[0].text).toBe('abc\ndef1\n2\n3');
	expect(report.errors).toEqual([]);
});

test('style is applied to active layer, selection can start at the end of line', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 60);
	await page.keyboard.type('one');
	await page.keyboard.press('Control+a');
	await click(page, 250, 220);
	await page.keyboard.type('two');
	const [one, two] = (await get_layers(page)).map((layer) => layer.id);
	await select_layer(page, one);
	await h.wait_idle(page);
	expect(await page.evaluate(() => window.AppConfig.layer.id)).toBe(one);
	await bold(page);
	await h.wait_idle(page);
	expect(await get_lines(page)).toEqual([[['one', { bold: true }]]]);
	expect(await get_layers(page)).toEqual([{ id: one, text: 'one' }, { id: two, text: 'two' }]);

	await edit(page, 'layer.data = [["aa"], ["bb"], ["cc"]].map(([text]) => [{ text, meta: {} }]); layer._needs_update_data = true;'
		+ 'tool.get_editor(layer); editor.selection.set_position(0, 2); editor.selection.set_position(2, 1, true);');
	await bold(page);
	await h.wait_idle(page);
	const is_bold = await get_lines(page);
	expect(is_bold[0]).toEqual([['aa', {}]]);
	expect(is_bold[1][0][0]).toBe('bb');
	expect(is_bold[1][0][1].bold).toBe(is_bold[2][0][1].bold);
	expect(is_bold[1][0][1]).toHaveProperty('bold');
	expect(is_bold[2].map(([text]) => text)).toEqual(['c', 'c']);
	expect(is_bold[2][1][1]).toEqual({});
	expect(report.errors).toEqual([]);
});

test('text of two layers: click from one to other saves the first one', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 60);
	await page.keyboard.type('one');
	await page.evaluate(() => document.activeElement.blur());
	await click(page, 250, 220);
	await page.keyboard.type('two');
	const before = await h.wait_idle(page);
	await page.keyboard.type('!!');
	await click(page, 100, 60);
	expect((await get_layers(page)).map((layer) => layer.text)).toEqual(['one', 'two!!']);
	await page.evaluate(() => document.activeElement.blur());
	const after = await h.wait_idle(page);
	expect(after.history).toBeGreaterThan(before.history);
	await page.evaluate(() => window.State.go_to(0));
	await h.wait_idle(page);
	await page.evaluate(() => window.State.go_to(window.State.action_history.length));
	await h.wait_idle(page);
	expect((await get_layers(page)).map((layer) => layer.text)).toEqual(['one', 'two!!']);
	expect(report.errors).toEqual([]);
});

test('style of next layer: buttons pressed before click, other layers are not changed', async ({ page }) => {
	const report = await setup(page);
	await page.evaluate(() => window.Layers.insert({ type: 'rectangle', x: 300, y: 200, width: 50, height: 50,
		render_function: ['rectangle', 'render'], params: {} }));
	await h.wait_idle(page);
	for (const id of ['bold', 'italic', 'underline', 'strikethrough']) {
		await page.locator('#action_attributes #' + id).click();
	}
	expect(await page.evaluate(() => [window.AppConfig.layer.type, window.AppConfig.layer.data])).toEqual(['rectangle', null]);
	await click(page, 100, 100);
	await page.keyboard.type('New');
	expect(await get_lines(page)).toEqual([[['New', { bold: true, italic: true, underline: true, strikethrough: true }]]]);
	expect(report.errors).toEqual([]);
});

test('style without selection: whole layer, one step in history', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.type('Hello');
	const size = page.locator('#action_attributes #size input');
	await size.click();
	const before = await h.wait_idle(page);
	await size.fill('80');
	await size.fill('85');
	const after = await h.wait_idle(page);
	expect(await edit(page, 'return layer.data[0].map((span) => [span.text, span.meta.size])')).toEqual([['Hello', 85]]);
	expect(after.history).toBe(before.history + 1);
	await h.check_undo_redo(page, before, after);
	expect(report.errors).toEqual([]);
});

test('IME: keeps style, replaces selection, is undoable', async ({ page }) => {
	const report = await setup(page);
	const client = await page.context().newCDPSession(page);
	const compose = async (...steps) => {
		for (const text of steps) {
			await client.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
		}
		await client.send('Input.insertText', { text: steps[steps.length - 1] });
	};
	await click(page, 100, 100);
	await page.keyboard.type('red');
	await page.keyboard.press('Control+a');
	await page.keyboard.press('Control+b');
	await page.keyboard.press('End');
	await compose('に', 'にほ', '日本');
	expect(await get_lines(page)).toEqual([[['red日本', { bold: true }]]]);
	await page.keyboard.type('!');
	expect((await get_layers(page))[0].text).toBe('red日本!');

	await page.keyboard.press('Control+a');
	await compose('ご', '語');
	expect((await get_layers(page))[0].text).toBe('語');
	await page.keyboard.press('Control+z');
	expect((await get_layers(page))[0].text).toBe('red日本!');
	expect(report.errors).toEqual([]);
});

test('emoji is one letter', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.insertText('A😀👨‍👩‍👧B');
	await h.wait_idle(page);
	//emoji has colors, text is black
	expect(await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		canvas.width = window.AppConfig.WIDTH;
		canvas.height = window.AppConfig.HEIGHT;
		const ctx = canvas.getContext('2d');
		window.Layers.convert_layers_to_canvas(ctx, null, false);
		const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
		return data.some((value, i) => i % 4 == 0 && value - data[i + 2] > 100);
	})).toBe(true);
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('Backspace');
	expect((await get_layers(page))[0].text).toBe('A😀B');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('Delete');
	expect((await get_layers(page))[0].text).toBe('AB');
	expect(report.errors).toEqual([]);
});

test('click on rotated and on hidden text', async ({ page }) => {
	const report = await setup(page);
	await click(page, 200, 150);
	await page.keyboard.type('Hello World');
	const [x, y, width, height] = await edit(page, 'layer.rotate = 90; return [layer.x, layer.y, layer.width, layer.height];');
	await page.keyboard.press('Escape');
	await h.wait_idle(page);
	//text goes down from its center
	await click(page, x + width / 2, y + height / 2 + width / 2 - 3);
	expect((await get_layers(page)).length).toBe(1);
	expect(await edit(page, 'return editor.selection.get_position().character')).toBe(11);

	await page.keyboard.press('Escape');
	await edit(page, 'layer.rotate = 0; layer.visible = false;');
	await h.wait_idle(page);
	await click(page, x + width / 2, y + height / 2);
	await page.keyboard.type('new');
	expect((await get_layers(page)).map((layer) => layer.text)).toEqual(['Hello World', 'new']);
	expect(report.errors).toEqual([]);
});

test('long word is not cut in "Word" mode, kerning and names of fonts', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.type('Incomprehensibilities of it');
	await page.keyboard.press('Escape');
	await edit(page, 'layer.params = { ...layer.params, boundary: "box", wrap: "word" }; layer.width = 100; layer.height = 60;'
		+ 'window.AppConfig.need_render_changed_params = true;');
	await h.wait_idle(page);
	expect(await edit(page, 'return editor.lineRenderInfo.lines[0].wraps.map((wrap) => [editor.get_wrap_text(wrap), wrap.characterOffsets.length])'))
		.toEqual([['Incomprehensibilities ', 23], ['of it', 6]]);

	const [used, real] = await edit(page, `
		const ctx = document.createElement('canvas').getContext('2d');
		ctx.font = 'bold 40px Arial';
		const metrics = editor.get_span_font_metrics({ meta: { size: 40 } });
		metrics.get_kerning_offset('T', 'o');
		return [metrics.get_kerning_offset('T', 'o', { bold: true }),
			ctx.measureText('To').width - ctx.measureText('T').width - ctx.measureText('o').width];`);
	expect(used).toBeCloseTo(real, 3);

	//invalid name would leave previous font of canvas
	const fonts = await edit(page, `
		const fonts = [];
		const ctx = document.createElement('canvas').getContext('2d');
		const descriptor = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font');
		Object.defineProperty(ctx, 'font', { get() { return descriptor.get.call(this); }, set(value) { descriptor.set.call(this, value); fonts.push(this.font); } });
		layer.data = [[{ text: 'a', meta: { family: 'Press Start 2P' } }, { text: 'b', meta: { family: 'Monospace', bold: true } }]];
		layer._needs_update_data = true;
		tool.get_editor(layer).calculate_text_placement(ctx, layer);
		return fonts;`);
	expect(fonts).toEqual(['40px "Press Start 2P"', 'bold 40px monospace'].map((font) => expect.stringMatching(new RegExp(font, 'i'))));
	expect(report.errors.filter((error) => !/font|ERR_|Failed to load/i.test(error))).toEqual([]);
});

test('layer without text is removed', async ({ page }) => {
	const report = await setup(page);
	const before = await h.wait_idle(page);
	await click(page, 100, 100);
	await click(page, 250, 200);
	await click(page, 300, 50);
	expect((await get_layers(page)).length).toBe(1);
	await page.keyboard.press('Escape');
	const after = await h.wait_idle(page);
	expect(after.document).toEqual(before.document);
	expect(after.history).toBe(before.history);

	//used again after Bold, then user leaves the tool
	await click(page, 100, 100);
	await bold(page);
	expect((await get_layers(page)).length).toBe(1);
	await click(page, 250, 200);
	await page.keyboard.type('a');
	expect(await get_lines(page)).toEqual([[['a', { bold: true }]]]);
	const typed = await h.wait_idle(page);
	await click(page, 300, 50);
	expect((await get_layers(page)).length).toBe(2);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('select'));
	await h.wait_idle(page);
	expect((await get_layers(page)).map((layer) => layer.text)).toEqual(['a']);
	//undo of everything, also of removed layer
	const last = await h.wait_idle(page);
	await page.evaluate(() => window.State.go_to(0));
	await h.wait_idle(page);
	await page.evaluate(() => window.State.go_to(window.State.action_history.length));
	expect((await h.wait_idle(page)).document).toEqual(last.document);
	expect(typed.document.layers.length).toBe(1);

	//other layer is clicked in panel
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('text'));
	await click(page, 100, 60);
	expect((await get_layers(page)).length).toBe(2);
	const id = (await get_layers(page))[0].id;
	await select_layer(page, id);
	await page.waitForTimeout(150);
	await h.wait_idle(page);
	expect((await get_layers(page)).map((layer) => layer.text)).toEqual(['a']);
	expect(await page.evaluate(() => window.AppConfig.layer.id)).toBe(id);
	expect(report.errors).toEqual([]);
});

test('keys: undo while typing, words, Escape, Cmd, Caps Lock', async ({ page }) => {
	const report = await setup(page);
	const text = async () => (await get_layers(page))[0]?.text;
	await click(page, 100, 100);
	await page.keyboard.type('Hello big world');
	await page.keyboard.press('Control+Backspace');
	expect(await text()).toBe('Hello big ');
	await page.keyboard.press('Control+z');
	expect(await text()).toBe('Hello big world');
	await page.keyboard.press('Control+z');
	expect(await text()).toBe('Hello big');
	await page.keyboard.press('Control+y');
	expect(await text()).toBe('Hello big world');
	await page.keyboard.press('Home');
	await page.keyboard.press('Control+Delete');
	expect((await text()).trim()).toBe('big world');

	//text that is saved in history already
	await page.keyboard.press('Control+a');
	await page.keyboard.press('Control+b');
	await h.wait_idle(page);
	expect((await get_lines(page))[0][0][1].bold).toBe(true);
	await page.keyboard.press('Control+z');
	await h.wait_idle(page);
	expect((await get_lines(page))[0][0][1].bold).toBe(undefined);
	expect(await is_typing(page)).toBe(true);
	await page.keyboard.press('Control+z');
	await h.wait_idle(page);
	expect(await text()).toBe('');
	await page.keyboard.press('Control+Shift+z');
	await h.wait_idle(page);
	expect((await text()).trim()).toBe('big world');

	for (const init of [{ key: 'A', ctrlKey: true }, { key: 'a', metaKey: true }, { key: 'ф', code: 'KeyA', ctrlKey: true }]) {
		await page.keyboard.press('End');
		await page.evaluate(([id, init]) => document.getElementById(id)
			.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })), [INPUT, init]);
		expect(await edit(page, 'return editor.selection.get_text().trim()'), init.key).toBe('big world');
	}

	await page.keyboard.press('Escape');
	expect(await is_typing(page)).toBe(false);
	await h.wait_idle(page);

	//first step of history: nothing is left to type in
	await click(page, 300, 250);
	await page.keyboard.press('Control+z');
	await h.wait_idle(page);
	expect(await is_typing(page)).toBe(false);
	expect((await get_layers(page)).length).toBe(1);
	expect(report.errors).toEqual([]);
});

test('default size depends on image, until user changes it', async ({ page }) => {
	const report = await setup(page);
	const size = () => page.evaluate(() => window.AppConfig.TOOLS.find((tool) => tool.name == 'text').attributes.size);
	const open = (width, height) => page.evaluate(async ([width, height]) => {
		Object.assign(window.AppConfig, { WIDTH: width, HEIGHT: height });
		await window.Layers.Base_gui.GUI_tools.activate_tool('select');
		await window.Layers.Base_gui.GUI_tools.activate_tool('text');
	}, [width, height]);
	expect(await page.evaluate(() => window.AppConfig.TOOL.attributes.fill)).toBe('#000000');
	await open(4000, 3000);
	expect(await size()).toBe(200);
	await expect(page.locator('#action_attributes #size input')).toHaveValue('200');
	await open(300, 200);
	expect(await size()).toBe(40);
	await page.locator('#action_attributes #size input').fill('25');
	await open(4000, 3000);
	expect(await size()).toBe(25);
	expect(report.errors).toEqual([]);
});
