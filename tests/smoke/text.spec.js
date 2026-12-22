/*
 * Text tool: typing, right to left text, style of letters, input with IME, undo while typing, layers without text.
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
		const canvas_el = document.getElementById('canvas_minipaint');
		const border = canvas_el.getBoundingClientRect();
		const rect = { left: border.left + canvas_el.clientLeft, top: border.top + canvas_el.clientTop, x: border.left + canvas_el.clientLeft, y: border.top + canvas_el.clientTop };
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

/**
 * sets lines of active layer
 */
const set_text = (page, lines, params = {}) => page.evaluate(([lines, params]) => {
	const layer = window.AppConfig.layer;
	layer.data = lines.map((line) => [{ text: line, meta: {} }]);
	layer.params = { ...layer.params, ...params };
	layer._needs_update_data = true;
	window.AppConfig.need_render_changed_params = true;
	window.AppConfig.need_render = true;
}, [lines, params]);

const RTL_TEXTS = [
	'שלום עולם', 'שלום, עולם!', 'מחיר: 25.50$ (כולל מע"מ)', 'אני אוהב miniPaint 4.16 מאוד', 'שָׁלוֹם', 'abc שלום (אבג) def',
	'מספר 12-34 [abc] סוף', 'English only.', 'תאריך 2024/01/02', 'הפונקציה foo(bar) כאן',
	'مرحبا بالعالم', 'السلام عليكم، لا إله', 'السعر 100 درهم (Test)', 'مُحَمَّد', 'پژوهش گفتگو ۱۲۳', 'ab مرحبا 12-34 cd', 'سؤال؟ جزء',
];

test('right to left: same result as browser draws', async ({ page }, info) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.type('a');
	const results = [];
	for (const direction of ['rtl', 'ltr']) {
		for (const text of RTL_TEXTS) {
			await set_text(page, [text], { text_direction: direction });
			results.push(await edit(page, `
				const [text, direction] = ${JSON.stringify([text, direction])};
				const make = (draw) => {
					const canvas = document.createElement('canvas');
					canvas.width = 900;
					canvas.height = 80;
					const ctx = canvas.getContext('2d', { willReadFrequently: true });
					draw(ctx);
					return ctx.getImageData(0, 0, 900, 80).data;
				};
				const place = [layer.x, layer.y];
				layer.x = 9;
				layer.y = 9;
				editor.hasValueChanged = true;
				let baseline;
				const own = make((ctx) => {
					editor.calculate_text_placement(ctx, layer);
					editor.render(ctx, layer);
					baseline = Math.round(10 + editor.lineRenderInfo.wrapSizes[0].baseline);
				});
				let width;
				const native = make((ctx) => {
					ctx.font = '40px Arial';
					ctx.fillStyle = '#008800';
					ctx.direction = direction;
					ctx.textAlign = 'left';
					width = ctx.measureText(text).width;
					ctx.fillText(text, 10, baseline);
				});
				[layer.x, layer.y] = place;
				const offsets = editor.lineRenderInfo.lines[0].wraps[0].characterOffsets;
				let ink = 0;
				let different = 0;
				for (let i = 3; i < own.length; i += 4) {
					if (native[i] > 128) ink++;
					if (Math.abs(native[i] - own[i]) > 128) different++;
				}
				return { direction, text, width: Math.round(Math.abs(width - offsets[offsets.length - 1])), different: Math.round(different / ink * 100) };`));
		}
	}
	await info.attach('results', { body: JSON.stringify(results, null, '\t') });
	expect(results.filter((item) => item.width > 3 || item.different > 12)).toEqual([]);
	expect(report.errors).toEqual([]);
});

test('right to left: direction in top bar, typing, cursor, mouse, undo', async ({ page }) => {
	const report = await setup(page);
	const state = () => edit(page, 'return [layer.params.text_direction, layer.params.halign]');
	const position = () => edit(page, 'return editor.selection.get_position().character');
	const press = async (...keys) => {
		const result = [];
		for (const key of keys) {
			await page.keyboard.press(key);
			result.push(await position());
		}
		return result;
	};
	await click(page, 200, 100);
	await page.keyboard.type('אב ab');
	await page.keyboard.press('Escape');
	const before = await h.wait_idle(page);
	await page.evaluate(() => {
		const select = document.querySelector('#action_attributes #text_direction');
		select.value = 'rtl';
		select.dispatchEvent(new Event('change', { bubbles: true }));
	});
	const after = await h.wait_idle(page);
	expect(await state()).toEqual(['rtl', 'right']);
	await h.check_undo_redo(page, before, after);

	//on screen: ab בא
	await page.evaluate((id) => document.getElementById(id).focus(), INPUT);
	expect(await press('Home')).toEqual([0]);
	expect(await press('ArrowLeft', 'ArrowLeft')).toEqual([1, 2]);
	expect((await press('End', 'Home', 'End')).pop()).toBe(5);
	const visited = new Set(await press('Home', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'));
	expect(visited.size).toBeGreaterThanOrEqual(5);

	//mouse: the first letter is on the right
	const [x, y, width, height] = await edit(page, 'return [layer.x, layer.y, layer.width, layer.height]');
	await click(page, x + width - 2, y + height / 2);
	expect(await position()).toBe(0);
	await page.keyboard.type('ג');
	expect((await get_layers(page))[0].text).toBe('גאב ab');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Control+ArrowLeft');
	expect(await position()).toBe(2);

	//lines, and the next layer
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('ד');
	expect(await press('Home', 'ArrowRight')).toEqual([0, 5]);
	await page.keyboard.press('Escape');
	await click(page, 300, 250);
	expect(await state()).toEqual(['rtl', 'right']);
	await page.keyboard.type('א');
	expect((await get_layers(page)).map((layer) => layer.text)).toEqual(['אב ab\nד', 'א']);
	expect(report.errors).toEqual([]);
});

test('right to left: text in box is aligned to the right, spans of one word are joined', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.type('a');
	await page.keyboard.press('Escape');
	await set_text(page, ['שלום עולם שלום'], { text_direction: 'rtl', halign: 'right', boundary: 'box' });
	await edit(page, 'layer.width = 150; layer.height = 150;');
	await h.wait_idle(page);
	const lines = await edit(page, `return editor.lineRenderInfo.lines[0].wraps.map((wrap) =>
		[editor.get_wrap_text(wrap), Math.round(wrap.boxes[0].right), wrap.boxes[0].left > wrap.boxes[3].left])`);
	expect(lines).toEqual([['שלום ', 150, true], ['עולם ', 150, true], ['שלום', 150, true]]);

	const widths = await edit(page, `
		const measure = (spans) => {
			layer.data = [spans.map((text, i) => ({ text, meta: { fill_color: i ? '#ff0000' : '#000000' } }))];
			layer.params = { ...layer.params, boundary: 'dynamic' };
			layer._needs_update_data = true;
			tool.get_editor(layer).calculate_text_placement(document.createElement('canvas').getContext('2d'), layer);
			return editor.lineRenderInfo.lines[0].wraps[0].characterOffsets[5];
		};
		return [measure(['مرحبا']), measure(['مر', 'حبا']), measure(['مرح', 'با'])];`);
	expect(widths[1]).toBeCloseTo(widths[0], 3);
	expect(widths[2]).toBeCloseTo(widths[0], 3);

	//the same letters in one and in two spans, placed several times
	const places = await edit(page, `
		const measure = (spans) => {
			layer.data = [spans.map((text, i) => ({ text, meta: { underline: i === 1 } }))];
			layer._needs_update_data = true;
			tool.get_editor(layer).calculate_text_placement(document.createElement('canvas').getContext('2d'), layer);
			return editor.lineRenderInfo.lines[0].wraps[0].boxes.map((box) => Math.round(box.left));
		};
		return [['مرحبا بالعالم'], ['مرحبا ', 'بالعالم'], ['مرحبا ', 'بالعالم'], ['مرحبا بال', 'عالم']].map(measure);`);
	expect(places[0].length).toBe(13);
	for (const item of places) {
		expect(item).toEqual(places[0]);
	}
	expect(report.errors).toEqual([]);
});

test('selected letters and cursor are visible on layer with effects or mask', async ({ page }) => {
	const report = await setup(page);
	await click(page, 100, 100);
	await page.keyboard.type('abc');
	await h.wait_idle(page);
	//how many values of screen pixels change when all letters are selected. Compared in page, pixels are big.
	const count_changes = () => page.evaluate(async () => {
		const canvas = document.getElementById('canvas_minipaint');
		const layer = window.AppConfig.layer;
		const { selection } = window.Layers.Base_gui.GUI_tools.tools_modules.text.object.get_editor(layer);
		const get_pixels = async () => {
			window.AppConfig.need_render = true;
			while (window.AppConfig.need_render) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
			}
			return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
		};
		const compare = async () => {
			selection.set_position(0, 0);
			const before = await get_pixels();
			selection.set_position(0, 3, true);
			const after = await get_pixels();
			return before.reduce((sum, value, i) => sum + (value !== after[i] ? 1 : 0), 0);
		};
		const selected = await compare();
		layer.visible = false;
		const hidden = await compare();
		layer.visible = true;
		return { selected, hidden };
	});
	const plain = await count_changes();
	expect(plain.selected).toBeGreaterThan(100);
	expect(plain.hidden).toBe(0);

	const cases = {
		styles: "layer.styles = { stroke: { enabled: true, size: 3, color: '#ff0000' } }",
		filter: "layer.styles = null; layer.filters = [{ id: 1, name: 'blur', params: { value: 2 } }]",
		mask: `layer.filters = []; const mask = document.createElement('canvas');
			mask.width = layer.width; mask.height = layer.height; layer.mask = mask; layer.mask_enabled = true;
			layer.mask_x = layer.x; layer.mask_y = layer.y`,
	};
	for (const [name, code] of Object.entries(cases)) {
		await edit(page, code);
		const result = await count_changes();
		expect(result.selected, name).toBeGreaterThan(plain.selected / 2);
		expect(result.hidden, name).toBe(0);
	}
	expect(report.errors).toEqual([]);
});
