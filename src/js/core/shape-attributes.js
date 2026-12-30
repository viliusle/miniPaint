/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

/*
 * Attributes of shape tools are remembered between page loads. Look (fill, border, size of line) is shared: shapes with fill
 * have one style, lines have other one. Other attributes, e.g. radius, belong to one shape. Tool with own_style: true (pen)
 * does not share anything.
 *
 * Saved format: {shape_style: {key: value}, line_style: {key: value}, <tool>: {key: value}}, only values changed by user.
 */

const STORAGE_KEY = 'shape_attributes';
const STYLE_KEYS = ['fill', 'fill_color', 'border', 'border_color', 'border_size', 'line_style', 'size'];

//limits of number field if attribute has no own, see attribute-fields.js
const DEFAULT_MIN = 1;
const DEFAULT_MAX = 999;

/**
 * @param {object} tool item of config.TOOLS
 * @param {string} key
 * @returns {string} place of attribute in saved data, tools with the same place share the value
 */
function get_group(tool, key) {
	if (tool.own_style || !STYLE_KEYS.includes(key)) {
		return tool.name;
	}
	return tool.attributes.fill_color !== undefined ? 'shape_style' : 'line_style';
}

function is_object(attribute) {
	return attribute !== null && typeof attribute == 'object';
}

function set_value(tool, key, value) {
	if (is_object(tool.attributes[key])) {
		tool.attributes[key].value = value;
	}
	else {
		tool.attributes[key] = value;
	}
}

/**
 * @param {*} attribute item of config.TOOLS[].attributes
 * @param {*} value
 * @returns {boolean} true if attribute can have this value
 */
function is_valid(attribute, value) {
	var settings = is_object(attribute) ? attribute : { value: attribute };
	if (typeof value != typeof settings.value) {
		return false;
	}
	if (settings.values) {
		return settings.values.includes(value);
	}
	if (typeof value == 'number') {
		return value >= (settings.min ?? DEFAULT_MIN) && value <= (settings.max ?? DEFAULT_MAX);
	}
	if (typeof value == 'string') {
		return /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
	}
	return typeof value == 'boolean';
}

function read_saved() {
	try {
		var saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
		return is_object(saved) && !Array.isArray(saved) ? saved : {};
	}
	catch (error) {
		//storage is disabled or broken
		return {};
	}
}

/**
 * @param {object[]} shapes items of config.TOOLS
 */
export function load_shape_attributes(shapes) {
	var saved = read_saved();
	for (var tool of shapes) {
		for (var key in tool.attributes) {
			var value = saved[get_group(tool, key)]?.[key];
			if (is_valid(tool.attributes[key], value)) {
				set_value(tool, key, value);
			}
		}
		if (!tool.own_style && tool.attributes.fill === false && tool.attributes.border === false) {
			//first shape would be invisible
			tool.attributes.fill = true;
		}
	}
}

/**
 * Attribute of shape was changed: shapes with the same style get it too, and it is saved.
 *
 * @param {object[]} shapes items of config.TOOLS
 * @param {object} tool changed one
 * @param {string} key
 * @param {*} value
 */
export function save_shape_attribute(shapes, tool, key, value) {
	var group = get_group(tool, key);
	for (var other of shapes) {
		if (other.attributes[key] !== undefined && get_group(other, key) == group) {
			set_value(other, key, value);
		}
	}
	if (!is_valid(tool.attributes[key], value)) {
		return;
	}
	var saved = read_saved();
	saved[group] = { ...saved[group], [key]: value };
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
	}
	catch (error) {
		//storage is disabled or full, value is used until page is closed
	}
}
