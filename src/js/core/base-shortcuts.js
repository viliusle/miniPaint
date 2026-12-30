/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import menuDefinition from './../config-menu.js';
import shortcutsDefinition, { fixedShortcuts } from './../config-shortcuts.js';
import Helper_class from './../libs/helpers.js';

const STORAGE_KEY = 'shortcuts';

//names of keys by position, so shortcuts work in all keyboard layouts
const CODES = {
	BracketLeft: '[',
	BracketRight: ']',
	Backslash: '\\',
	IntlBackslash: '\\',
	Comma: ',',
	Period: '.',
	Slash: '/',
	Semicolon: ';',
	Quote: '\'',
	Minus: '-',
	Equal: '=',
	Backquote: '`',
	NumpadAdd: '=',
	NumpadSubtract: '-',
};

//can not be used as shortcut: tools, dialogs and focus use them
const SYSTEM_KEYS = ['Escape', 'Enter', 'Space', 'Delete', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
	'Home', 'End', 'PageUp', 'PageDown', 'Shift+Tab', 'Ctrl+V'];

//exceptions: tools ignore Delete and Backspace with Alt, Enter with Ctrl
const ALLOWED_KEYS = ['Alt+Delete', 'Alt+Backspace', 'Ctrl+Enter'];

//browser does not send these to page, unless page is in full screen
const BROWSER_KEYS = ['Ctrl+N', 'Ctrl+T', 'Ctrl+W', 'Ctrl+Shift+N', 'Ctrl+Shift+T', 'Ctrl+Shift+W', 'Ctrl+Tab'];

//needed for text editing in inputs and for copying text from dialogs
const TEXT_KEYS = ['Ctrl+A', 'Ctrl+C', 'Ctrl+X', 'Ctrl+V', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z'];

//commands that repeat while key is pressed
const REPEATED = ['edit/undo.undo', 'edit/redo.redo', 'view/zoom.in', 'view/zoom.out', 'tool/size_up', 'tool/size_down',
	'tool/hardness_up', 'tool/hardness_down', 'layer/move.up', 'layer/move.down'];

//commands that also work while input is focused
const IN_INPUTS = ['file/save.save_file', 'file/save.save'];

//commands that also work while dialog is open (canvas is visible behind some of them)
const IN_DIALOGS = ['view/zoom.in', 'view/zoom.out', 'view/zoom.original', 'view/zoom.auto'];

//commands that are not in menu and are not tools, command => name
const OTHER_COMMANDS = {
	'tool/size_down': 'Decrease Brush Size',
	'tool/size_up': 'Increase Brush Size',
	'tool/hardness_down': 'Decrease Brush Hardness',
	'tool/hardness_up': 'Increase Brush Hardness',
	'tool/default_color': 'Default Color',
	'image/rotate.left': 'Rotate Left',
	'image/rotate.right': 'Rotate Right',
};

//tools that have menu item with own shortcut
const TOOL_MENU_ITEMS = {
	transform: 'image/transform.transform',
};

var instance = null;

/**
 * Keyboard shortcuts (app.Shortcuts): one place that receives keys and runs commands. Defaults are in config-shortcuts.js,
 * user can change them in Help > Keyboard Shortcuts.
 *
 * Keys that have meaning only in some tool (Escape, Enter, Delete, arrows...) are handled by that tool.
 */
class Base_shortcuts_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Helper = new Helper_class();
		this.is_mac = /Mac|iPhone|iPad/.test(navigator.platform);
		this.pointer_pressed = false;
		this.last_click_on_canvas = false;
		this.commands = this.create_commands();
		this.keys = {}; //command => keys
		this.lookup = new Map(); //key => command

		this.set_overrides(this.load());
		this.set_events();
	}

	set_events() {
		document.addEventListener('keydown', (event) => this.on_keydown(event), false);

		//window, capture: tools and panning can stop these events
		window.addEventListener('pointerdown', (event) => {
			this.last_click_on_canvas = event.target instanceof Element && event.target.closest('#main_wrapper') != null;
			this.pointer_pressed = this.last_click_on_canvas;
		}, true);
		for (var type of ['pointerup', 'pointercancel', 'blur']) {
			window.addEventListener(type, (event) => {
				if (event.type != 'blur' || event.target === window) {
					this.pointer_pressed = false;
				}
			}, true);
		}
		window.addEventListener('pointermove', (event) => {
			if (event.buttons == 0) {
				//button was released outside of window
				this.pointer_pressed = false;
			}
		}, true);
	}

	//commands

	/**
	 * @param {string} target
	 * @param {*} parameter
	 * @returns {string} command of menu item
	 */
	get_menu_command(target, parameter) {
		return target + (parameter != null ? '(' + parameter + ')' : '');
	}

	/**
	 * @returns {Map} command => {id, category, path: names of submenus and item, target, parameter, tool}
	 */
	create_commands() {
		var commands = new Map();
		var add = (id, values) => {
			if (!commands.has(id)) {
				commands.set(id, { id, ...values });
			}
		};

		for (var tool of config.TOOLS) {
			if (tool.visible !== false && TOOL_MENU_ITEMS[tool.name] == undefined) {
				add('tool/' + tool.name, { category: 'Tools', path: [this.get_tool_title(tool)], tool: tool.name });
			}
		}
		for (var id in OTHER_COMMANDS) {
			if (id.startsWith('tool/')) {
				add(id, { category: 'Tools', path: [OTHER_COMMANDS[id]] });
			}
		}

		var add_menu = (items, category, path) => {
			for (var item of items) {
				if (item.children) {
					add_menu(item.children, category || item.name, category ? [...path, item.name] : []);
				}
				else if (item.target && item.target != 'tools/translate.translate') {
					add(this.get_menu_command(item.target, item.parameter), {
						//"Tools" is already used for tools
						category: category == 'Tools' ? 'Menu: Tools' : category,
						path: [...path, item.name],
						target: item.target,
						parameter: item.parameter,
					});
				}
			}
		};
		add_menu(menuDefinition, null, []);

		for (var id in OTHER_COMMANDS) {
			if (!id.startsWith('tool/')) {
				add(id, { category: 'Image', path: [OTHER_COMMANDS[id]], target: id });
			}
		}
		return commands;
	}

	get_tool_title(tool) {
		return tool.title || this.Helper.ucfirst(tool.name).replace(/_/, ' ');
	}

	run(id) {
		var command = this.commands.get(id);
		if (command.target != undefined) {
			//same as click on menu item
			app.GUI.GUI_menu.emit('select_target', command.target, { target: command.target, parameter: command.parameter });
			return;
		}

		var GUI_tools = app.GUI.GUI_tools;
		if (command.tool == 'shape') {
			GUI_tools.tools_modules.shape.object.on_button(true);
		}
		else if (command.tool != undefined) {
			if (config.TOOL.name != command.tool || command.tool == 'media') {
				GUI_tools.activate_tool(command.tool);
			}
		}
		else if (id == 'tool/size_up' || id == 'tool/size_down') {
			GUI_tools.change_brush_size(id == 'tool/size_up' ? 1 : -1);
		}
		else if (id == 'tool/hardness_up' || id == 'tool/hardness_down') {
			GUI_tools.change_brush_hardness(id == 'tool/hardness_up' ? 1 : -1);
		}
		else if (id == 'tool/default_color') {
			app.GUI.GUI_colors.set_color({ hex: '#000000', a: 255 });
		}
	}

	//keys

	/**
	 * @param {KeyboardEvent} event
	 * @returns {string|null} like "Ctrl+Shift+S", null if only modifier is pressed
	 */
	get_event_key(event) {
		var key = event.key || '';
		var code = event.code || '';
		if (event.isComposing || ['', 'Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'Process', 'Dead', 'Unidentified',
			'Fn', 'NumLock'].includes(key) && !/^Key[A-Z]$/.test(code)) {
			return null;
		}

		var name;
		if (/^[a-z]$/i.test(key)) {
			//letter that is printed on the key
			name = key.toUpperCase();
		}
		else if (/^Key[A-Z]$/.test(code)) {
			//other alphabet, or Alt changed the letter
			name = code.substring(3);
		}
		else if (/^(Digit|Numpad)[0-9]$/.test(code)) {
			//with NumLock off it is other key, like Home
			name = key.length == 1 ? code.slice(-1) : key;
		}
		else if (key == ' ') {
			name = 'Space';
		}
		else {
			name = CODES[code] || key;
		}

		return (event.ctrlKey || event.metaKey ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '') + (event.shiftKey ? 'Shift+' : '') + name;
	}

	/**
	 * @param {KeyboardEvent} event
	 * @returns {string|null}
	 */
	get_event_command(event) {
		return this.lookup.get(this.get_event_key(event)) || null;
	}

	is_system_key(key) {
		if (ALLOWED_KEYS.includes(key)) {
			return false;
		}
		return SYSTEM_KEYS.includes(key) || SYSTEM_KEYS.includes(key.split('+').pop());
	}

	is_browser_key(key) {
		return BROWSER_KEYS.includes(key);
	}

	/**
	 * @param {string} key
	 * @returns {string} key as it is shown to user
	 */
	format_key(key) {
		if (key.endsWith('+=') || key == '=') {
			key = key.slice(0, -1) + '+';
		}
		if (this.is_mac) {
			key = key.replace('Ctrl+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧');
		}
		return key;
	}

	/**
	 * @param {string} id command
	 * @returns {string} main key of command for user, empty if there is no key
	 */
	get_label(id) {
		if (fixedShortcuts[id] != undefined) {
			return this.format_key(fixedShortcuts[id]);
		}
		var keys = this.keys[id] || [];
		return keys.length > 0 ? this.format_key(keys[0]) : '';
	}

	get_tool_label(name) {
		return this.get_label(TOOL_MENU_ITEMS[name] || 'tool/' + name);
	}

	on_keydown(event) {
		if (event.defaultPrevented) {
			return;
		}
		var key = this.get_event_key(event);
		var id = key != null ? this.lookup.get(key) : undefined;
		if (id == undefined) {
			return;
		}

		var is_dialog = document.querySelector('#popups .popup') != null;
		var is_input = event.target instanceof Element && (this.Helper.is_input(event.target) || event.target.isContentEditable);
		if ((is_dialog && !IN_DIALOGS.includes(id)) || (is_input && !IN_INPUTS.includes(id) && !IN_DIALOGS.includes(id))) {
			//AltGr can be sent as Ctrl+Alt, it types characters
			if (/^Ctrl\+|^F\d/.test(key) && !TEXT_KEYS.includes(key) && !event.getModifierState('AltGraph')) {
				//browser must not do other thing, like page reload
				event.preventDefault();
			}
			return;
		}
		if (key == 'Tab' && !(this.last_click_on_canvas && [document.body, null].includes(document.activeElement))) {
			//Tab moves focus for users who work with keyboard
			return;
		}

		event.preventDefault();
		if (this.pointer_pressed || (event.repeat && !REPEATED.includes(id))) {
			//e.g. tool can not be changed in the middle of stroke
			return;
		}
		this.run(id);
	}

	//settings

	load() {
		try {
			var saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
		}
		catch (error) {
			saved = null;
		}
		var overrides = {};
		for (var id in saved || {}) {
			if (this.commands.has(id) && Array.isArray(saved[id])) {
				overrides[id] = saved[id].filter((key) => typeof key == 'string' && key != '');
			}
		}
		return overrides;
	}

	/**
	 * @param {object} overrides command => keys, commands that are different from default
	 */
	set_overrides(overrides) {
		this.keys = {};
		this.lookup = new Map();

		//changed by user first: default key can be already used by other command
		var ids = [...this.commands.keys()].sort((a, b) => (overrides[b] != undefined) - (overrides[a] != undefined));
		for (var id of ids) {
			this.keys[id] = (overrides[id] || shortcutsDefinition[id] || []).filter((key) => !this.lookup.has(key));
			for (var key of this.keys[id]) {
				this.lookup.set(key, id);
			}
		}
	}

	get_default_keys() {
		var keys = {};
		for (var id of this.commands.keys()) {
			keys[id] = [...(shortcutsDefinition[id] || [])];
		}
		return keys;
	}

	/**
	 * changes shortcuts and remembers them
	 *
	 * @param {object} keys command => keys, of all commands
	 */
	save(keys) {
		var defaults = this.get_default_keys();
		var overrides = {};
		for (var id in keys) {
			if (JSON.stringify(keys[id]) != JSON.stringify(defaults[id])) {
				overrides[id] = keys[id];
			}
		}
		this.set_overrides(overrides);
		try {
			if (Object.keys(overrides).length > 0) {
				localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
			}
			else {
				localStorage.removeItem(STORAGE_KEY);
			}
		}
		catch (error) {
			//storage is disabled, shortcuts work until page is closed
			console.warn(error);
		}
		app.GUI.GUI_tools.update_titles();
	}

}

export default Base_shortcuts_class;
