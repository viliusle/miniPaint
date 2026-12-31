/*
 * Generic smoke test for every menu item in src/js/config-menu.js:
 * open app with test image -> run menu target -> confirm dialogs with defaults ->
 * no JS errors, and if history changed: undo restores document, redo restores result.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * targets that can not run unattended. Also put here modules that are intentionally broken
 * during a core rewrite (until their replacement lands), with a reason.
 */
const SKIP = {
	'file/open.open_file': 'native file chooser',
	'file/open.open_dir': 'native directory chooser',
	'file/open.open_webcam': 'needs camera',
	'file/open.open_url': 'needs network URL',
	'file/open.search': 'external image search',
	'image/remove_background.remove_background': 'downloads AI model, see ai.spec.js',
	'image/remove_background.select_subject': 'downloads AI model, see ai.spec.js',
	'image/upscale.upscale': 'slow on computers without GPU, see ai.spec.js',
};

/**
 * expected error notifications, e.g. when default parameters are not valid for test document
 */
const ALLOWED_ALERTS = {
	'file/batch.batch': ['Select images first'], //see batch.spec.js
	'layer/new.new_selection': ['Empty selection'], //test document has no selection
	'edit/selection.delete': ['Nothing is selected'], //test document has no selection, see selection.spec.js
	'edit/copy.cut': ['Nothing is selected'], //same
	'layer/duplicate.via_cut': ['Empty selection'], //same
	'edit/selection.feather': ['Nothing is selected'], //same
	'edit/selection.expand': ['Nothing is selected'],
	'edit/selection.contract': ['Nothing is selected'],
	'edit/selection.border': ['Nothing is selected'],
	'edit/selection.smooth': ['Nothing is selected'],
	'edit/selection.path_to_selection': ['Active layer is not a path'], //test document has no path, see pen.spec.js
	'edit/paste.paste': ['Use Ctrl+V'], //menu only explains keyboard shortcut
	'image/resize.resize': ['Missing at least 1 size parameter'], //dialog has no default size
	'layer/style.copy': ['Layer has no styles.'], //test document has no layer styles, see style.spec.js
	'layer/style.paste': ['Copy layer style first.'], //same
	//test document has no layer mask, see mask.spec.js
	'layer/mask.edit': ['Layer has no mask'],
	'layer/mask.toggle_enabled': ['Layer has no mask'],
	'layer/mask.invert': ['Layer has no mask'],
	'layer/mask.apply': ['Layer has no mask'],
	'layer/mask.delete': ['Layer has no mask'],
	//active layer of test document is image, see adjustment.spec.js
	'layer/group.ungroup': ['Layer is not in a group'], //see group.spec.js
	'layer/style.clear': ['Layer has no styles'], //see style.spec.js
	'layer/adjustment.edit': ['Active layer is not adjustment layer'],
	'layer/adjustment.clip': ['Active layer is not adjustment layer'],
};

const targets = h.get_menu_targets();

test('menu has targets', () => {
	expect(targets.length).toBeGreaterThan(50);
});

for (const item of targets) {
	const key = item.target + (item.parameter !== null ? '(' + JSON.stringify(item.parameter) + ')' : '');
	const run = SKIP[item.target] ? test.skip : test;

	run(item.path + ' [' + key + ']', async ({ page }) => {
		const report = await h.open_app(page);
		await h.add_test_layers(page);
		const before = await h.wait_idle(page);

		await page.evaluate((item) => {
			window.Layers.Base_gui.GUI_menu.emit('select_target', item.target, {
				target: item.target,
				parameter: item.parameter,
			});
		}, item);

		await h.confirm_popups(page);
		const after = await h.wait_idle(page);

		expect(report.errors, 'JS errors').toEqual([]);
		const alerts = (await h.get_alert_errors(page))
			.filter((text) => !(ALLOWED_ALERTS[item.target] || []).some((allowed) => text.includes(allowed)));
		expect(alerts, 'error notifications').toEqual([]);

		await h.check_undo_redo(page, before, after);
		expect(report.errors, 'JS errors after undo/redo').toEqual([]);
	});
}
