/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Dialog_class from './../libs/popup.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

const STORAGE_KEY = 'brush_presets';
const ATTRIBUTES = ['size', 'flow', 'hardness', 'spacing', 'smoothing', 'pressure', 'pressure_flow'];

var instance = null;

/**
 * Brush presets: saved values of brush attributes, shared by all tools with "preset" attribute. Built-in presets are in
 * config.BRUSH_PRESETS, presets of user in config.user_brush_presets and browser storage.
 */
class Brush_presets_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.POP = new Dialog_class();
		this.load();
	}

	load() {
		config.user_brush_presets = {};
		try {
			var saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
			for (var name in saved) {
				var preset = this.normalize(saved[name]);
				if (this.clean_name(name) == name && preset != null) {
					config.user_brush_presets[name] = preset;
				}
			}
		}
		catch (error) {
			//storage is disabled or broken
		}
	}

	store() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(config.user_brush_presets));
		}
		catch (error) {
			alertify.error('Preset can not be saved in this browser.');
		}
	}

	/**
	 * returns only known attributes with correct types, or null
	 */
	normalize(preset) {
		if (preset == null || !(preset.size > 0)) {
			return null;
		}
		var result = {};
		for (var key of ATTRIBUTES) {
			if (typeof preset[key] == (key.startsWith('pressure') ? 'boolean' : 'number')) {
				result[key] = preset[key];
			}
		}
		return result;
	}

	/**
	 * name is shown as HTML in dialogs
	 */
	clean_name(name) {
		return String(name).replace(/[<>&"'\[\]]/g, '').trim().substring(0, 40);
	}

	get_preset(name) {
		for (var list of [config.BRUSH_PRESETS, config.user_brush_presets]) {
			if (Object.prototype.hasOwnProperty.call(list, name)) {
				return list[name];
			}
		}
		return null;
	}

	/**
	 * attribute of active tool was changed
	 *
	 * @param {{key: string, value: *}} change
	 */
	on_params_update(change) {
		var attributes = config.TOOL.attributes;
		if (attributes.preset == undefined) {
			return;
		}
		if (change.key != 'preset') {
			if (ATTRIBUTES.includes(change.key)) {
				//values are not from preset anymore
				attributes.preset.value = 'Custom';
				var element = document.querySelector('#action_attributes #preset');
				if (element) {
					element.value = 'Custom';
				}
			}
			return;
		}

		if (change.value == '[Save Preset...]') {
			attributes.preset.value = 'Custom';
			this.save_dialog();
		}
		else if (change.value == '[Delete Preset...]') {
			attributes.preset.value = 'Custom';
			this.delete_dialog();
		}
		else {
			this.apply(change.value);
		}
	}

	/**
	 * sets attributes of active tool
	 */
	apply(name) {
		var preset = this.get_preset(name);
		if (preset == null) {
			return;
		}
		var attributes = config.TOOL.attributes;
		for (var key in preset) {
			if (attributes[key] === undefined) {
				continue;
			}
			if (typeof attributes[key] == 'object') {
				attributes[key].value = preset[key];
			}
			else {
				attributes[key] = preset[key];
			}
			app.GUI.GUI_tools.save_attribute(config.TOOL.name, key, preset[key]);
		}
	}

	save_dialog() {
		var tool = config.TOOL;
		this.POP.show({
			title: 'Save Brush Preset',
			params: [
				{ name: 'name', title: 'Name:', value: 'My Brush' },
			],
			on_finish: (params) => {
				var name = this.clean_name(params.name);
				if (name == '' || name == 'Custom' || config.BRUSH_PRESETS[name] != undefined) {
					alertify.error('Please use other name.');
					return;
				}
				var preset = {};
				for (var key of ATTRIBUTES) {
					var value = tool.attributes[key];
					if (value !== undefined) {
						preset[key] = value !== null && typeof value == 'object' ? value.value : value;
					}
				}
				config.user_brush_presets[name] = this.normalize(preset);
				this.store();
				tool.attributes.preset.value = name;
				app.GUI.GUI_tools.show_action_attributes();
			},
		});
	}

	delete_dialog() {
		var names = Object.keys(config.user_brush_presets);
		if (names.length == 0) {
			alertify.error('There are no saved presets.');
			return;
		}
		this.POP.show({
			title: 'Delete Brush Preset',
			params: [
				{ name: 'name', title: 'Name:', value: names[0], values: names, type: 'select' },
			],
			on_finish: (params) => {
				delete config.user_brush_presets[params.name];
				this.store();
				for (var tool of config.TOOLS) {
					if (tool.attributes.preset && tool.attributes.preset.value == params.name) {
						tool.attributes.preset.value = 'Custom';
					}
				}
				app.GUI.GUI_tools.show_action_attributes();
			},
		});
	}

}

export default Brush_presets_class;
