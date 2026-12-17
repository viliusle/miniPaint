import Base_gui_class from './../../core/base-gui.js';

/**
 * View > Status Bar
 */
class View_status_bar_class {

	constructor() {
		this.Base_gui = new Base_gui_class();
	}

	status_bar() {
		this.Base_gui.GUI_status_bar.toggle_visible();
	}

	is_checked() {
		return this.Base_gui.GUI_status_bar.is_visible() && !this.Base_gui.GUI_panels.is_all_hidden();
	}

}

export default View_status_bar_class;
