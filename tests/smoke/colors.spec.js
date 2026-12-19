/*
 * Colors panel (core/gui/gui-colors.js) and color picker dialog: hex input, alpha, exact values, swatches, recent colors.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const get_color = (page) => page.evaluate(() => [window.AppConfig.COLOR, window.AppConfig.ALPHA]);
const get_swatches = (page) => page.evaluate(() => window.AppConfig.swatches.default);
const get_recent = (page) => page.evaluate(() => window.AppConfig.swatches.recent);
const set_color = (page, definition) => page.evaluate((definition) => {
	window.Layers.Base_gui.GUI_colors.set_color(definition);
}, definition);
const toggle = (page, section) => page.locator('#toggle_color_' + section + '_section_button').click();

async function draw(page, tool) {
	await page.evaluate((tool) => window.Layers.Base_gui.GUI_tools.activate_tool(tool), tool);
	const box = await page.locator('#canvas_minipaint').boundingBox();
	await page.mouse.move(box.x + 50, box.y + 50);
	await page.mouse.down();
	await page.mouse.move(box.x + 90, box.y + 80, { steps: 3 });
	await page.mouse.up();
	await h.wait_idle(page);
}

test('hex input', async ({ page }) => {
	const report = await h.open_app(page);
	const hex = page.locator('#color_hex');

	for (const [text, color, alpha] of [
		['#3366CC', '#3366cc', 255], ['ff8800', '#ff8800', 255], ['#abc', '#aabbcc', 255], [' 123 ', '#112233', 255],
		['#10203080', '#102030', 128], ['#445566', '#445566', 128],
	]) {
		await hex.fill(text);
		expect(await get_color(page)).toEqual([color, alpha]);
		//not changed while typing
		await expect(hex).toHaveValue(text);
		await hex.blur();
		await expect(hex).toHaveValue(color);
	}
	//short code is also start of longer one
	await hex.fill('');
	await hex.pressSequentially('#abcdef');
	expect((await get_color(page))[0]).toBe('#abcdef');

	//invalid: marked, color stays
	await hex.fill('#12');
	expect(await hex.evaluate((input) => input.validity.valid)).toBe(false);
	await hex.blur();
	await expect(hex).toHaveValue('#abcdef');
	expect(await hex.evaluate((input) => input.validity.valid)).toBe(true);
	expect(report.errors).toEqual([]);
});

test('alpha is always visible, in percents', async ({ page }) => {
	const report = await h.open_app(page);
	await set_color(page, { hex: '#ff0000', a: 255 });
	await toggle(page, 'picker');
	await expect(page.locator('#color_section_picker')).toBeHidden();
	await expect(page.locator('#rgb_a')).toBeVisible();

	const input = page.locator('#rgb_a input');
	await expect(input).toHaveValue('100');
	await input.fill('50');
	expect(await get_color(page)).toEqual(['#ff0000', 128]);
	await expect(input).toHaveValue('50');
	await input.fill('0');
	expect(await get_color(page)).toEqual(['#ff0000', 0]);

	//sample shows it
	await set_color(page, { a: 51 });
	expect(await page.locator('#selected_color_sample').evaluate((element) => element.style.background)).toContain('rgba(255, 0, 0, 0.2)');
	expect(report.errors).toEqual([]);
});

test('sliders do not change other values', async ({ page }) => {
	const report = await h.open_app(page);
	//hue of grey is remembered, color is the same
	const result = await page.evaluate(() => {
		var colors = window.Layers.Base_gui.GUI_colors;
		var wrong = [];
		for (var i = 0; i < 256; i++) {
			var grey = '#' + i.toString(16).padStart(2, '0').repeat(3);
			colors.set_color({ hex: grey });
			colors.set_color({ h: 200 });
			if (window.AppConfig.COLOR != grey) wrong.push(['hsl', grey, window.AppConfig.COLOR]);
			colors.set_color({ hex: grey });
			colors.set_color({ h: 200, s: 0, v: i / 255 * 100 });
			if (window.AppConfig.COLOR != grey) wrong.push(['hsv', grey, window.AppConfig.COLOR]);
		}
		colors.set_color({ hex: '#808080' });
		colors.set_color({ h: 240 });
		colors.set_color({ s: 100 });
		return { wrong, color: window.AppConfig.COLOR };
	});
	expect(result.wrong).toEqual([]);
	expect(result.color).toBe('#0101ff');

	//picker: hue is kept when color is dragged to black and back
	await set_color(page, { hex: '#00ff00' });
	const box = await page.locator('#color_picker_gradient .secondary_pick').boundingBox();
	await page.mouse.move(box.x + box.width - 2, box.y + 2);
	await page.mouse.down();
	await page.mouse.move(box.x + 20, box.y + box.height + 20, { steps: 3 });
	expect((await get_color(page))[0]).toBe('#000000');
	await page.mouse.move(box.x + box.width + 20, box.y - 20, { steps: 3 });
	await page.mouse.up();
	expect((await get_color(page))[0]).toBe('#00ff00');
	expect(report.errors).toEqual([]);
});

test('RGB or HSL channels', async ({ page }) => {
	const report = await h.open_app(page);
	await expect(page.locator('#color_section_channels')).toBeHidden();
	await toggle(page, 'channels');
	await expect(page.locator('#rgb_r')).toBeVisible();
	await expect(page.locator('#hsl_h')).toBeHidden();
	await page.locator('.color_channels_mode [data-mode="hsl"]').click();
	await expect(page.locator('#rgb_r')).toBeHidden();
	await expect(page.locator('#hsl_h')).toBeVisible();

	//remembered, together with color
	await set_color(page, { hex: '#123456' });
	await page.reload();
	await expect(page.locator('#hsl_h')).toBeVisible();
	await expect(page.locator('#rgb_r')).toBeHidden();
	await expect(page.locator('#color_hex')).toHaveValue('#123456');
	expect(report.errors).toEqual([]);
});

test('swatches', async ({ page }) => {
	const report = await h.open_app(page);
	await toggle(page, 'swatches');
	const swatches = page.locator('#color_swatches .swatch');
	const add = page.locator('#color_swatches .swatch_add');
	const defaults = await get_swatches(page);
	expect(defaults.length).toBe(20);

	//click only picks color
	await swatches.nth(7).click();
	expect((await get_color(page))[0]).toBe(defaults[7]);
	await expect(swatches.nth(7)).toHaveClass(/active/);
	await expect(add).toBeDisabled();
	await page.keyboard.press('ArrowDown');
	expect((await get_color(page))[0]).toBe(defaults[14]);
	await set_color(page, { hex: '#123456' });
	await expect(page.locator('#color_swatches .active')).toHaveCount(0);
	expect(await get_swatches(page)).toEqual(defaults);

	await add.click();
	expect(await get_swatches(page)).toEqual([...defaults, '#123456']);

	//menu
	await set_color(page, { hex: '#654321' });
	await swatches.nth(1).click({ button: 'right' });
	expect((await get_color(page))[0]).toBe('#654321');
	await page.locator('#swatch_menu button').first().click();
	expect((await get_swatches(page))[1]).toBe('#654321');
	await swatches.nth(0).click({ button: 'right' });
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Enter');
	await expect(page.locator('#swatch_menu')).toHaveCount(0);
	const expected = ['#654321', ...defaults.slice(2), '#123456'];
	expect(await get_swatches(page)).toEqual(expected);
	await swatches.nth(0).click({ button: 'right' });
	await page.keyboard.press('Escape');
	await expect(page.locator('#swatch_menu')).toHaveCount(0);

	//Delete key removes swatch, not layer
	const layers = await page.evaluate(() => window.AppConfig.layers.length);
	await swatches.nth(0).click();
	await page.keyboard.press('Delete');
	expect(await get_swatches(page)).toEqual(expected.slice(1));
	expect(await page.evaluate(() => window.AppConfig.layers.length)).toBe(layers);

	await page.reload();
	await expect(swatches).toHaveCount(expected.length - 1);
	expect(await get_swatches(page)).toEqual(expected.slice(1));
	expect(report.errors).toEqual([]);
});

test('broken saved swatches are ignored', async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('swatches', JSON.stringify({ default: ['#ABC', 'red', null, '#aabbcc', '<b>'], recent: 5 }));
	});
	const report = await h.open_app(page);
	expect(await get_swatches(page)).toEqual(['#aabbcc']);
	expect(await get_recent(page)).toEqual([]);
	expect(report.errors).toEqual([]);
});

test('recent colors are the used ones', async ({ page }) => {
	const report = await h.open_app(page);
	await toggle(page, 'swatches');
	await expect(page.locator('#color_recent_section')).toBeHidden();

	await set_color(page, { hex: '#111111' });
	await set_color(page, { hex: '#222222' });
	expect(await get_recent(page)).toEqual([]);
	await draw(page, 'brush');
	await set_color(page, { hex: '#333333' });
	await draw(page, 'pencil');
	await set_color(page, { hex: '#444444' });
	await draw(page, 'line');
	await set_color(page, { hex: '#555555' });
	await draw(page, 'erase');
	await set_color(page, { hex: '#222222' });
	await draw(page, 'brush');
	expect(await get_recent(page)).toEqual(['#222222', '#444444', '#333333']);

	await page.locator('#color_recent .swatch').nth(1).click();
	expect((await get_color(page))[0]).toBe('#444444');
	expect(report.errors).toEqual([]);
});

test('color picker dialog', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(() => window.Layers.Base_gui.GUI_tools.activate_tool('rectangle'));
	const before = await get_color(page);
	await page.locator('.attributes .ui_color_input input').first().click();
	const dialog = page.locator('#dialog_color_picker');
	await expect(dialog).toBeVisible();
	await expect(dialog.locator('#dialog_color_swatches .swatch')).toHaveCount(20);
	await expect(dialog.locator('.swatch_add')).toHaveCount(0);

	await dialog.locator('#dialog_color_hex').fill('#abc');
	await expect(dialog.locator('#dialog_rgb_r input')).toHaveValue('170');
	await dialog.locator('#dialog_rgb_a input').fill('50');
	await page.locator('.popup [data-id="popup_ok"]').click();
	await expect(dialog).toHaveCount(0);
	expect(await page.evaluate(() => Object.values(window.AppConfig.TOOL.attributes).map((item) => item.value ?? item))).toContain('#aabbcc80');
	expect(await get_color(page)).toEqual(before);
	expect(await get_recent(page)).toEqual(['#aabbcc']);
	expect(report.errors).toEqual([]);
});

test('colors of image palette are added to swatches', async ({ page }) => {
	const report = await h.open_app(page);
	await h.add_test_layers(page);
	const before = await get_swatches(page);
	await page.evaluate(() => window.Layers.Base_gui.modules['image/palette'].palette());
	await page.locator('#palette_add_swatches').click();
	const after = await get_swatches(page);
	expect(after.slice(0, before.length)).toEqual(before);
	expect(after.length).toBeGreaterThan(before.length + 2);
	expect(report.errors).toEqual([]);
});

test('image palette: colors sorted by area, white kept, click sets color, count changes', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 200;
		canvas.height = 100;
		var ctx = canvas.getContext('2d');
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, 200, 100);
		ctx.fillStyle = '#ff0000';
		ctx.fillRect(0, 0, 50, 100);
		ctx.fillStyle = '#0000ff';
		ctx.fillRect(50, 0, 10, 100);
		await window.Layers.insert({ name: 'Image', type: 'image', data: canvas });
	});
	await page.evaluate(() => window.Layers.Base_gui.modules['image/palette'].palette());
	const colors = page.locator('#popups .palette_color');
	await expect(colors.locator('.palette_hex')).toHaveText(['#ffffff', '#ff0000', '#0000ff']);
	await expect(colors.locator('.palette_share')).toHaveText(['70%', '25%', '5%']);

	await colors.nth(1).click();
	expect(await get_color(page)).toEqual(['#ff0000', 255]);

	await page.locator('#pop_data_colors').fill('2');
	await page.locator('#pop_data_colors').dispatchEvent('change');
	await expect(colors).toHaveCount(2);
	await expect(colors.locator('.palette_hex').first()).toHaveText('#ffffff');
	expect(report.errors).toEqual([]);
});

test('image palette of transparent layer shows error', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 20;
		canvas.height = 20;
		await window.Layers.insert({ name: 'Empty', type: 'image', data: canvas });
		window.Layers.Base_gui.modules['image/palette'].palette();
	});
	await expect(page.locator('#popups .popup')).toHaveCount(0);
	expect(await h.get_alert_errors(page)).toContain('Can not find colors in this layer.');
	expect(report.errors).toEqual([]);
});
