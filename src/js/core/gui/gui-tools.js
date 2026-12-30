/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Helper_class from './../../libs/helpers.js';
import Tools_translate_class from './../../modules/tools/translate.js';
import Base_gui_class from '../base-gui.js';
import { render_fields, get_attributes_layout, get_title } from './attribute-fields.js';
import { load_shape_attributes, save_shape_attribute } from './../shape-attributes.js';

var instance = null;

/**
 * GUI class responsible for rendering left sidebar tools
 */
class GUI_tools_class {

	constructor(GUI_class) {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Helper = new Helper_class();
		this.Tools_translate = new Tools_translate_class();
		this.Base_gui = new Base_gui_class();

		//active tool
		this.active_tool = 'brush';
		this.tools_modules = {};
	}

	load_plugins() {
		var _this = this;
		var ctx = document.getElementById('canvas_minipaint').getContext("2d");
		var plugins_context = require.context("./../../tools/", true, /\.js$/);
		plugins_context.keys().forEach(function (key) {
			if (key.indexOf('Base' + '/') < 0) {
				var moduleKey = key.replace('./', '').replace('.js', '');
				var full_key = moduleKey;
				if (moduleKey.indexOf('/') > -1) {
					var parts = moduleKey.split("/");
					moduleKey = parts[parts.length - 1];
				}

				var classObj = plugins_context(key);
				var object = new classObj.default(ctx);

				var title = _this.Helper.ucfirst(object.name);
				title = title.replace(/_/, ' ');

				_this.tools_modules[moduleKey] = {
					key: moduleKey,
					full_key: full_key,
					name: object.name,
					title: title,
					object: object,
				};

				//init events once
				if(typeof object.load != "undefined") {
					object.load();
				}
			}
		});
	}

	render_main_tools() {
		this.load_plugins();

		this.render_tools();
	}

	render_tools() {
		var target_id = "tools_container";
		var _this = this;
		var saved_tool = this.Helper.getCookie('active_tool');
		if(saved_tool == 'media' || saved_tool == 'shape') {
			//bringing this back by default gives bad UX
			saved_tool = null
		}
		if (saved_tool != null) {
			this.active_tool = saved_tool;
		}
		this.load_saved_attributes();
		load_shape_attributes(config.TOOLS.filter((tool) => this.is_shape_tool(tool)));

		//left menu
		for (var i in config.TOOLS) {
			var item = config.TOOLS[i];
			var itemDom = document.createElement('span');
			itemDom.id = item.name;
			if (item.name == this.active_tool) {
				itemDom.className = 'item active ' + item.name;
			}
			else {
				itemDom.className = 'item ' + item.name;
			}
			if(item.visible === false){
				itemDom.style.display = 'none';
			}

			//event
			itemDom.addEventListener('click', function (event) {
				if (this.id == 'shape') {
					_this.tools_modules.shape.object.on_button();
					return;
				}
				_this.activate_tool(this.id);
				app.GUI.GUI_panels.close_drawers();
			});

			//register
			document.getElementById(target_id).appendChild(itemDom);
		}

		this.update_titles();
		this.set_bar_events();
		this.show_action_attributes();
		new app.Actions.Activate_tool_action(this.active_tool, true).do();
		this.Base_gui.check_canvas_offset();
	}

	/**
	 * tooltips: translated name of tool and its shortcut
	 */
	update_titles() {
		for (var tool of config.TOOLS) {
			var element = document.querySelector('#tools_container > #' + tool.name);
			if (element == null)
				continue;
			var shortcut = app.Shortcuts.get_tool_label(tool.name);
			element.title = this.Tools_translate.get_text(app.Shortcuts.get_tool_title(tool)) + (shortcut != '' ? ' (' + shortcut + ')' : '');
		}
	}

	/**
	 * @returns {object|null} attributes of active tool, if it paints with brush
	 */
	get_brush_attributes() {
		var tool = this.tools_modules[config.TOOL.name];
		return tool && typeof tool.object.stroke_start == 'function' ? config.TOOL.attributes : null;
	}

	/**
	 * changes size of brush with keyboard, bigger brush has bigger steps
	 *
	 * @param {int} direction 1 or -1
	 */
	change_brush_size(direction) {
		var attributes = this.get_brush_attributes();
		if (attributes == null || attributes.size == undefined)
			return;
		var size = typeof attributes.size == 'object' ? attributes.size.value : attributes.size;
		//same steps in both directions
		var limit = direction > 0 ? size : size - 0.001;
		var step = limit < 10 ? 1 : (limit < 50 ? 5 : (limit < 100 ? 10 : (limit < 200 ? 25 : 50)));
		var new_size = direction > 0 ? Math.floor(size / step + 1) * step : Math.ceil(size / step - 1) * step;
		this.set_attribute('size', Math.max(1, Math.min(999, new_size)));
	}

	/**
	 * @param {int} direction 1 or -1
	 */
	change_brush_hardness(direction) {
		var attributes = this.get_brush_attributes();
		if (attributes == null || attributes.hardness == undefined)
			return;
		this.set_attribute('hardness', Math.max(0, Math.min(100, attributes.hardness.value + direction * 25)));
	}

	/**
	 * changes number attribute of active tool, same as with input in toolbar
	 */
	set_attribute(key, value) {
		this.on_attribute_change(config.TOOL, key, value);
		this.show_action_attributes();
	}

	/**
	 * tool attributes that are remembered between page loads (shapes: core/shape-attributes.js), stored as "<tool>_<attribute>" cookie
	 */
	get_saved_attributes() {
		return {
			brush: ['size', 'hardness', 'spacing', 'smoothing'],
			pencil: ['size', 'smoothing'],
			erase: ['size', 'hardness', 'spacing', 'smoothing'],
		};
	}

	load_saved_attributes() {
		var saved_attributes = this.get_saved_attributes();
		for (var i in config.TOOLS) {
			var tool = config.TOOLS[i];
			var keys = saved_attributes[tool.name];
			if (keys == undefined)
				continue;
			for (var key of keys) {
				var value = parseFloat(this.Helper.getCookie(tool.name + '_' + key));
				var attribute = tool.attributes[key];
				if (isNaN(value) || attribute === undefined)
					continue;
				if (typeof attribute === 'object' ? value < attribute.min || value > attribute.max : value <= 0)
					continue;
				if (typeof tool.attributes[key] === 'object') {
					tool.attributes[key].value = value;
				}
				else {
					tool.attributes[key] = value;
				}
			}
		}
	}

	save_attribute(tool_name, key, value) {
		var keys = this.get_saved_attributes()[tool_name];
		if (keys != undefined && keys.includes(key)) {
			this.Helper.setCookie(tool_name + '_' + key, value);
		}
	}

	/**
	 * highlights active tool in toolbar
	 */
	show_active_tool() {
		for (var element of document.querySelectorAll('#tools_container > .active')) {
			element.classList.remove('active');
		}
		document.querySelector('#tools_container > #' + this.active_tool).classList.add('active');
		this.tools_modules.shape.object.update_button(this.active_tool);
	}

	async activate_tool(key) {
		if (key == 'shape') {
			//only a button, see Shape_class
			key = this.tools_modules.shape.object.get_last_shape();
		}
		return app.State.do_action(
			new app.Actions.Activate_tool_action(key)
		);
	}

	/**
	 * @returns {string} css cursor over canvas
	 */
	get_default_cursor() {
		if (config.TOOL.name == 'text') {
			return 'text';
		}
		return app.GUI.GUI_object.is_shape_tool() && app.GUI.GUI_object.get_target() == null ? 'crosshair' : 'default';
	}

	action_data() {
		for (var i in config.TOOLS) {
			if (config.TOOLS[i].name == this.active_tool)
				return config.TOOLS[i];
		}

		//something wrong - select first tool
		this.active_tool = config.TOOLS[0].name;
		return config.TOOLS[0];
	}

	/**
	 * value for next use of tool, same as if it was changed in the bar
	 *
	 * @param {object} tool item of config.TOOLS
	 * @param {string} key
	 * @param {*} value
	 */
	set_attribute_value(tool, key, value) {
		var attribute = tool.attributes[key];
		if (attribute !== null && typeof attribute == 'object') {
			attribute.value = value;
		}
		else {
			tool.attributes[key] = value;
		}
		if (this.is_shape_tool(tool)) {
			save_shape_attribute(config.TOOLS.filter((item) => this.is_shape_tool(item)), tool, key, value);
		}
	}

	/**
	 * @param {object} tool item of config.TOOLS
	 * @returns {boolean} true for shapes and pen
	 */
	is_shape_tool(tool) {
		return this.tools_modules[tool.name]?.object.is_shape === true;
	}

	/**
	 * attribute was changed in the bar
	 */
	on_attribute_change(tool, key, value) {
		var is_select = tool.attributes[key] !== null && typeof tool.attributes[key] == 'object' && tool.attributes[key].values;
		this.set_attribute_value(tool, key, value);
		if (typeof value == 'number') {
			this.save_attribute(tool.name, key, value);
		}
		if (tool.on_update != undefined) {
			var result = this.tools_modules[tool.name].object[tool.on_update]({ key, value });
			if (result && result.new_values) {
				// Allow the on_update function to modify the attribute value if necessary.
				for (var name in result.new_values) {
					tool.attributes[name].value = result.new_values[name];
				}
			}
		}
		if (is_select) {
			//other attributes could be changed, e.g. by brush preset
			this.show_action_attributes();
		}
	}

	/**
	 * Top bar: what is edited (GUI_object_class), its properties and attributes of tool. Fields that do not fit are moved
	 * into "More" popup.
	 *
	 * used strings:
	 * "Fill", "Square", "Circle", "Radial", "Anti aliasing", "Circle", "Strict", "Burn"
	 */
	show_action_attributes() {
		const container = document.getElementById("action_attributes");
		const tool = this.action_data();
		const GUI_object = app.GUI.GUI_object;

		GUI_object.commit();
		if (this.bar_tool !== tool.name) {
			this.bar_tool = tool.name;
			this.more_open = false;
		}
		container.innerHTML = "";

		const label = GUI_object.get_label();
		if (label != null) {
			const element = document.createElement('div');
			element.className = 'object_label';
			element.innerHTML = label;
			container.appendChild(element);
		}

		const show_object = () => GUI_object.render_bar(container);
		const show_tool = () => render_fields(container, get_attributes_layout(tool.attributes).map(({ key, hide_label, joined }) => {
			const item = tool.attributes[key];
			const title = get_title(key);
			return {
				key, title, item, hide_label, joined,
				tooltip: this.Tools_translate.get_text(title),
				value: item !== null && typeof item == 'object' ? item.value : item,
				on_change: (value) => this.on_attribute_change(tool, key, value),
			};
		}));
		if (GUI_object.is_shape_tool() && GUI_object.get_target() != null) {
			show_object();
		}
		else if (tool.name == 'text') {
			show_tool();
			show_object();
		}
		else {
			show_object();
			show_tool();
		}

		if (config.LANG != 'en') {
			//retranslate
			this.Tools_translate.translate(config.LANG, container);
		}
		this.layout_attributes();
	}

	/**
	 * moves last fields into popup, if there is no place for them
	 */
	layout_attributes() {
		const container = document.getElementById("action_attributes");
		let more = container.querySelector('.more');
		if (more != null) {
			//all fields back
			for (const item of [...more.querySelector('.more_popup').children]) {
				container.insertBefore(item, more);
			}
			more.remove();
		}
		if (container.clientWidth == 0 || container.scrollWidth <= container.clientWidth) {
			return;
		}

		more = document.createElement('div');
		more.className = 'more';
		more.innerHTML = '<button type="button" class="more_button trn" aria-expanded="false">More</button><div class="more_popup"></div>';
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, more);
		}
		container.appendChild(more);
		const popup = more.lastElementChild;
		while (container.scrollWidth > container.clientWidth) {
			const item = more.previousElementSibling;
			if (item == null || !item.classList.contains('item')) {
				break;
			}
			popup.prepend(item);
			//parts of one control stay together
			while (popup.firstElementChild.classList.contains('joined') && more.previousElementSibling.classList.contains('item')) {
				popup.prepend(more.previousElementSibling);
			}
		}
		more.firstElementChild.addEventListener('click', () => this.toggle_more(!this.more_open));
		this.toggle_more(this.more_open === true);
	}

	toggle_more(open) {
		const more = document.querySelector('#action_attributes .more');
		this.more_open = open;
		if (more == null) {
			return;
		}
		const [button, popup] = more.children;
		button.setAttribute('aria-expanded', open);
		popup.classList.toggle('open', open);
		if (open) {
			const rect = button.getBoundingClientRect();
			popup.style.top = rect.bottom + 6 + 'px';
			popup.style.left = Math.max(5, Math.min(window.innerWidth - popup.offsetWidth - 5, rect.right - popup.offsetWidth)) + 'px';
		}
	}

	set_bar_events() {
		window.addEventListener('resize', () => this.layout_attributes());
		document.addEventListener('pointerdown', (event) => {
			//dialog can be opened from popup, e.g. colors
			if (this.more_open && !event.target.closest('.more, #popups')) {
				this.toggle_more(false);
			}
		}, true);
	}

}

export default GUI_tools_class;
