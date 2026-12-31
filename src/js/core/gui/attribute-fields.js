/*
 * Fields of top bar and layers panel: number, switch, list, color, button. Kind of field depends on its config, same
 * format as attributes in config.TOOLS.
 */

import { get_valid_stops, get_css_gradient } from './../../libs/gradient.js';
import { open_gradient_dialog } from './../components/gradient-editor.js';

/**
 * @param {object} definition
 * @returns {string} number, boolean, color, select, gradient or button
 */
function get_kind(definition) {
	var { item } = definition;
	if (item !== null && typeof item == 'object') {
		if (item.type) {
			return item.type;
		}
		if (typeof item.value == 'boolean' || typeof item.value == 'number') {
			return typeof item.value;
		}
		return 'select';
	}
	if (typeof item == 'string' && item[0] == '#') {
		return 'color';
	}
	return typeof item;
}

function create_label(definition, parent) {
	if (definition.hide_label) {
		parent.title = definition.tooltip || definition.title;
		return;
	}
	var label = document.createElement('label');
	label.id = 'attribute_label_' + definition.key;
	label.className = 'trn';
	label.innerHTML = definition.title + ':';
	parent.appendChild(label);
}

function create_button(definition, value, is_toggle) {
	var { key, title, item } = definition;
	var element = document.createElement('button');
	element.type = 'button';
	element.id = key;
	element.className = 'trn';
	element.innerHTML = title;
	if (item.icon) {
		element.classList.add('ui_icon_button', 'input_height');
		element.title = title;
		element.innerHTML = '<img style="width:16px;height:16px;" alt="' + title + '" src="images/icons/' + item.icon + '" />';
	}
	else if (is_toggle) {
		element.classList.add('ui_toggle_button');
	}
	if (!is_toggle) {
		element.addEventListener('click', () => definition.on_change());
		return { element, set_value() {} };
	}
	element.setAttribute('aria-pressed', value === true);
	element.addEventListener('click', () => {
		var new_value = element.getAttribute('aria-pressed') !== 'true';
		element.setAttribute('aria-pressed', new_value);
		definition.on_change(new_value);
	});
	return { element, set_value: (value) => element.setAttribute('aria-pressed', value === true) };
}

function create_number(definition, value) {
	var { key, item } = definition;
	var settings = typeof item == 'object' ? item : {};
	var input = document.createElement('input');
	input.type = 'number';
	input.setAttribute('aria-labelledby', 'attribute_label_' + key);
	var $field = $(input).uiNumberInput({
		id: key,
		min: settings.min ?? 1,
		max: settings.max ?? (key === 'power' ? 100 : 999),
		value: value ?? NaN,
		step: settings.step || 1,
		button_step: settings.button_step,
		exponentialStepButtons: !settings.step,
	});
	var element = $field[0];
	var native_input = element.querySelector('input');
	var set_value = (value) => {
		$field.uiNumberInput('set_value', value ?? NaN);
		//different values of several layers
		native_input.placeholder = value == null ? '\u2014' : '';
	};
	set_value(value);

	$field.on('input', () => {
		if (native_input.value === '') {
			//user deletes old value to type other one
			if (definition.on_cancel) definition.on_cancel();
			return;
		}
		definition.on_change($field.uiNumberInput('get_value'), native_input === document.activeElement);
	});
	if (definition.on_finish) {
		$field.on('change blur', () => definition.on_finish());
		native_input.addEventListener('keydown', (event) => {
			if (event.key == 'Escape') {
				definition.on_cancel();
				native_input.blur();
			}
			else if (event.key == 'Enter') {
				//shortcuts work again, e.g. undo
				native_input.blur();
			}
		});
	}
	return {
		element,
		set_value,
		is_focused: () => native_input === document.activeElement,
		set_disabled: (disabled) => $field.uiNumberInput('set_disabled', disabled),
	};
}

function create_select(definition, value) {
	var { key, item } = definition;
	var element = document.createElement('select');
	element.id = key;
	element.setAttribute('aria-labelledby', 'attribute_label_' + key);
	var values = typeof item.values === 'function' ? item.values() : item.values;
	//sections: [{title, values}], option groups with translated titles
	var sections = item.sections || [{ title: null, values: values }];
	for (var section of sections) {
		var parent = element;
		if (section.title) {
			parent = document.createElement('optgroup');
			parent.label = section.title;
			element.appendChild(parent);
		}
		for (var option_value of section.values) {
			var option = document.createElement('option');
			option.className = 'trn';
			option.value = option_value;
			option.text = item.titles ? item.titles[option_value] ?? option_value : option_value;
			parent.appendChild(option);
		}
	}
	element.value = value ?? '';
	element.addEventListener('change', () => definition.on_change(element.value));
	return { element, set_value: (value) => element.value = value ?? '' };
}

function create_color(definition, value) {
	var input = document.createElement('input');
	input.type = 'color';
	var $field = $(input).uiColorInput({ id: definition.key, value: value || '#000000' })
		.on('change', () => definition.on_change($field.uiColorInput('get_value')));
	return {
		element: $field[0],
		set_value: (value) => $field.uiColorInput('set_value', value || '#000000'),
	};
}

/**
 * button that shows gradient and opens its dialog, value is list of stops
 */
function create_gradient(definition, value) {
	var element = document.createElement('button');
	element.type = 'button';
	element.id = definition.key;
	element.className = 'ui_gradient_input';
	element.setAttribute('aria-labelledby', 'attribute_label_' + definition.key);
	var set_value = (new_value) => {
		if (value !== new_value || element.firstChild == null) {
			value = new_value;
			element.innerHTML = '<span></span>';
			element.firstChild.style.background = get_css_gradient(get_valid_stops(value));
		}
	};
	set_value(value);
	element.addEventListener('click', () => open_gradient_dialog(value, {
		on_preview: definition.on_preview,
		on_cancel: definition.on_preview ? definition.on_cancel : null,
		on_finish: (new_value) => {
			set_value(new_value);
			definition.on_change(new_value);
		},
	}));
	return { element, set_value };
}

function add_defaults(field) {
	field.is_focused = field.is_focused || (() => false);
	field.set_disabled = field.set_disabled || ((disabled) => {
		for (var element of [field.element, ...field.element.querySelectorAll('input')]) {
			element.disabled = disabled;
		}
	});
}

/**
 * Adds fields to container. Icon buttons that follow each other become one group.
 *
 * @param {HTMLElement} container
 * @param {object[]} definitions
 *     key, title
 *     item - config of field, same as value in config.TOOLS[].attributes, or {type: 'button'}
 *     value - undefined or null if it is not known
 *     hide_label - title is shown only as tooltip
 *     tooltip - translated title
 *     joined - field belongs to previous one, e.g. color of border
 *     disabled
 *     on_change(value, is_typing)
 *     on_finish(), on_cancel() - of number fields, optional
 *     on_preview(value) - of gradient, optional: value while dialog is opened, on_cancel() follows if it is cancelled
 * @returns {Map<string, object>} key => {element, set_value(value), is_focused(), set_disabled(disabled)}
 */
export function render_fields(container, definitions) {
	var fields = new Map();
	var group = null;
	for (var definition of definitions) {
		var kind = get_kind(definition);
		var parent;
		var is_icon = (kind == 'boolean' || kind == 'button') && definition.item.icon;
		if (is_icon && group != null) {
			parent = group;
			group.parentNode.classList.add(definition.key);
		}
		else {
			parent = document.createElement('div');
			parent.className = 'item ' + definition.key + (definition.joined ? ' joined' : '');
			container.appendChild(parent);
			group = null;
			if (is_icon) {
				group = document.createElement('div');
				group.className = 'ui_button_group no_wrap';
				parent.appendChild(group);
				parent = group;
			}
		}

		var field;
		if (kind == 'boolean' || kind == 'button') {
			field = create_button(definition, definition.value, kind == 'boolean');
		}
		else {
			create_label(definition, parent);
			var create = { number: create_number, select: create_select, color: create_color, gradient: create_gradient }[kind];
			if (create == undefined) {
				throw new Error('Unsupported attribute type: ' + kind + ', ' + definition.key);
			}
			field = create(definition, definition.value);
		}
		parent.appendChild(field.element);
		add_defaults(field);
		if (definition.disabled) {
			field.set_disabled(true);
		}
		fields.set(definition.key, field);
	}
	return fields;
}

/**
 * @param {string} key name of attribute in config.TOOLS
 * @returns {string}
 */
export function get_title(key) {
	return (key[0].toUpperCase() + key.slice(1)).replace(/_/g, ' ');
}

/**
 * Sequence of tool attributes in the bar: fill and border are shown as one control each (switch, color, size).
 *
 * @param {object} attributes config.TOOLS[].attributes
 * @returns {{key: string, hide_label: boolean, joined: boolean}[]}
 */
export function get_attributes_layout(attributes) {
	var keys = Object.keys(attributes);
	var first = [];
	if (attributes.fill_color !== undefined) {
		first = ['fill', 'fill_color', 'border', 'border_color', 'border_size', 'line_style'].filter((key) => keys.includes(key));
	}
	return [...first, ...keys.filter((key) => !first.includes(key))].map((key) => {
		var joined = first.includes(key)
			&& (key == 'fill_color' && keys.includes('fill') || (key.startsWith('border_') || key == 'line_style') && keys.includes('border'));
		return { key, hide_label: joined, joined };
	});
}
