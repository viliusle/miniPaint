/*
 * Undo history of image layers stores only changed areas (patches), compressed to PNG when over
 * config.history_raw_budget. Menu and tool tests never reach that budget, so here it is set to 0 and
 * undo/redo must still restore documents exactly from compressed patches.
 */
const { test, expect } = require('@playwright/test');
const h = require('./helpers.js');

/**
 * waits until all undo patches bigger than minimum compress size are compressed
 */
async function wait_compressed(page) {
	await page.waitForFunction(() => {
		var pending = 0;
		(function walk(actions) {
			for (var action of actions) {
				if (action.actions_to_do) walk(action.actions_to_do);
				for (var patch of [action.old_patch, action.new_patch]) {
					if (patch && patch.raw != null && patch.bytes >= 64 * 1024) pending++;
				}
			}
		})(window.State.action_history);
		return pending == 0;
	}, null, { timeout: 15000 });
}

test('undo/redo from compressed patches', async ({ page }) => {
	const report = await h.open_app(page);
	await page.evaluate(() => { window.AppConfig.history_raw_budget = 0; });

	//semi transparent, noisy image, so PNG round trip of premultiplied pixels is tested too
	await page.evaluate(async () => {
		var canvas = document.createElement('canvas');
		canvas.width = 600;
		canvas.height = 400;
		var ctx = canvas.getContext('2d');
		var gradient = ctx.createLinearGradient(0, 0, 600, 400);
		gradient.addColorStop(0, 'rgba(255, 64, 0, 1)');
		gradient.addColorStop(1, 'rgba(32, 64, 255, 0.3)');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, 600, 400);
		for (var i = 0; i < 300; i++) {
			ctx.fillStyle = 'hsla(' + (i * 37 % 360) + ', 70%, 50%, ' + ((i % 10) / 10) + ')';
			ctx.fillRect((i * 997) % 600, (i * 613) % 400, 30, 20);
		}
		await window.Layers.insert({ name: 'History test', type: 'image', data: canvas });
	});
	const states = [await h.wait_idle(page)];

	//whole image changed
	await page.evaluate(() => window.Layers.Base_gui.modules['effects/sharpen'].save({ param1: 3 }));
	states.push(await h.wait_idle(page));

	//small area changed (patch stays raw, below minimum compress size)
	await page.evaluate(async () => {
		var canvas = window.Layers.convert_layer_to_canvas(null, true);
		canvas.getContext('2d').clearRect(100, 100, 40, 30);
		await window.Layers.update_layer_image(canvas);
	});
	states.push(await h.wait_idle(page));

	//middle area changed, image size changed
	await page.evaluate(async () => {
		var source = window.Layers.convert_layer_to_canvas(null, true);
		var canvas = document.createElement('canvas');
		canvas.width = 300;
		canvas.height = 200;
		canvas.getContext('2d').drawImage(source, 0, 0, 300, 200);
		await window.Layers.update_layer_image(canvas);
	});
	states.push(await h.wait_idle(page));

	for (var i = 1; i < states.length; i++) {
		expect(states[i].document.pixels, 'step ' + i + ' changed image').not.toBe(states[i - 1].document.pixels);
	}

	await wait_compressed(page);
	for (var i = states.length - 2; i >= 0; i--) {
		await page.evaluate(() => window.State.undo_action());
		expect((await h.wait_idle(page)).document, 'undo to step ' + i).toEqual(states[i].document);
	}

	//new patches are made during undo, compress them too
	await wait_compressed(page);
	for (var i = 1; i < states.length; i++) {
		await page.evaluate(() => window.State.redo_action());
		expect((await h.wait_idle(page)).document, 'redo to step ' + i).toEqual(states[i].document);
	}

	expect(report.errors).toEqual([]);
	expect(await h.get_alert_errors(page)).toEqual([]);
});
