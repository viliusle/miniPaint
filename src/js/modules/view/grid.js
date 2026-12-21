import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Base_gui_class from './../../core/base-gui.js';
import Tools_settings_class from './../tools/settings.js';

var instance = null;

/**
 * Grid: drawn by Base_gui.draw_grid(), tools snap to it (Base_gui.get_grid_snap()).
 * Visibility and settings are saved as user settings, not in document.
 */
class View_grid_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.GUI = new Base_gui_class();
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Tools_settings = new Tools_settings_class();
	}

	//show / hide
	grid() {
		this.GUI.grid = !this.GUI.grid;
		this.save();
		config.need_render = true;
	}

	settings() {
		var _this = this;
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');
		var original = this.get_values();

		var settings = {
			title: 'Grid',
			overlay: false,
			live: true,
			params: [
				{name: "visible", title: "Show grid:", value: original.visible},
				{name: "size", title: "Size:", value: this.Helper.get_user_unit(original.size, units, resolution), comment: units},
				{name: "subdivisions", title: "Main line every:", value: original.subdivisions},
				{name: "color", title: "Color:", type: "color", value: original.color},
				{name: "snap", title: "Snap to grid:", value: original.snap},
			],
			on_change: function (params) {
				_this.set_values(_this.parse_params(params, units, resolution, original));
			},
			on_cancel: function () {
				_this.set_values(original);
			},
			on_finish: function (params) {
				_this.set_values(_this.parse_params(params, units, resolution, original));
				_this.save();
			},
		};
		this.POP.show(settings);
	}

	get_values() {
		return {
			visible: this.GUI.grid,
			size: this.GUI.grid_size[0],
			subdivisions: this.GUI.grid_subdivisions,
			color: this.GUI.grid_color,
			snap: this.GUI.grid_snap,
		};
	}

	//invalid numbers keep previous values
	parse_params(params, units, resolution, fallback) {
		var size = this.Helper.get_internal_unit(params.size, units, resolution);
		var subdivisions = Math.round(parseFloat(params.subdivisions));
		return {
			visible: params.visible == true,
			size: Number.isFinite(size) && size >= 2 ? size : fallback.size,
			subdivisions: Number.isFinite(subdivisions) && subdivisions >= 0 ? subdivisions : fallback.subdivisions,
			color: /^#[0-9a-f]{6}$/i.test(params.color) ? params.color : fallback.color,
			snap: params.snap == true,
		};
	}

	set_values(values) {
		this.GUI.grid = values.visible;
		this.GUI.grid_size = [values.size, values.size];
		this.GUI.grid_subdivisions = values.subdivisions;
		this.GUI.grid_color = values.color;
		this.GUI.grid_snap = values.snap;
		config.need_render = true;
	}

	save() {
		var values = this.get_values();
		this.Tools_settings.save_setting('grid', values.visible);
		this.Tools_settings.save_setting('grid_size', values.size);
		this.Tools_settings.save_setting('grid_subdivisions', values.subdivisions);
		this.Tools_settings.save_setting('grid_color', values.color);
		this.Tools_settings.save_setting('grid_snap', values.snap);
	}

}

export default View_grid_class;
