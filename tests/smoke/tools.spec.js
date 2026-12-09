/*
 * Generic smoke test for every tool in config.TOOLS (src/js/config.js):
 * activate tool -> drag on canvas -> no JS errors, and if history changed: undo/redo work.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

const SKIP = {
	media: 'external image search',
};

//expected alertify errors when tool is used without extra setup
const ALLOWED_ALERTS = {
	clone: ['Source is empty'], //needs right click to set source first
};

const tool_names = h.get_tool_names();

test('tools list', () => {
	expect(tool_names.length).toBeGreaterThan(10);
});

for (const name of tool_names) {
	const run = SKIP[name] ? test.skip : test;

	run('tool: ' + name, async ({ page }) => {
		const report = await h.open_app(page);
		await h.add_test_layers(page);

		await page.evaluate((name) => window.Layers.Base_gui.GUI_tools.activate_tool(name), name);
		const before = await h.wait_idle(page);

		const box = await page.locator('#canvas_minipaint').boundingBox();
		await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
		await page.mouse.down();
		for (let i = 1; i <= 10; i++) {
			await page.mouse.move(box.x + box.width * (0.3 + i * 0.03), box.y + box.height * (0.3 + i * 0.02));
		}
		await page.mouse.up();
		await page.keyboard.press('Escape');

		await h.confirm_popups(page);
		const after = await h.wait_idle(page);

		expect(report.errors, 'JS errors').toEqual([]);
		const alerts = (await h.get_alert_errors(page))
			.filter((text) => !(ALLOWED_ALERTS[name] || []).some((allowed) => text.includes(allowed)));
		expect(alerts, 'error notifications').toEqual([]);
		await h.check_undo_redo(page, before, after);
		expect(report.errors, 'JS errors after undo/redo').toEqual([]);
	});
}
