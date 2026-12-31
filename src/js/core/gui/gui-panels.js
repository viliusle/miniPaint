/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import Helper_class from './../../libs/helpers.js';

const STORAGE_KEY = 'panels';

//default order, same as data-panel in index.html
const PANELS = ['preview', 'colors', 'layers', 'history', 'actions'];

//opened from menu, or when they are needed
const HIDDEN_PANELS = ['actions'];

//cookies that were used before, only for collapsed panels
const OLD_COOKIES = {
	preview: 'toggle_preview',
	colors: 'toggle_colors',
};

const DEFAULT_WIDTH = 200;
const MAX_WIDTH = 500;
const DRAG_DISTANCE = 6;

//on small screens sidebar is hidden behind a button, so there are no floating panels
const SMALL_SCREEN = 700;

var instance = null;

/**
 * Layout of panels: collapse (click on title), change order or float over canvas (drag title), hide (View > Panels), width
 * of sidebar (drag its left edge). Layout is remembered in browser.
 */
class GUI_panels_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Helper = new Helper_class();
		this.layout = null; //{width, order: names, panels: name => {collapsed, hidden, floating: {x, y} | null}}
		this.listeners = [];
	}

	render_main_panels() {
		this.sidebar = document.querySelector('.sidebar_right');
		this.floating_area = document.getElementById('floating_panels');
		this.elements = {};
		for (var name of PANELS) {
			this.elements[name] = document.querySelector('[data-panel="' + name + '"]');
		}
		this.drawers = {
			left: { button: document.getElementById('left_mobile_menu_button'), element: document.querySelector('.sidebar_left') },
			right: { button: document.getElementById('mobile_menu_button'), element: this.sidebar },
		};
		this.layout = this.load();
		this.apply();
		this.set_events();
	}

	/**
	 * @param {function} listener called when panel can become visible or hidden
	 */
	on_change(listener) {
		this.listeners.push(listener);
	}

	/**
	 * @param {string} name
	 * @returns {boolean} false if content of panel is not visible, so it can be updated later
	 */
	is_content_visible(name) {
		var panel = this.layout.panels[name];
		return !panel.hidden && !panel.collapsed;
	}

	is_visible(name) {
		return !this.layout.panels[name].hidden;
	}

	//commands

	toggle_collapsed(name) {
		var panel = this.layout.panels[name];
		panel.collapsed = !panel.collapsed;
		this.update();
	}

	toggle_visible(name) {
		var panel = this.layout.panels[name];
		panel.hidden = !panel.hidden;
		if (!panel.hidden) {
			//user wants to see it
			panel.collapsed = false;
			this.set_all_hidden(false);
		}
		this.update();
	}

	/**
	 * makes sure that panel and its content is visible
	 */
	show(name) {
		if (!this.is_content_visible(name) || this.is_all_hidden()) {
			Object.assign(this.layout.panels[name], { hidden: false, collapsed: false });
			this.set_all_hidden(false);
			this.update();
		}
	}

	is_all_hidden() {
		return document.body.classList.contains('panels_hidden');
	}

	/**
	 * hides toolbar and all panels, not remembered
	 */
	set_all_hidden(hidden) {
		if (hidden != this.is_all_hidden()) {
			document.body.classList.toggle('panels_hidden', hidden);
			this.update_canvas();
		}
	}

	reset() {
		this.layout = this.get_default_layout();
		this.set_all_hidden(false);
		this.update();
	}

	//layout

	get_default_layout() {
		var panels = {};
		for (var name of PANELS) {
			panels[name] = { collapsed: false, hidden: HIDDEN_PANELS.includes(name), floating: null };
		}
		return { width: DEFAULT_WIDTH, order: [...PANELS], panels };
	}

	load() {
		var layout = this.get_default_layout();
		try {
			var saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
		}
		catch (error) {
			saved = null;
		}

		if (saved == null || typeof saved != 'object') {
			for (var name in OLD_COOKIES) {
				var is_open = this.Helper.getCookie(OLD_COOKIES[name]);
				if (is_open != null) {
					layout.panels[name].collapsed = is_open === 0;
				}
			}
			return layout;
		}

		layout.width = this.limit_width(parseInt(saved.width) || DEFAULT_WIDTH);
		if (Array.isArray(saved.order)) {
			var order = saved.order.filter((name, index) => PANELS.includes(name) && saved.order.indexOf(name) == index);
			//panels of newer version
			layout.order = [...order, ...PANELS.filter((name) => !order.includes(name))];
		}
		for (var name of PANELS) {
			var panel = (saved.panels || {})[name];
			if (panel) {
				var floating = panel.floating;
				layout.panels[name] = {
					collapsed: panel.collapsed === true,
					hidden: panel.hidden === true,
					floating: floating && isFinite(floating.x) && isFinite(floating.y) ? { x: +floating.x, y: +floating.y } : null,
				};
			}
		}
		return layout;
	}

	save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.layout));
		}
		catch (error) {
			//storage is disabled, layout works until page is closed
			console.warn(error);
		}
	}

	limit_width(width) {
		return Math.round(Math.max(DEFAULT_WIDTH, Math.min(MAX_WIDTH, window.innerWidth / 2, width)));
	}

	is_small_screen() {
		return window.innerWidth <= SMALL_SCREEN;
	}

	//small screens: toolbar and panels are hidden, buttons in header open one of them

	/**
	 * @param {string} name left or right
	 */
	toggle_drawer(name) {
		for (var key in this.drawers) {
			var { button, element } = this.drawers[key];
			var is_open = key == name && !element.classList.contains('active');
			element.classList.toggle('active', is_open);
			button.setAttribute('aria-expanded', is_open);
		}
	}

	/**
	 * @returns {boolean} false if there was nothing to close
	 */
	close_drawers() {
		var is_open = this.is_small_screen()
			&& Object.values(this.drawers).some(({ element }) => element.classList.contains('active'));
		this.toggle_drawer(null);
		return is_open;
	}

	/**
	 * shows current layout
	 */
	apply() {
		var small_screen = this.is_small_screen();
		for (var name of this.layout.order) {
			var element = this.elements[name];
			var { collapsed, hidden, floating } = this.layout.panels[name];
			var is_floating = floating != null && !small_screen;

			element.classList.toggle('hidden', hidden);
			element.classList.toggle('floating', is_floating);
			element.classList.toggle('collapsed', collapsed);
			element.querySelector('h2').classList.toggle('toggled', collapsed);
			element.querySelector('h2').setAttribute('aria-expanded', !collapsed);
			element.lastElementChild.classList.toggle('hidden', collapsed);

			//scroll position and focus are lost if element is moved, so only if needed
			var parent = is_floating ? this.floating_area : this.sidebar;
			var previous = this.get_previous(name, parent);
			if (element.parentNode != parent || (!is_floating && element.previousElementSibling != previous)) {
				parent.insertBefore(element, previous ? previous.nextElementSibling : parent.firstElementChild);
			}
			element.style.left = '';
			element.style.top = '';
			element.style.width = '';
			if (is_floating) {
				element.style.width = this.layout.width + 'px';
				if (!hidden) {
					this.set_position(element, floating.x, floating.y);
				}
			}
		}

		//without panels there is more space for canvas
		var is_empty = this.layout.order.every((name) => {
			var panel = this.layout.panels[name];
			return panel.hidden || (panel.floating != null && !small_screen);
		});
		this.sidebar.classList.toggle('empty', is_empty);
		this.sidebar.style.width = small_screen ? '' : this.layout.width + 'px';
	}

	/**
	 * @returns {HTMLElement|null} panel that must be directly before this one
	 */
	get_previous(name, parent) {
		var previous = null;
		for (var item of this.layout.order) {
			if (item == name) {
				break;
			}
			if (this.elements[item].parentNode == parent) {
				previous = this.elements[item];
			}
		}
		return previous;
	}

	/**
	 * title of floating panel must stay on screen
	 */
	set_position(element, x, y) {
		element.style.left = Math.max(0, Math.min(window.innerWidth - element.offsetWidth, x)) + 'px';
		element.style.top = Math.max(30, Math.min(window.innerHeight - 30, y)) + 'px';
	}

	update() {
		this.apply();
		this.save();
		this.update_canvas();
		for (var listener of this.listeners) {
			listener();
		}
	}

	/**
	 * canvas area has other size. Same event as on window resize, because tools and rulers also use it.
	 */
	update_canvas() {
		var size = this.get_canvas_size();
		if (size != this.canvas_size) {
			this.canvas_size = size;
			window.dispatchEvent(new Event('resize'));
		}
	}

	get_canvas_size() {
		var { clientWidth, clientHeight } = document.getElementById('main_wrapper');
		return clientWidth + 'x' + clientHeight;
	}

	//events

	set_events() {
		this.canvas_size = this.get_canvas_size();

		for (let name in this.drawers) {
			this.drawers[name].button.addEventListener('click', () => this.toggle_drawer(name));
		}

		for (let name of PANELS) {
			let title = this.elements[name].querySelector('h2');
			title.tabIndex = 0;
			title.setAttribute('role', 'button');
			title.addEventListener('keydown', (event) => {
				if (event.key == 'Enter' || event.key == ' ') {
					event.preventDefault();
					event.stopPropagation();
					this.toggle_collapsed(name);
				}
			});
			title.addEventListener('pointerdown', (event) => this.start_drag(event, name));
		}
		//clicked floating panel is above others
		var z_index = 0;
		this.floating_area.addEventListener('pointerdown', (event) => {
			event.target.closest('[data-panel]').style.zIndex = ++z_index;
		}, true);

		document.getElementById('sidebar_resizer').addEventListener('pointerdown', (event) => this.start_resize(event));
		document.getElementById('sidebar_resizer').addEventListener('dblclick', () => {
			this.layout.width = DEFAULT_WIDTH;
			this.update();
		});

		window.addEventListener('resize', (event) => {
			if (event.isTrusted) {
				this.apply();
				this.canvas_size = this.get_canvas_size();
			}
		});
	}

	/**
	 * calls on_move until pointer is released
	 *
	 * @param {PointerEvent} event
	 * @param {function} on_move
	 * @param {function} on_end (canceled)
	 */
	track_pointer(event, on_move, on_end) {
		var pointer_id = event.pointerId;
		var move = (e) => {
			if (e.pointerId == pointer_id) {
				on_move(e);
			}
		};
		var end = (e) => {
			if (e.type == 'keydown' ? e.key != 'Escape' : e.pointerId != pointer_id) {
				return;
			}
			if (e.type == 'keydown') {
				e.stopPropagation();
			}
			window.removeEventListener('pointermove', move, true);
			window.removeEventListener('pointerup', end, true);
			window.removeEventListener('pointercancel', end, true);
			window.removeEventListener('keydown', end, true);
			on_end(e.type != 'pointerup');
		};
		window.addEventListener('pointermove', move, true);
		window.addEventListener('pointerup', end, true);
		window.addEventListener('pointercancel', end, true);
		window.addEventListener('keydown', end, true);
	}

	/**
	 * click on title collapses panel, drag moves it. Touch scrolls the sidebar.
	 */
	start_drag(event, name) {
		if (event.button != 0 || !event.isPrimary) {
			return;
		}
		var element = this.elements[name];
		var can_move = event.pointerType != 'touch' && !this.is_small_screen();
		var rect = element.getBoundingClientRect();
		var start = { x: event.clientX, y: event.clientY };
		var outline = null;
		var position = null;

		this.track_pointer(event, (e) => {
			if (outline == null) {
				if (!can_move || Math.abs(e.clientX - start.x) + Math.abs(e.clientY - start.y) < DRAG_DISTANCE) {
					return;
				}
				outline = document.createElement('div');
				outline.className = 'panel_outline';
				outline.style.width = rect.width + 'px';
				outline.style.height = Math.min(rect.height, window.innerHeight / 2) + 'px';
				document.body.appendChild(outline);
				document.body.classList.add('panel_dragging');
			}
			position = { x: rect.left + e.clientX - start.x, y: rect.top + e.clientY - start.y, next: undefined };
			outline.style.left = position.x + 'px';
			outline.style.top = position.y + 'px';

			this.clear_drop_mark();
			if (this.is_over_sidebar(e)) {
				position.next = this.get_drop_place(name, e.clientY);
				this.show_drop_mark(name, position.next);
			}
			outline.classList.toggle('docked', position.next !== undefined);
		}, (is_canceled) => {
			this.clear_drop_mark();
			element.querySelector('h2').blur(); //spacebar must pan canvas again
			if (outline == null) {
				if (!is_canceled) {
					this.toggle_collapsed(name);
				}
				return;
			}
			outline.remove();
			document.body.classList.remove('panel_dragging');
			if (is_canceled) {
				return;
			}
			if (position.next === undefined) {
				this.float(name, position.x, position.y);
			}
			else {
				this.dock(name, position.next);
			}
		});
	}

	is_over_sidebar(event) {
		var rect = this.sidebar.getBoundingClientRect();
		//if sidebar is empty, edge of window is used
		var left = this.sidebar.classList.contains('empty') ? window.innerWidth - 60 : rect.left;
		return event.clientX >= left;
	}

	/**
	 * @returns {string[]} names of panels that are visible in sidebar
	 */
	get_docked() {
		return this.layout.order.filter((name) => this.elements[name].parentNode == this.sidebar && !this.layout.panels[name].hidden);
	}

	/**
	 * @returns {string|null} name of panel that will be after the dropped one, null = last place
	 */
	get_drop_place(name, y) {
		for (var item of this.get_docked()) {
			var rect = this.elements[item].getBoundingClientRect();
			if (item != name && y < rect.top + rect.height / 2) {
				return item;
			}
		}
		return null;
	}

	show_drop_mark(name, next) {
		if (next != null) {
			this.elements[next].classList.add('drop_before');
			return;
		}
		var last = this.get_docked().filter((item) => item != name).pop();
		if (last != undefined) {
			this.elements[last].classList.add('drop_after');
		}
	}

	clear_drop_mark() {
		for (var name of PANELS) {
			this.elements[name].classList.remove('drop_before', 'drop_after');
		}
	}

	dock(name, next) {
		var order = this.layout.order.filter((item) => item != name);
		order.splice(next == null ? order.length : order.indexOf(next), 0, name);
		this.layout.order = order;
		this.layout.panels[name].floating = null;
		this.update();
	}

	float(name, x, y) {
		this.layout.panels[name].floating = { x, y };
		this.apply();
		//position that is really used
		var element = this.elements[name];
		this.layout.panels[name].floating = { x: parseFloat(element.style.left), y: parseFloat(element.style.top) };
		this.update();
	}

	start_resize(event) {
		if (event.button != 0) {
			return;
		}
		event.preventDefault();
		var start_x = event.clientX;
		var start_width = this.layout.width;
		document.body.classList.add('panel_dragging');

		this.track_pointer(event, (e) => {
			this.layout.width = this.limit_width(start_width + start_x - e.clientX);
			this.apply();
			this.update_canvas();
		}, (is_canceled) => {
			document.body.classList.remove('panel_dragging');
			if (is_canceled) {
				this.layout.width = start_width;
			}
			if (this.layout.width != start_width || is_canceled) {
				this.update();
			}
		});
	}

}

export default GUI_panels_class;
