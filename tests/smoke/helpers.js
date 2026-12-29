/*
 * Shared helpers for smoke tests. They talk to the app only through the module contract
 * (window.Layers, window.State, window.AppConfig, GUI modules, menu dispatch), so they keep working
 * while core internals are rewritten.
 */
const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');

/**
 * reads src/js/config-menu.js and returns flat list of menu items that have target
 *
 * @returns {Array<{path: string, target: string, parameter: *}>}
 */
function get_menu_targets() {
	var file = path.join(__dirname, '..', '..', 'src', 'js', 'config-menu.js');
	var code = fs.readFileSync(file, 'utf8').replace(/export\s+default\s+menuDefinition\s*;?/, 'return menuDefinition;');
	var menu = new Function(code)();

	var result = [];
	(function walk(items, parents) {
		for (var item of items) {
			if (item.divider) continue;
			var item_path = parents.concat(item.name);
			if (item.target) {
				result.push({
					path: item_path.join(' > '),
					target: item.target,
					parameter: item.parameter ?? null,
				});
			}
			if (item.children) {
				walk(item.children, item_path);
			}
		}
	})(menu, []);

	return result;
}

/**
 * reads tool names from config.TOOLS in src/js/config.js
 *
 * @returns {string[]}
 */
function get_tool_names() {
	var file = path.join(__dirname, '..', '..', 'src', 'js', 'config.js');
	var code = fs.readFileSync(file, 'utf8');
	var start = code.indexOf('config.TOOLS = [');
	var end = code.indexOf('\n];', start);
	var block = code.substring(start, end);
	var names = [];
	var regex = /^\t\tname: '([a-z_]+)'/gm;
	var match;
	while ((match = regex.exec(block)) !== null) {
		names.push(match[1]);
	}
	return names;
}

/**
 * opens app and starts collecting errors
 *
 * @returns {Promise<{errors: string[]}>}
 */
async function open_app(page) {
	var report = { errors: [] };
	page.on('pageerror', (error) => report.errors.push('pageerror: ' + error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') {
			report.errors.push('console.error: ' + message.text());
		}
	});
	//native alert/confirm/prompt
	page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

	await page.addInitScript(() => {
		window.print = function () {};
		//native dialogs can not be used, files are saved as downloads. See file.spec.js.
		window.showOpenFilePicker = undefined;
		window.showSaveFilePicker = undefined;
	});

	await page.goto('/');
	await page.waitForFunction(() => window.Layers && window.State && window.AppConfig
		&& window.Layers.Base_gui && Object.keys(window.Layers.Base_gui.modules || {}).length > 0);

	return report;
}

/**
 * adds 2 deterministic image layers: background 400x300 and smaller semi transparent layer on top (active)
 */
async function add_test_layers(page) {
	await page.evaluate(async () => {
		function make(width, height, draw) {
			var canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			draw(canvas.getContext('2d'));
			return canvas.toDataURL();
		}

		var background = make(400, 300, function (ctx) {
			var gradient = ctx.createLinearGradient(0, 0, 400, 300);
			gradient.addColorStop(0, '#ff4000');
			gradient.addColorStop(0.5, '#20c060');
			gradient.addColorStop(1, '#2040ff');
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, 400, 300);
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(40, 40, 120, 80);
			ctx.fillStyle = '#000000';
			ctx.beginPath();
			ctx.arc(280, 180, 60, 0, Math.PI * 2);
			ctx.fill();
		});
		//top layer is active, so it must have texture: flat colors are not changed by many effects
		var top = make(160, 120, function (ctx) {
			ctx.save();
			ctx.beginPath();
			ctx.arc(80, 60, 55, 0, Math.PI * 2);
			ctx.clip();
			var gradient = ctx.createRadialGradient(70, 50, 5, 80, 60, 55);
			gradient.addColorStop(0, '#ffff80');
			gradient.addColorStop(1, '#8020a0');
			ctx.fillStyle = gradient;
			ctx.fillRect(0, 0, 160, 120);
			ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
			for (var x = 0; x < 160; x += 12) {
				ctx.fillRect(x, 0, 4, 120);
			}
			ctx.restore();
			ctx.fillStyle = 'rgba(0, 200, 255, 0.5)';
			ctx.fillRect(0, 0, 50, 30);
		});

		await window.Layers.insert({ name: 'Smoke background', type: 'image', data: background });
		await window.Layers.insert({ name: 'Smoke top', type: 'image', data: top, x: 60, y: 50 });
	});
	await wait_idle(page);
}

/**
 * returns snapshot of document: dimensions, flattened pixels hash, layers metadata, history position
 */
async function get_state(page) {
	return page.evaluate(() => {
		var config = window.AppConfig;

		function safe_json(value) {
			try {
				return JSON.stringify(value, function (key, item) {
					if (item instanceof HTMLElement) return '[element]';
					return item;
				});
			} catch (e) {
				return '[unserializable]';
			}
		}

		//images still decoding, or a tool doing async work (convention: tool object has busy = true)
		var tools = window.Layers.Base_gui.GUI_tools.tools_modules || {};
		var pending = config.layers.some((layer) => layer.link && layer.link.complete === false)
			|| Object.values(tools).some((tool) => tool.object && tool.object.busy === true)
			|| config.background_tasks > 0; //effects running in workers

		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d');
		var pixels = 0;
		if (!pending) {
			window.Layers.convert_layers_to_canvas(ctx, null, false);
			var data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			var hash = 2166136261;
			for (var i = 0; i < data.length; i += 4) {
				hash ^= data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
				hash = Math.imul(hash, 16777619);
			}
			pixels = hash >>> 0;
		}

		//pixel selection of document
		var selection = null;
		var mask = window.Selection ? window.Selection.get_mask() : null;
		if (mask) {
			var mask_hash = 2166136261;
			for (var i = 0; i < mask.data.length; i++) {
				mask_hash = Math.imul(mask_hash ^ mask.data[i], 16777619);
			}
			selection = [mask.x, mask.y, mask.width, mask.height, mask_hash >>> 0].join(',');
		}

		//layer mask: size and hash of values
		function mask_state(layer) {
			var mask = layer.mask;
			if (mask == null) return null;
			var temp = document.createElement('canvas');
			temp.width = mask.width;
			temp.height = mask.height;
			var temp_ctx = temp.getContext('2d');
			temp_ctx.drawImage(mask, 0, 0);
			var values = temp_ctx.getImageData(0, 0, mask.width, mask.height).data;
			var mask_hash = 2166136261;
			for (var i = 3; i < values.length; i += 4) {
				mask_hash = Math.imul(mask_hash ^ values[i], 16777619);
			}
			return [mask.width, mask.height, layer.mask_enabled, mask_hash >>> 0].join(',');
		}

		return {
			pending: pending,
			popup: document.querySelectorAll('#popups .popup').length,
			history: window.State.action_history_index,
			document: {
				width: config.WIDTH,
				height: config.HEIGHT,
				pixels: pixels,
				selection: selection,
				layers: config.layers.map((layer) => ({
					id: layer.id,
					type: layer.type,
					name: layer.name,
					x: layer.x,
					y: layer.y,
					width: layer.width,
					height: layer.height,
					visible: layer.visible,
					locked: layer.locked === true,
					opacity: layer.opacity,
					composition: layer.composition,
					clipped: layer.clipped,
					rotate: layer.rotate,
					order: layer.order,
					//filter ids are random and regenerated on redo, ignore them
					filters: safe_json((layer.filters || []).map((filter) => ({ ...filter, id: null }))),
					styles: safe_json(layer.styles),
					params: safe_json(layer.params),
					data: layer.type == 'image' ? null : safe_json(layer.data),
					mask: mask_state(layer),
				})),
			},
		};
	});
}

/**
 * waits until document stops changing (async actions, image decoding)
 */
async function wait_idle(page, timeout = 10000) {
	var end = Date.now() + timeout;
	var previous = null;
	while (Date.now() < end) {
		var state = await get_state(page);
		var serialized = JSON.stringify(state);
		if (state.pending == false && serialized === previous) {
			return state;
		}
		previous = serialized;
		await page.waitForTimeout(250);
	}
	throw new Error('App did not become idle in ' + timeout + 'ms');
}

/**
 * confirms open popups with default values (max few levels, popup can open another popup)
 */
async function confirm_popups(page) {
	for (var i = 0; i < 4; i++) {
		await page.waitForTimeout(300);
		var popup = page.locator('#popups .popup').last();
		if (await popup.count() == 0) {
			return;
		}
		var ok = popup.locator('[data-id="popup_ok"]');
		if (await ok.isVisible()) {
			await ok.click();
		}
		else {
			await popup.locator('[data-id="popup_close"]').click();
		}
		await wait_idle(page);
	}
}

/**
 * returns error notifications shown by alertify
 */
async function get_alert_errors(page) {
	return page.locator('.ajs-message.ajs-error').allInnerTexts();
}

/**
 * if action added history steps: undo must restore document exactly, redo must restore result
 */
async function check_undo_redo(page, before, after) {
	var steps = after.history - before.history;
	if (steps <= 0) {
		return;
	}

	await page.evaluate(async (steps) => {
		for (var i = 0; i < steps; i++) await window.State.undo_action();
	}, steps);
	var undone = await wait_idle(page);
	expect(undone.document, 'undo must restore document').toEqual(before.document);

	await page.evaluate(async (steps) => {
		for (var i = 0; i < steps; i++) await window.State.redo_action();
	}, steps);
	var redone = await wait_idle(page);
	expect(redone.document, 'redo must restore result').toEqual(after.document);
}

/**
 * page position and size of canvas content: document pixels start inside the 1px border of canvas,
 * same as Base_gui.canvas_offset that tools use
 *
 * @returns {Promise<{x: number, y: number, width: number, height: number}>}
 */
async function get_canvas_box(page) {
	return page.evaluate(() => {
		var canvas = document.getElementById('canvas_minipaint');
		var rect = canvas.getBoundingClientRect();
		return { x: rect.left + canvas.clientLeft, y: rect.top + canvas.clientTop, width: canvas.clientWidth, height: canvas.clientHeight };
	});
}

module.exports = {
	get_canvas_box,
	get_menu_targets,
	get_tool_names,
	open_app,
	add_test_layers,
	get_state,
	wait_idle,
	confirm_popups,
	get_alert_errors,
	check_undo_redo,
};
