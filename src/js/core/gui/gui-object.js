/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Helper_class from './../../libs/helpers.js';
import Tools_settings_class from './../../modules/tools/settings.js';
import Tools_translate_class from './../../modules/tools/translate.js';
import { COMPOSITION_TITLES, get_composition_sections, get_shared_composition } from './../../modules/layer/composition.js';
import { is_group } from './../../libs/layer-groups.js';
import { is_path } from './../../libs/path.js';
import { get_box_of_style } from './../../libs/gradient.js';
import { render_fields, get_attributes_layout, get_title } from './attribute-fields.js';

//value changed with buttons or wheel is saved after this pause, ms
const SAVE_DELAY = 500;

//next change of the same field after shorter time is the same history step, ms
const MERGE_TIME = 1000;

//mouse and touch events are handled the same way
const EVENT_TYPES = {
	mousedown: 'start', mousemove: 'move', mouseup: 'end',
	touchstart: 'start', touchmove: 'move', touchend: 'end',
};

const GEOMETRY_KEYS = ['x', 'y', 'width', 'height'];

//layers of strokes have only position: their size does not change the look, and transform would change them to pixels
const STROKE_TYPES = ['brush', 'pencil'];

//layer properties that fields change
const EDITED_KEYS = [...GEOMETRY_KEYS, 'rotate', 'color', 'params', 'data', 'opacity', 'composition', 'mask_x', 'mask_y'];

//attributes of text tool that belong to letters => key of their style
const TEXT_STYLES = {
	font: 'family', size: 'size', bold: 'bold', italic: 'italic', underline: 'underline', strikethrough: 'strikethrough',
	fill: 'fill_color', stroke: 'stroke_color', stroke_size: 'stroke_size', kerning: 'kerning', leading: 'leading',
};

//parameters of whole text layer
const TEXT_LAYOUT = [
	{ key: 'text_direction', title: 'Direction', titles: { ltr: 'Left to Right', rtl: 'Right to Left' } },
	{ key: 'halign', title: 'H. Align', titles: { left: 'Left', center: 'Center', right: 'Right' } },
	{ key: 'boundary', title: 'Bounds', titles: { box: 'Box', dynamic: 'Dynamic' } },
	{ key: 'kerning', id: 'auto_kerning', title: 'Auto Kerning', titles: { none: 'None', metrics: 'Metrics' } },
	{ key: 'wrap', title: 'Wrap At', titles: { letter: 'Word + Letter', word: 'Word' } },
];

/**
 * Object that top bar edits, and fields of its properties.
 *
 * - Select tool: active layer, or box around several selected layers.
 * - Shape tools: layer that was just drawn or clicked. Other time there is no such object, and the bar shows attributes
 *   of the next shape. Handles on canvas are visible only if there is object, so user sees what will be changed.
 *
 * Change is previewed on layer, and saved as one history step by commit().
 */
class GUI_object_class {

	constructor() {
		this.Helper = new Helper_class();
		this.Tools_settings = new Tools_settings_class();
		this.Tools_translate = new Tools_translate_class();

		this.selected_id = null; //layer that shape tool edits, see get_target()
		this.keep_ratio = { image: true, other: false };
		this.bar = []; //[{definition, field}] shown in top bar
		this.bar_key = null;
		this.layer_fields = []; //opacity and composition in layers panel
		this.layer_fields_key = null;
		this.edit = null; //change that is not saved yet
		this.last_commit = { name: null, time: 0, number: 0 };

		//dragging points of shapes
		this.point_tool = null; //tool whose point is dragged
		this.is_point_drag = false; //true until next press: other tools ignore this drag
		this.is_over_point = false;
		this.set_events();
	}

	set_events() {
		//capture: before tools
		for (let type in EVENT_TYPES) {
			document.addEventListener(type, (event) => this.edit_points(event, EVENT_TYPES[type]), true);
		}
		document.addEventListener('pointerdown', (event) => {
			//other action starts, e.g. layer is dragged
			if (this.edit != null && !event.target.closest('.ui_number_input, #popups')) {
				this.commit();
			}
		}, true);
	}

	//edited object

	get_tool(name) {
		var module = app.GUI.GUI_tools.tools_modules[name];
		return module ? module.object : null;
	}

	/**
	 * @returns {object|null} tool that draws the layer
	 */
	get_layer_tool(layer) {
		return this.get_tool(layer.render_function != null ? layer.render_function[0] : layer.type);
	}

	is_shape_tool() {
		var tool = this.get_tool(config.TOOL.name);
		return tool != null && tool.is_shape === true;
	}

	is_multi() {
		return app.Layers.get_selected_layers().length > 1;
	}

	/**
	 * @returns {object|null} layer that bar and handles change, null if next shape will be new
	 */
	get_target() {
		var layer = config.layer;
		if (layer == null || layer.type == null) {
			return null;
		}
		if (config.TOOL.name == 'select') {
			return layer;
		}
		if (layer.id === this.selected_id && layer.status != 'draft' && this.is_shape_tool() && !this.is_multi()) {
			return layer;
		}
		return null;
	}

	/**
	 * shape tool edits this layer, it must be active
	 */
	select(layer_id) {
		this.selected_id = layer_id;
		config.need_render = true;
	}

	deselect() {
		this.commit();
		this.selected_id = null;
		config.need_render = true;
	}

	/**
	 * dragging of points: ends of line, corners of polygon...
	 */
	edit_points(event, type) {
		if (type == 'start') {
			this.is_point_drag = false;
		}
		if (this.point_tool == null) {
			var layer = this.get_target();
			var tool = layer != null && !this.is_multi() ? this.get_layer_tool(layer) : null;
			this.is_over_point = false;
			if (tool == null || !tool.is_shape || type == 'end' || app.Layers.is_locked(layer)) {
				return;
			}
			var key = tool.find_point(layer, config.mouse);
			if (key == null || !config.mouse.valid) {
				return;
			}
			this.is_over_point = true;
			if (type == 'start' && config.mouse.click_valid && (event.buttons === undefined || event.buttons == 1)) {
				this.point_tool = tool;
				this.is_point_drag = true;
				config.mouse_lock = true; //select tool ignores this drag
				tool.start_point_drag(layer, key, event);
			}
			return;
		}
		if (type == 'move') {
			this.point_tool.drag_point(event);
		}
		else if (type == 'end') {
			var dragged = this.point_tool;
			this.point_tool = null;
			config.mouse_lock = null;
			dragged.finish_point_drag();
		}
	}

	//definitions of fields: {key, title, item, hide_label, joined,
	//	get() => value, undefined if selected layers have different values
	//	set(layer, value) => new layer properties
	//	save_default(value) - same value for next shape, optional
	//	run() - of button
	//	layers - that are changed
	//	is_box - changes box around several layers
	//	bundle - id and title of history step}

	/**
	 * definition of field that changes only edited object
	 */
	create(key, title, item, get, set, options = {}) {
		var layer = config.layer;
		return { key, title, item, layers: [layer], get: () => get(layer), set, ...options };
	}

	/**
	 * true if position and size are of box that free transform would have: several layers, group, shapes without own size
	 */
	has_box(layer) {
		return this.is_multi() || is_group(layer) || (layer.x != null && layer.width == null);
	}

	get_transform_tool() {
		return this.get_tool('transform');
	}

	get_unit_item(min) {
		return { value: 0, min: min, max: 99999, ...(this.get_units() == 'pixels' ? { step: 1 } : { step: 0.001, button_step: 0.1 }) };
	}

	get_units() {
		return this.Tools_settings.get_setting('default_units');
	}

	to_user(value) {
		return value == null ? value
			: parseFloat(this.Helper.get_user_unit(Math.round(value), this.get_units(), this.Tools_settings.get_setting('resolution')));
	}

	to_internal(value) {
		return this.Helper.get_internal_unit(value, this.get_units(), this.Tools_settings.get_setting('resolution'));
	}

	/**
	 * @returns {object[]} position, size and rotation
	 */
	get_geometry_definitions(layer) {
		if (this.has_box(layer)) {
			return this.get_box_definitions(layer);
		}
		if (layer.x == null) {
			//adjustment layer without mask
			return [];
		}
		var tool = this.get_layer_tool(layer);
		var result = ['x', 'y'].map((key) => this.create(key, key.toUpperCase(), this.get_unit_item(-99999),
			(layer) => this.to_user(layer[key]), (layer, value) => ({ [key]: this.to_internal(value) })));

		if (STROKE_TYPES.includes(layer.type)) {
			return result;
		}
		if (tool != null && tool.is_line) {
			//from start point to end point
			result.push(
				this.create('length', 'Length', this.get_unit_item(1),
					(layer) => this.to_user(Math.hypot(layer.width, layer.height)),
					(layer, value) => tool.set_length(layer, this.to_internal(value))),
				this.create('angle', 'Angle', { value: 0, min: -360, max: 360, step: 0.1, button_step: 1 },
					(layer) => tool.get_angle(layer), (layer, value) => tool.set_angle(layer, value)),
			);
			return result;
		}

		//gradient can have negative size
		var min = layer.type == 'gradient' ? -99999 : 1;
		var ratio_key = layer.type == 'image' ? 'image' : 'other';
		var set_size = (layer, key, value) => {
			var other = key == 'width' ? 'height' : 'width';
			var changes = { [key]: this.to_internal(value) };
			if (this.keep_ratio[ratio_key] && layer[key]) {
				changes[other] = Math.round(layer[other] * changes[key] / layer[key]) || 1;
			}
			if (layer.type == 'text' && layer.params.boundary === 'dynamic') {
				//otherwise size depends on letters
				changes.params = Object.assign({}, layer.params, { boundary: 'box' });
			}
			return changes;
		};
		result.push(
			this.create('width', 'Width', this.get_unit_item(min), (layer) => this.to_user(layer.width),
				(layer, value) => set_size(layer, 'width', value)),
			this.create('height', 'Height', this.get_unit_item(min), (layer) => this.to_user(layer.height),
				(layer, value) => set_size(layer, 'height', value)),
			this.get_ratio_definition(ratio_key),
		);
		if (layer.rotate != null) {
			result.push(this.create('angle', 'Angle', { value: 0, min: -360, max: 360, step: 0.1, button_step: 1 },
				(layer) => layer.rotate, (layer, value) => ({ rotate: value })));
		}
		if (layer.width_original) {
			result.push({
				key: 'original_size', title: 'Original size', item: { type: 'button' }, layers: [layer],
				run: () => this.change_now({
					width: layer.width_original,
					height: layer.height_original,
					//center stays in place
					x: Math.round(layer.x + (layer.width - layer.width_original) / 2),
					y: Math.round(layer.y + (layer.height - layer.height_original) / 2),
				}),
			});
		}
		if (layer.type == 'image') {
			result.push({
				key: 'fit_canvas', title: 'Fit canvas', item: { type: 'button' }, layers: [layer],
				run: () => this.change_now(this.get_fit_size(layer)),
			});
		}
		return result;
	}

	get_ratio_definition(key) {
		return {
			key: 'keep_ratio', title: 'Keep ratio', item: { value: false, icon: 'link.svg' }, joined: true, is_setting: true,
			get: () => this.keep_ratio[key],
			set: (layer, value) => {
				this.keep_ratio[key] = value;
			},
		};
	}

	get_box_definitions(layer) {
		var keys = [...GEOMETRY_KEYS];
		if (!this.is_multi() && STROKE_TYPES.includes(layer.type)) {
			keys = ['x', 'y'];
		}
		var result = keys.map((key) => ({
			key: key,
			title: key.length == 1 ? key.toUpperCase() : get_title(key),
			item: this.get_unit_item(keys.indexOf(key) < 2 ? -99999 : 1),
			is_box: true,
			get: () => {
				var box = this.get_transform_tool().get_layers_box();
				return box != null ? this.to_user(box[key]) : undefined;
			},
			set: (box, value) => {
				var transform = this.get_transform_tool();
				value = this.to_internal(value);
				var other = { width: 'height', height: 'width' }[key];
				transform.set_frame(key, value);
				if (other != undefined && this.keep_ratio.other && box[key] > 0) {
					transform.set_frame(other, box[other] * value / box[key]);
				}
			},
		}));
		if (keys.length > 2) {
			result.push(this.get_ratio_definition('other'));
		}
		return result;
	}

	/**
	 * biggest size that is fully visible, in center of document
	 *
	 * @param {object} layer anything with width and height
	 * @param {float} max_scale 1 - small image is not enlarged
	 * @returns {object} keys: width, height, x, y
	 */
	get_fit_size(layer, max_scale = Infinity) {
		var scale = Math.min(config.WIDTH / layer.width, config.HEIGHT / layer.height, max_scale);
		var width = Math.max(1, Math.round(layer.width * scale));
		var height = Math.max(1, Math.round(layer.height * scale));
		return { width, height, x: Math.round((config.WIDTH - width) / 2), y: Math.round((config.HEIGHT - height) / 2) };
	}

	/**
	 * parameters of layer kind: color, border, radius...
	 */
	get_param_definitions(layer) {
		var tool = config.TOOLS.find((item) => item.name == layer.type);
		if (layer.type == 'text') {
			return [...this.get_text_definitions(layer), ...this.get_text_layout_definitions(layer)];
		}
		if (app.Layers.is_adjustment(layer)) {
			return [{
				key: 'edit_adjustment', title: 'Edit settings...', item: { type: 'button' }, layers: [layer],
				run: () => app.Recorder.run_command('layer/adjustment.edit'),
			}];
		}
		if (tool == undefined || is_group(layer) || layer.type == 'image') {
			return [];
		}
		var is_same_tool = config.TOOL === tool;
		var result = [];
		if (layer.color != null) {
			result.push(this.create('color', 'Color', '#000000', (layer) => layer.color, (layer, value) => ({ color: value }), {
				save_default: is_same_tool ? (value) => app.GUI.GUI_colors.set_color({ hex: value.slice(0, 7) }) : null,
			}));
		}
		for (let { key, hide_label, joined } of get_attributes_layout(tool.attributes)) {
			//some attributes are used only while drawing
			if (tool.name == 'rectangle' && key == 'square' || tool.name == 'ellipse' && key == 'circle'
				|| tool.name == 'pencil' && (key == 'pressure' || key == 'size') || key == 'preset' || key == 'smoothing'
				//layer was created before brush had this attribute
				|| tool.name == 'brush' && layer.params[key] === undefined) {
				continue;
			}
			let item = tool.attributes[key];
			let is_switch = typeof (item.value ?? item) == 'boolean';
			result.push(this.create(key, get_title(key), item,
				//layer of older version has no line style
				(layer) => is_switch ? !!layer.params[key] : layer.params[key] ?? (key == 'line_style' ? 'Solid' : undefined),
				(layer, value) => ({
					params: Object.assign({}, layer.params, { [key]: value }),
					...(tool.name == 'gradient' && key == 'style' ? get_gradient_position(layer, value) : {}),
				}), {
					hide_label, joined,
					save_default: is_same_tool ? (value) => app.GUI.GUI_tools.set_attribute_value(tool, key, value) : null,
				}));
		}
		if (is_path(layer.data)) {
			result.push(
				this.create('closed', 'Closed', false, (layer) => layer.data.closed,
					(layer, value) => ({ data: { ...layer.data, closed: value } })),
				{
					key: 'path_to_selection', title: 'Path to Selection', item: { type: 'button' }, layers: [layer],
					run: () => app.GUI.modules['edit/selection'].path_to_selection('replace'),
				},
			);
		}
		return result;
	}

	/**
	 * style of all letters
	 */
	get_text_definitions(layer) {
		var Text = this.get_tool('text');
		var { attributes } = config.TOOLS.find((tool) => tool.name == 'text');
		var result = [{
			key: 'edit_text', title: 'Edit text...', item: { type: 'button' }, layers: [layer],
			run: () => Text.edit_layer(),
		}];
		for (let key in TEXT_STYLES) {
			let style = TEXT_STYLES[key];
			let item = attributes[key];
			if (key == 'font') {
				item = { value: '', values: () => ['', ...item_values(attributes.font)] };
			}
			result.push(this.create(key, get_title(key), item,
				(layer) => Text.get_layer_style(layer, style),
				(layer, value) => value === '' ? {} : { data: Text.get_styled_data(layer, { [style]: value }) }));
		}
		return result;
	}

	get_text_layout_definitions(layer) {
		return TEXT_LAYOUT.map(({ key, id, title, titles }) => this.create(id || key, title, {
			values: Object.keys(titles), titles: titles,
		}, (layer) => {
			var value = layer.params[key];
			return value != null && typeof value == 'object' ? value.value : value; //legacy
		}, (layer, value) => {
			var params = Object.assign({}, layer.params, { [key]: value });
			if (key == 'text_direction' && value != layer.params[key] && params.halign != 'center') {
				//text is aligned to the side where it starts
				params.halign = value == 'rtl' ? 'right' : 'left';
			}
			return { params };
		}));
	}

	/**
	 * @returns {object[]} fields of top bar for current tool and object
	 */
	get_bar_definitions() {
		var layer = this.get_target();
		if (layer != null) {
			return [...(this.is_multi() ? [] : this.get_param_definitions(layer)), ...this.get_geometry_definitions(layer)];
		}
		if (config.TOOL.name == 'text' && config.layer != null && config.layer.type == 'text') {
			return this.get_text_layout_definitions(config.layer);
		}
		if (this.is_shape_tool() && !Object.keys(config.TOOL.attributes).some((key) => key.endsWith('_color'))) {
			//line: color of next one is the main color
			return [{
				key: 'color', title: 'Color', item: '#000000', is_setting: true,
				get: () => config.COLOR,
				set: (layer, value) => app.GUI.GUI_colors.set_color({ hex: value.slice(0, 7) }),
			}];
		}
		return [];
	}

	/**
	 * what is edited, start of top bar
	 *
	 * @returns {string|null} html
	 */
	get_label() {
		var layer = this.get_target();
		if (this.is_multi() && config.TOOL.name == 'select') {
			return '<b>' + app.Layers.get_selected_layers().length + '</b> <span class="trn">Layers</span>';
		}
		if (layer != null) {
			return '<b>' + this.Helper.escapeHtml(layer.name) + '</b>';
		}
		if (this.is_shape_tool()) {
			return '<span class="new_object trn">New</span> <span class="trn">' + app.Shortcuts.get_tool_title(config.TOOL) + '</span>';
		}
		return null;
	}

	//bar

	/**
	 * Returns string that changes when the bar needs other fields. Values are not included.
	 */
	get_bar_key() {
		var layer = this.get_target() || (config.TOOL.name == 'text' ? config.layer : null);
		return JSON.stringify([
			config.TOOL.name,
			this.get_units(),
			this.get_label(),
			layer == null ? null : [layer.id, layer.type, layer.x == null, layer.width == null, layer.rotate == null,
				layer.color == null, layer.width_original == null, this.is_locked()],
		]);
	}

	is_locked() {
		return app.Layers.get_selected_layers().some((layer) => app.Layers.is_locked(layer));
	}

	/**
	 * adds fields to container
	 *
	 * @param {HTMLElement} container
	 * @param {object[]} definitions
	 * @returns {object[]} [{definition, field}]
	 */
	render(container, definitions) {
		var is_locked = this.is_locked();
		var fields = render_fields(container, definitions.map((definition) => ({
			...definition,
			tooltip: this.Tools_translate.get_text(definition.title),
			value: definition.get ? definition.get() : undefined,
			disabled: is_locked && !definition.is_setting,
			on_change: (value, is_typing) => this.change(definition, value, is_typing),
			on_finish: () => {
				this.commit();
				this.sync(true);
			},
			on_preview: (value) => this.preview(definition, value),
			on_cancel: () => this.cancel(),
		})));
		return definitions.map((definition) => ({ definition, field: fields.get(definition.key) }));
	}

	render_bar(container) {
		this.bar_key = this.get_bar_key();
		this.bar = this.render(container, this.get_bar_definitions());
	}

	/**
	 * Shows current state of object, called after each render.
	 */
	update() {
		if (this.bar_key !== this.get_bar_key()) {
			app.GUI.GUI_tools.show_action_attributes();
		}
		this.render_layer_fields();
		this.sync();
	}

	/**
	 * @param {boolean} force also field that has focus
	 */
	sync(force = false) {
		for (var { definition, field } of [...this.bar, ...this.layer_fields]) {
			if (definition.get && (force || !field.is_focused()) && (this.edit == null || this.edit.definition !== definition)) {
				field.set_value(definition.get());
			}
		}
	}

	//layers panel

	/**
	 * opacity and composition of selected layers, they are visible with every tool
	 */
	render_layer_fields() {
		var container = document.getElementById('layer_blending');
		if (container == null) {
			return;
		}
		var layers = app.Layers.get_selected_layers();
		var sections = get_composition_sections(layers).map((section) => ({
			title: section.title && this.Tools_translate.get_text(section.title),
			values: section.values,
		}));
		var key = JSON.stringify([layers.map((layer) => layer.id), sections, this.is_locked()]);
		if (key === this.layer_fields_key) {
			return;
		}
		this.commit();
		this.layer_fields_key = key;
		container.innerHTML = '';
		var shared = (name) => {
			var values = [...new Set(layers.map((layer) => layer[name]))];
			return values.length == 1 ? values[0] : undefined;
		};
		this.layer_fields = this.render(container, [
			{
				key: 'layer_composition', title: 'Composition', hide_label: true, layers: layers,
				item: {
					values: sections.flatMap((section) => section.values), sections: sections,
					titles: COMPOSITION_TITLES,
				},
				get: () => get_shared_composition(layers),
				set: (layer, value) => ({ composition: value }),
				bundle: ['change_composition', 'Change Composition'],
			},
			{
				key: 'layer_opacity', title: 'Opacity', layers: layers,
				item: { value: 100, min: 0, max: 100, step: 1 },
				get: () => {
					var value = shared('opacity');
					return value === undefined ? value : Math.round(value);
				},
				set: (layer, value) => ({ opacity: value }),
				bundle: ['change_opacity', 'Change Opacity'],
			},
		]);
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, container);
		}
	}

	//changes

	get_properties(layer) {
		return Object.fromEntries(EDITED_KEYS.map((key) => [key, layer[key]]));
	}

	/**
	 * field was changed by user
	 *
	 * @param {object} definition
	 * @param {*} value
	 * @param {boolean} is_typing more changes can follow, field calls commit() later
	 */
	change(definition, value, is_typing) {
		if (definition.run) {
			this.commit();
			return definition.run();
		}
		if (definition.is_setting) {
			return definition.set(null, value);
		}
		if (this.edit == null && typeof value == 'number' && value === definition.get()) {
			//same value is typed again, real one can be more exact
			return;
		}
		this.preview(definition, value);
		clearTimeout(this.save_timer);
		if (typeof value != 'number') {
			return this.commit();
		}
		if (!is_typing) {
			this.save_timer = setTimeout(() => this.commit(), SAVE_DELAY);
		}
	}

	/**
	 * shows new value on canvas, commit() saves it
	 */
	preview(definition, value) {
		if (this.edit != null && this.edit.definition !== definition) {
			this.commit();
		}
		if (this.edit == null) {
			this.edit = {
				definition: definition,
				box: definition.is_box ? Object.assign({}, this.get_transform_tool().get_layers_box()) : null,
				items: definition.is_box ? [] : definition.layers.map((layer) => ({ layer, old: this.get_properties(layer), changes: {} })),
			};
		}
		this.edit.value = value;
		if (definition.is_box) {
			definition.set(this.edit.box, value);
			return;
		}
		for (var item of this.edit.items) {
			Object.assign(item.layer, item.old);
			item.changes = definition.set(item.layer, value) || {};
			this.apply(item.layer, item.changes);
		}
	}

	apply(layer, values) {
		Object.assign(layer, values);
		if (layer.type == 'text' && values.data !== undefined) {
			layer._needs_update_data = true;
		}
		if (layer !== config.layer || this.is_multi()) {
			app.Layers.invalidate_render_cache();
		}
		config.need_render = true;
		config.need_render_changed_params = true;
	}

	/**
	 * back to state before change
	 */
	cancel() {
		var edit = this.edit;
		this.edit = null;
		clearTimeout(this.save_timer);
		if (edit == null) {
			return;
		}
		if (edit.definition.is_box) {
			this.get_transform_tool().cancel();
			return;
		}
		for (var item of edit.items) {
			this.apply(item.layer, item.old);
		}
	}

	/**
	 * saves change that is only previewed: one history step
	 *
	 * @returns {Promise|null} null if there is nothing to save
	 */
	commit() {
		var edit = this.edit;
		if (edit == null) {
			return null;
		}
		var { definition, items, value } = edit;
		if (definition.is_box) {
			this.edit = null;
			clearTimeout(this.save_timer);
			return this.get_transform_tool().finish_changes();
		}
		//action must see old state
		this.cancel();
		var actions = [];
		for (var { layer, old, changes } of items) {
			var keys = Object.keys(changes).filter((key) => JSON.stringify(changes[key]) !== JSON.stringify(old[key]));
			if (keys.length > 0 && config.layers.includes(layer)) {
				actions.push(new app.Actions.Update_layer_action(layer.id, changes));
			}
		}
		if (actions.length == 0) {
			return null;
		}
		if (definition.save_default) {
			definition.save_default(value);
		}

		//keyboard arrows finish each change
		var name = definition.key + ':' + items.map((item) => item.layer.id);
		var time = Date.now();
		if (this.last_commit.name !== name || time - this.last_commit.time > MERGE_TIME || typeof value != 'number') {
			this.last_commit.number++;
		}
		this.last_commit.name = name;
		this.last_commit.time = time;
		var [id, title] = definition.bundle || ['change_layer_details', 'Change Layer Details'];
		id += '_' + this.last_commit.number;
		return app.State.do_action(new app.Actions.Bundle_action(id, title, actions), { merge_with_history: id });
	}

	/**
	 * changes active layer without preview
	 */
	change_now(changes) {
		var layer = config.layer;
		if (Object.keys(changes).every((key) => layer[key] === changes[key])) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details', [
				new app.Actions.Update_layer_action(layer.id, changes)
			])
		);
	}

}

/**
 * position of gradient in other style, its mask stays in place
 */
function get_gradient_position(layer, style) {
	var box = get_box_of_style(layer, style);
	if (layer.mask_x != null) {
		box.mask_x = layer.mask_x + layer.x - box.x;
		box.mask_y = layer.mask_y + layer.y - box.y;
	}
	return box;
}

/**
 * fonts of text tool without commands
 */
function item_values(item) {
	return item.values().filter((name) => name != '' && name[0] != '[');
}

export default GUI_object_class;
