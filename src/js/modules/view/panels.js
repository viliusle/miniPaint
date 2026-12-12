import GUI_panels_class from './../../core/gui/gui-panels.js';

/**
 * View > Panels
 */
class View_panels_class {

	constructor() {
		this.GUI_panels = new GUI_panels_class();
	}

	/**
	 * @param {string} name panel
	 */
	toggle(name) {
		this.GUI_panels.toggle_visible(name);
	}

	is_checked(name) {
		return this.GUI_panels.is_visible(name) && !this.GUI_panels.is_all_hidden();
	}

	toggle_all() {
		this.GUI_panels.set_all_hidden(!this.GUI_panels.is_all_hidden());
	}

	reset() {
		this.GUI_panels.reset();
	}

}

export default View_panels_class;
