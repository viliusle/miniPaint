import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Helper_class from './../libs/helpers.js';
import Tools_translate_class from './../modules/tools/translate.js';

const ICON_SCALE = 3; //sharp also on high density screens
const COLUMNS = 6;
const DEFAULT_SHAPE = 'rectangle';

var instance = null;

/**
 * Shapes button of toolbar: activates last used shape and shows menu with all of them. It is never the active tool,
 * active one is always some shape, see GUI_tools_class.activate_tool().
 */
class Shape_class extends Base_tools_class {

	constructor(ctx) {
		super();

		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Helper = new Helper_class();
		this.Tools_translate = new Tools_translate_class();
		this.ctx = ctx;
		this.name = 'shape';
		this.menu = null;
		this.last_shape = null;
	}

	load() {
		document.addEventListener('pointerdown', (event) => {
			//the button itself closes menu on click
			if (!(event.target instanceof Element) || !event.target.closest('#shapes_menu, #tools_container > #shape')) {
				this.close_menu();
			}
		}, true);
		window.addEventListener('resize', () => this.close_menu());
	}

	render(ctx, layer) {

	}

	/**
	 * @returns {object[]} items of config.TOOLS
	 */
	get_shapes() {
		return config.TOOLS.filter((tool) => this.is_shape(tool.name));
	}

	/**
	 * true if tool is in the menu, other ones (pen) have own button
	 */
	is_shape(name) {
		var tool = app.GUI.GUI_tools.tools_modules[name];
		return tool != null && tool.object.is_shape === true && config.TOOLS.some((item) => item.name == name && item.visible === false);
	}

	/**
	 * @returns {string} tool of last used shape
	 */
	get_last_shape() {
		if (this.last_shape != null) {
			return this.last_shape;
		}
		return this.is_shape(DEFAULT_SHAPE) ? DEFAULT_SHAPE : this.get_shapes()[0].name;
	}

	/**
	 * tool was activated: if it is shape, button is highlighted and shows it
	 *
	 * @param {string} name
	 */
	update_button(name) {
		var button = document.querySelector('#tools_container > #shape');
		if (button == null) {
			return;
		}
		if (this.last_shape == null && this.is_shape(this.Helper.getCookie('last_shape'))) {
			this.set_last_shape(button, this.Helper.getCookie('last_shape'));
		}
		var is_active = this.is_shape(name);
		button.classList.toggle('active', is_active);
		if (!is_active) {
			this.close_menu();
			return;
		}
		if (this.last_shape != name) {
			this.set_last_shape(button, name);
			this.Helper.setCookie('last_shape', name);
		}
		if (this.menu != null) {
			for (var item of this.menu.children) {
				item.setAttribute('aria-checked', item.dataset.key == name);
			}
		}
	}

	set_last_shape(button, name) {
		this.last_shape = name;
		button.style.setProperty('--shape-icon', 'url(' + this.create_icon(name, 22, 22).toDataURL() + ')');
	}

	/**
	 * click on button or its shortcut
	 *
	 * @param {boolean} is_key with keyboard first time only activates shape, because menu is not needed to draw
	 */
	async on_button(is_key = false) {
		if (this.menu != null) {
			this.close_menu();
			return;
		}
		var was_active = this.is_shape(config.TOOL.name);
		if (!was_active) {
			await app.GUI.GUI_tools.activate_tool(this.get_last_shape());
		}
		if (was_active || !is_key) {
			this.open_menu();
		}
	}

	async choose(name) {
		this.close_menu();
		app.GUI.GUI_panels.close_drawers();
		if (config.TOOL.name == name) {
			//same as with other shapes: next one is new
			app.GUI.GUI_object.deselect();
			return;
		}
		await app.GUI.GUI_tools.activate_tool(name);
	}

	open_menu() {
		this.close_menu();

		var menu = document.createElement('div');
		menu.id = 'shapes_menu';
		menu.setAttribute('role', 'menu');
		menu.setAttribute('aria-label', this.Tools_translate.get_text('Shapes'));
		menu.style.gridTemplateColumns = 'repeat(' + COLUMNS + ', auto)';
		for (let tool of this.get_shapes()) {
			let title = this.Tools_translate.get_text(app.Shortcuts.get_tool_title(tool));
			let item = document.createElement('button');
			item.type = 'button';
			item.dataset.key = tool.name;
			item.title = title;
			item.setAttribute('role', 'menuitemradio');
			item.setAttribute('aria-label', title);
			item.setAttribute('aria-checked', tool.name == config.TOOL.name);
			item.appendChild(this.create_icon(tool.name, 34, 28));
			item.addEventListener('click', () => this.choose(tool.name));
			menu.appendChild(item);
		}
		menu.addEventListener('keydown', (event) => this.on_menu_key(event));
		document.body.appendChild(menu);
		this.menu = menu;

		//next to the button, fully visible
		var button = document.querySelector('#tools_container > #shape').getBoundingClientRect();
		menu.style.left = Math.max(5, Math.min(button.right + 8, window.innerWidth - menu.offsetWidth - 5)) + 'px';
		menu.style.top = Math.max(5, Math.min(button.top, window.innerHeight - menu.offsetHeight - 5)) + 'px';

		var active = menu.querySelector('[aria-checked="true"]') || menu.firstElementChild;
		active.focus({ preventScroll: true });
	}

	close_menu() {
		if (this.menu != null) {
			this.menu.remove();
			this.menu = null;
		}
	}

	/**
	 * keys of focused menu. Other ones, like shortcuts of tools, work as usual.
	 *
	 * @param {KeyboardEvent} event
	 */
	on_menu_key(event) {
		if (event.ctrlKey || event.metaKey || event.altKey) {
			return;
		}
		var items = [...this.menu.children];
		var index = items.indexOf(document.activeElement);
		var moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };
		if (moves[event.key] != undefined) {
			var target = items[index + moves[event.key]];
			if (target != undefined) {
				target.focus();
			}
		}
		else if (event.key == 'Home' || event.key == 'End') {
			items[event.key == 'Home' ? 0 : items.length - 1].focus();
		}
		else if (event.key == 'Enter' || event.key == ' ') {
			if (index >= 0) {
				this.choose(items[index].dataset.key);
			}
		}
		else if (event.key == 'Escape') {
			this.close_menu();
		}
		else {
			return;
		}
		//otherwise layer is moved, shape is deselected...
		event.preventDefault();
		event.stopPropagation();
	}

	/**
	 * @param {string} name
	 * @param {int} width
	 * @param {int} height
	 * @returns {HTMLCanvasElement} black icon, css filter gives it color of theme
	 */
	create_icon(name, width, height) {
		var canvas = document.createElement('canvas');
		canvas.width = width * ICON_SCALE;
		canvas.height = height * ICON_SCALE;
		canvas.style.width = width + 'px';
		canvas.style.height = height + 'px';
		var ctx = canvas.getContext('2d');
		ctx.scale(ICON_SCALE, ICON_SCALE);
		var padding = Math.round(height / 7);
		app.GUI.GUI_tools.tools_modules[name].object.demo(ctx, padding, padding, width - padding * 2, height - padding * 2);
		return canvas;
	}

}

export default Shape_class;
