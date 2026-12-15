/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Text_class from './../../tools/text.js';
import Base_layers_class from "../base-layers";
import Tools_settings_class from './../../modules/tools/settings.js';
import Helper_class from './../../libs/helpers.js';
import Tools_translate_class from './../../modules/tools/translate.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

var template = `
	<div class="row">
		<span class="trn label">X</span>
		<input type="number" id="detail_x" step="any" />
		<button class="extra reset trn" type="button" id="reset_x" title="Reset">Reset</button>
	</div>
	<div class="row">
		<span class="trn label">Y:</span>
		<input type="number" id="detail_y" step="any" />
		<button class="extra reset trn" type="button" id="reset_y" title="Reset">Reset</button>
	</div>
	<div class="row">
		<span class="trn label">Width:</span>
		<input type="number" id="detail_width" step="any" />
		<button class="extra reset trn" type="button" id="reset_size" title="Reset">Reset</button>
	</div>
	<div class="row">
		<span class="trn label">Height:</span>
		<input type="number" id="detail_height" step="any" />
	</div>
	<hr />
	<div class="row">
		<span class="trn label">Rotate:</span>
		<input type="number" min="-360" max="360" id="detail_rotate" />
		<button class="extra reset trn" type="button" id="reset_rotate" title="Reset">Reset</button>
	</div>
	<div class="row">
		<span class="trn label">Opacity:</span>
		<input type="number" min="0" max="100" id="detail_opacity" />
		<button class="extra reset trn" type="button" id="reset_opacity" title="Reset">Reset</button>
	</div>
	<div class="row">
		<span class="trn label">Color:</span>
		<input style="padding: 0px;" type="color" id="detail_color" />
	</div>
	<div id="parameters_container"></div>
	<div id="text_detail_params">
		<div class="row center">
			<span class="trn label">&nbsp;</span>
			<button type="button" class="trn dots" id="detail_param_text">Edit text...</button>
		</div>
		<div class="row">
			<span class="trn label" title="Resize Boundary">Bounds:</span>
			<select id="detail_param_boundary">
				<option value="box">Box</option>
				<option value="dynamic">Dynamic</option>
			</select>
		</div>
		<div class="row">
			<span class="trn label" title="Auto Kerning">Kerning:</span>
			<select id="detail_param_kerning">
				<option value="none">None</option>
				<option value="metrics">Metrics</option>
			</select>
		</div>
		<div class="row" hidden> <!-- Future implementation -->
			<span class="trn label">Direction:</span>
			<select id="detail_param_text_direction">
				<option value="ltr">Left to Right</option>
				<option value="rtl">Right to Left</option>
				<option value="ttb">Top to Bottom</option>
				<option value="btt">Bottom to Top</option>
			</select>
		</div>
		<div class="row" hidden> <!-- Future implementation -->
			<span class="trn label">Wrap:</span>
			<select id="detail_param_wrap_direction">
				<option value="ltr">Left to Right</option>
				<option value="rtl">Right to Left</option>
				<option value="ttb">Top to Bottom</option>
				<option value="btt">Bottom to Top</option>
			</select>
		</div>
		<div class="row">
			<span class="trn label">Wrap At:</span>
			<select id="detail_param_wrap">
				<option value="letter">Word + Letter</option>
				<option value="word">Word</option>
			</select>
		</div>
		<div class="row">
			<span class="trn label" title="Horizontal Alignment">H. Align:</span>
			<select id="detail_param_halign">
				<option value="left">Left</option>
				<option value="center">Center</option>
				<option value="right">Right</option>
			</select>
		</div>
		<div class="row" hidden> <!-- Future implementation -->
			<span class="trn label" title="Vertical Alignment">V. Align:</span>
			<select id="detail_param_valign">
				<option value="top">Top</option>
				<option value="middle">Middle</option>
				<option value="bottom">Bottom</option>
			</select>
		</div>
	<div>
`;

/**
 * GUI class responsible for rendering selected layer details block on right sidebar
 */
class GUI_details_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Text = new Text_class();
		this.Base_layers = new Base_layers_class();
		this.Tools_settings = new Tools_settings_class();
		this.Helper = new Helper_class();
		this.layer_details_active = false;
		this.Tools_translate = new Tools_translate_class();
	}

	render_main_details() {
		document.getElementById('toggle_details').innerHTML = template;
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, document.getElementById('toggle_details'));
		}
		this.render_details(true);
	}

	render_details(events = false) {
		this.render_general('x', events);
		this.render_general('y', events);
		this.render_general('width', events);
		this.render_general('height', events);

		this.render_general('rotate', events);
		this.render_general('opacity', events);
		this.render_color(events);
		this.render_reset(events);

		//several selected layers: only basic fields
		var same_kind = this.get_same_kind_layers() != null;
		document.getElementById('detail_rotate').closest('.row').style.display = same_kind ? '' : 'none';

		//text - special case
		if (config.layer != undefined && config.layer.type == 'text' && same_kind) {
			document.getElementById('text_detail_params').style.display = 'block';
			document.getElementById('detail_color').closest('.row').style.display = 'none';
		}
		else{
			document.getElementById('text_detail_params').style.display = 'none';

			if (config.layer != undefined && (config.layer.color === null || config.layer.type == 'image'
				|| config.layer.type == 'adjustment' || !same_kind)) {
				//hide color
				document.getElementById('detail_color').closest('.row').style.display = 'none';
			}
			else {
				//show color
				document.getElementById('detail_color').closest('.row').style.display = 'block';
			}
		}

		//add params
		this.render_more_parameters();

		this.render_text(events);
		this.render_general_select_param('boundary', events);
		this.render_general_select_param('kerning', events);
		this.render_general_select_param('text_direction', events);
		this.render_general_select_param('wrap', events);
		this.render_general_select_param('wrap_direction', events);
		this.render_general_select_param('halign', events);
		this.render_general_select_param('valign', events);
	}

	/**
	 * true if more layers are selected: fields show and change all of them
	 */
	is_multi() {
		return this.Base_layers.get_selected_layers().length > 1;
	}

	/**
	 * returns layers that field changes: active layer, or selected layers that have this property
	 *
	 * @param {string} key rotate, opacity...
	 * @returns {object[]}
	 */
	get_value_layers(key) {
		var layers = this.is_multi() ? this.Base_layers.get_selected_layers() : [config.layer];
		return layers.filter((layer) => layer != null && layer[key] != null);
	}

	/**
	 * true if field changes box around several selected layers (free transform), not layer properties
	 */
	is_box_key(key) {
		return ['x', 'y', 'width', 'height'].includes(key) && this.is_multi();
	}

	get_transform_tool() {
		return app.GUI.GUI_tools.tools_modules.transform.object;
	}

	/**
	 * value that field shows
	 *
	 * @param {string} key
	 * @returns {{value: number|null, enabled: boolean}} value null: layers have different values
	 */
	get_field_value(key) {
		if (this.is_box_key(key)) {
			var box = this.get_transform_tool().get_layers_box();
			return box != null ? { value: box[key], enabled: true } : { value: null, enabled: false };
		}
		var values = [...new Set(this.get_value_layers(key).map((layer) => layer[key]))];
		if (values.length == 0) {
			return { value: null, enabled: false };
		}
		return { value: values.length == 1 ? values[0] : null, enabled: true };
	}

	/**
	 * returns layers that fields of one layer kind (color, text and tool parameters) change
	 *
	 * @returns {object[]|null} active layer, null if several layers are selected: only basic fields are shown (X, Y,
	 *     width, height, opacity)
	 */
	get_same_kind_layers() {
		if (config.layer == null || this.is_multi()) {
			return null;
		}
		return [config.layer];
	}

	/**
	 * returns value that all layers have, undefined if they are different
	 */
	get_shared_value(layers, get_value) {
		var values = [...new Set(layers.map(get_value))];
		return values.length == 1 ? values[0] : undefined;
	}

	/**
	 * changes parameter of layers, one history step
	 *
	 * @param {object[]} layers
	 * @param {string} key
	 * @param {*} value
	 */
	set_params(layers, key, value) {
		layers = layers.filter((layer) => config.layers.includes(layer) && layer.params[key] !== value);
		if (layers.length == 0) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details', layers.map((layer) =>
				new app.Actions.Update_layer_action(layer.id, {
					params: Object.assign({}, layer.params, { [key]: value })
				})))
		);
	}

	/**
	 * Preview of parameter while it is changed. It is restored before set_params() saves it.
	 *
	 * @param {Array} items [{layer, value}]
	 * @param {string} key
	 * @param {*} value
	 */
	preview_params(items, key, value) {
		for (var item of items) {
			item.layer.params[key] = value;
		}
		this.Base_layers.invalidate_render_cache();
		config.need_render = true;
		config.need_render_changed_params = true;
	}

	restore_params(items, key) {
		for (var item of items) {
			item.layer.params[key] = item.value;
		}
		this.Base_layers.invalidate_render_cache();
	}

	render_general(key, events) {
		var layer = config.layer;
		var _this = this;
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');
		var is_unit = ['x', 'y', 'width', 'height'].includes(key);

		if (layer != undefined) {
			var target = document.getElementById('detail_' + key);
			target.dataset.layer = layer.id;
			var field = this.get_field_value(key);
			if (document.activeElement === target && this.is_multi()) {
				//user is changing it, preview of several layers is not in their properties yet
			}
			else if (!field.enabled) {
				target.value = '';
				target.placeholder = '';
				target.disabled = true;
			}
			else {
				var value = field.value;
				if (value == null) {
					//different values
					target.value = '';
				}
				else if (is_unit) {
					//convert units
					target.value = this.Helper.get_user_unit(this.is_box_key(key) ? Math.round(value) : value, units, resolution);
				}
				else {
					target.value = Math.round(value);
				}
				target.placeholder = value == null ? '—' : '';
				target.disabled = false;
			}
		}

		if (events) {
			//events
			var target = document.getElementById('detail_' + key);
			if(target == undefined){
				console.log('Error: missing details event target ' + 'detail_' + key);
				return;
			}
			var parse = (input) => {
				//settings can be changed after events were added
				var value = is_unit ? _this.Helper.get_internal_unit(input.value,
					_this.Tools_settings.get_setting('default_units'), _this.Tools_settings.get_setting('resolution'))
					: parseInt(input.value);
				if (input.min !== '' && value < parseFloat(input.min)) {
					value = parseFloat(input.min);
				}
				if (input.max !== '' && value > parseFloat(input.max)) {
					value = parseFloat(input.max);
				}
				return value;
			};
			//what is changed: {text: field at start, box: true, layers: [{layer, value}] with values in internal units}
			let edit = null;
			var preview = (input) => {
				var value = parse(input);
				if (edit == null || !isFinite(value)) {
					return;
				}
				if (edit.box) {
					_this.get_transform_tool().set_frame(key, value);
					return;
				}
				for (var item of edit.layers) {
					item.layer[key] = value;
				}
				if (edit.layers.length > 1) {
					_this.Base_layers.invalidate_render_cache();
				}
				config.need_render = true;
			};
			target.addEventListener('focus', function (e) {
				edit = {
					text: this.value,
					box: _this.is_box_key(key),
					layers: _this.is_box_key(key) ? [] : _this.get_value_layers(key)
						.map((layer) => ({ layer: layer, value: layer[key] })),
				};
				if (edit.box) {
					//changes of other tool are applied first
					app.GUI.finish_tool_changes();
				}
			});
			target.addEventListener('blur', function (e) {
				if (edit == null) {
					return;
				}
				var current = edit;
				edit = null;
				var value = parse(this);
				var changed = this.value !== current.text && isFinite(value);
				if (current.box) {
					//box of several layers: free transform is applied, one history step
					var transform = _this.get_transform_tool();
					if (changed) {
						transform.finish_changes();
					}
					else {
						transform.cancel();
					}
					return;
				}
				//back to values at start: action saves them for undo
				for (var item of current.layers) {
					item.layer[key] = item.value;
				}
				if (current.layers.length > 1) {
					_this.Base_layers.invalidate_render_cache();
				}
				config.need_render = true;
				var layers = current.layers.filter((item) => config.layers.includes(item.layer) && item.value !== value);
				if (changed && layers.length > 0) {
					app.State.do_action(
						new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details',
							layers.map((item) => new app.Actions.Update_layer_action(item.layer.id, {
								[key]: value
							})))
					);
				}
			});
			target.addEventListener('change', function (e) {
				preview(this);
			});
			target.addEventListener('keyup', function (e) {
				//for edge....
				if (e.keyCode != 13) {
					return;
				}
				preview(this);
			});
		}
	}

	render_general_param(key, events) {
		var layer = config.layer;

		if (layer != undefined) {
			var target = document.getElementById('detail_param_' + key);
			if (layer.params[key] == null) {
				target.value = '';
				target.disabled = true;
			}
			else {
				if (typeof layer.params[key] == 'boolean') {
					//boolean
					if(target.tagName == 'BUTTON'){
						if(layer.params[key]){
							target.classList.add('active');
						}
						else{
							target.classList.remove('active');
						}
					}
				}
				else {
					//common
					target.value = layer.params[key];
				}
				target.disabled = false;
			}
		}

		if (events) {
			//events
			var target = document.getElementById('detail_param_' + key);
			let focus_value = null;
			target.addEventListener('focus', function (e) {
				focus_value = parseInt(this.value);
			});
			target.addEventListener('blur', function (e) {
				var value = parseInt(this.value);
				config.layer.params[key] = focus_value;
				let params_copy = JSON.parse(JSON.stringify(config.layer.params));
				params_copy[key] = value;
				if (focus_value !== value) {
					app.State.do_action(
						new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details', [
							new app.Actions.Update_layer_action(config.layer.id, {
								params: params_copy
							})
						])
					);
				}
			});
			target.addEventListener('change', function (e) {
				var value = parseInt(this.value);
				config.layer.params[key] = value;
				config.need_render = true;
				config.need_render_changed_params = true;

			});
			target.addEventListener('click', function (e) {
				if (typeof config.layer.params[key] != 'boolean')
					return;
				this.classList.toggle('active');
				config.layer.params[key] = !config.layer.params[key];
				config.need_render = true;
				config.need_render_changed_params = true;
			});
		}
	}

	render_general_select_param(key, events){
		var layer = config.layer;
		var _this = this;

		if (layer != undefined) {
			var target = document.getElementById('detail_param_' + key);
			var layers = this.get_same_kind_layers() || [layer];
			var get_value = (item) => item.params[key] != null && typeof item.params[key] == 'object'
				? item.params[key].value : item.params[key]; //legacy

			if (layer.params[key] == null) {
				target.value = '';
				target.disabled = true;
			}
			else {
				var value = this.get_shared_value(layers, get_value);
				//different values: nothing is shown
				target.value = value === undefined ? '' : value;
				target.disabled = false;
			}
		}

		if (events) {
			//events
			var target = document.getElementById('detail_param_' + key);
			let items = null; //[{layer, value}] at start
			target.addEventListener('focus', function (e) {
				items = (_this.get_same_kind_layers() || [config.layer])
					.map((item) => ({ layer: item, value: item.params[key] }));
			});
			target.addEventListener('blur', function (e) {
				if (items == null) {
					return;
				}
				var current = items;
				items = null;
				_this.restore_params(current, key);
				if (this.value !== '') {
					_this.set_params(current.map((item) => item.layer), key, this.value);
				}
			});
			target.addEventListener('change', function (e) {
				if (items != null) {
					_this.preview_params(items, key, this.value);
				}
			});
		}
	}

	/**
	 * item: color
	 */
	render_color(events) {
		var layer = config.layer;
		var _this = this;

		let $colorInput;
		if (events) {
			$colorInput = $(document.getElementById('detail_color')).uiColorInput();
		} else {
			$colorInput = $(document.getElementById('detail_color'));
		}

		if (layer != undefined) {
			$colorInput.uiColorInput('set_value', layer.color);
		}

		if (events) {
			//events
			$colorInput.on('change', function (e) {
				const value = $colorInput.uiColorInput('get_value');
				//active layer, or all selected layers of the same kind
				var layers = (_this.get_same_kind_layers() || [config.layer])
					.filter((item) => item.color != null && item.color !== value);
				if (layers.length > 0) {
					app.State.do_action(
						new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details',
							layers.map((item) => new app.Actions.Update_layer_action(item.id, {
								color: value
							})))
					);
				}
			});
		}
	}

	/**
	 * item: size reset button
	 */
	render_reset(events) {
		var layer = config.layer;

		if (layer != undefined) {
			//size
			var layers = this.get_value_layers('width_original');
			if (layers.length > 0) {
				document.getElementById('reset_size').classList.remove('hidden');
			}
			else {
				document.getElementById('reset_size').classList.add('hidden');
			}
		}

		if (events) {
			//events
			document.getElementById('reset_x').addEventListener('click', () => this.reset_position('x'));
			document.getElementById('reset_y').addEventListener('click', () => this.reset_position('y'));
			document.getElementById('reset_size').addEventListener('click', () => {
				this.reset_layers('width_original', (item) => item.width !== item.width_original
					|| item.height !== item.height_original,
				(item) => ({ width: item.width_original, height: item.height_original }));
			});
			document.getElementById('reset_rotate').addEventListener('click', () => {
				this.reset_layers('rotate', (item) => item.rotate, () => ({ rotate: 0 }));
			});
			document.getElementById('reset_opacity').addEventListener('click', () => {
				this.reset_layers('opacity', (item) => item.opacity != 100, () => ({ opacity: 100 }));
			});
		}
	}

	/**
	 * X or Y to 0: of active layer, or of box around selected layers
	 *
	 * @param {string} key x or y
	 */
	async reset_position(key) {
		if (this.is_box_key(key)) {
			await app.GUI.finish_tool_changes();
			var transform = this.get_transform_tool();
			var box = transform.get_layers_box();
			if (box != null && Math.round(box[key]) != 0) {
				transform.set_frame(key, 0);
				return transform.finish_changes();
			}
			return;
		}
		this.reset_layers(key, (item) => item[key], () => ({ [key]: 0 }));
	}

	/**
	 * changes active layer, or all selected layers that have property, one history step
	 *
	 * @param {string} key property that layers must have
	 * @param {function} is_changed layer -> boolean
	 * @param {function} get_values layer -> new values
	 */
	reset_layers(key, is_changed, get_values) {
		var layers = this.get_value_layers(key).filter(is_changed);
		if (layers.length == 0) {
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('change_layer_details', 'Change Layer Details',
				layers.map((layer) => new app.Actions.Update_layer_action(layer.id, get_values(layer))))
		);
	}

	/**
	 * item: text
	 */
	render_text(events) {
		if (events) {
			//events
			document.getElementById('detail_param_text').addEventListener('click', function (e) {
				document.querySelector('#tools_container #text').click();
				document.getElementById('text_tool_keyboard_input').focus();
				config.need_render = true;
			});
		}
	}

	/**
	 * parameters of layer kind (border size, fill...): of active layer, or of all selected layers if they are of the
	 * same kind
	 */
	render_more_parameters() {
		var _this = this;
		var target_id = "parameters_container";
		const itemContainer = document.getElementById(target_id);

		if(this.layer_details_active == true){
			return;
		}

		itemContainer.innerHTML = "";

		var layers = this.get_same_kind_layers();
		if(!config.layer || typeof config.layer.params == 'undefined' || config.layer.type == 'text' || layers == null) {
			return;
		}

		//find layer parameters settings
		var params_config = null;
		for (var i in config.TOOLS) {
			if (config.TOOLS[i].name == config.layer.type) {
				params_config =  config.TOOLS[i];
			}
		}
		if(params_config == null){
			return;
		}

		for (var k in params_config.attributes) {
			var item = params_config.attributes[k];

			//hide some fields, in future name should start with underscore
			if(params_config.name == 'rectangle' && k == 'square'
				|| params_config.name == 'ellipse' && k == 'circle'
				|| params_config.name == 'pencil' && k == 'pressure'
				|| params_config.name == 'pencil' && k == 'size'
				|| k == 'preset' || k == 'smoothing'
				//layer was created before brush had this attribute
				|| params_config.name == 'brush' && config.layer.params[k] === undefined){
				continue;
			}
			//undefined: selected layers have different values
			let shared = this.get_shared_value(layers, (layer) => layer.params[k]);

			//row
			let item_row = document.createElement('div');
			item_row.className = 'row';
			itemContainer.appendChild(item_row);

			//title
			var title = k[0].toUpperCase() + k.slice(1);
			title = title.replace("_", " ");
			let item_title = document.createElement('span');
			item_title.className = 'trn label';
			item_title.innerHTML = title;
			item_row.appendChild(item_title);

			//value
			if (typeof item == 'boolean' || (typeof item == 'object' && typeof item.value == 'boolean')) {
				//boolean - true, false

				const elementInput = document.createElement('button');
				elementInput.type = 'button';
				elementInput.className = 'trn ui_toggle_button';
				elementInput.innerHTML = title;

				elementInput.dataset.key = k;
				item_row.appendChild(elementInput);

				//different values: off, click turns on for all
				elementInput.setAttribute('aria-pressed', shared === true);

				//events
				elementInput.addEventListener('click', function (e) {
					let new_value = elementInput.getAttribute('aria-pressed') !== 'true';
					_this.set_params(layers, this.dataset.key, new_value);
				});
			}
			else if (typeof item == 'number' || (typeof item == 'object' && typeof item.value == 'number')) {
				//numbers

				const elementInput = document.createElement('input');
				elementInput.type = 'number';
				elementInput.dataset.key = k;
				item_row.appendChild(elementInput);

				let min = 1;
				let max = k === 'power' ? 100 : 999;
				let step = null;
				if (typeof item == 'object') {
					if (item.min != null) {
						min = item.min;
					}
					if (item.max != null) {
						max = item.max;
					}
					if (item.step != null) {
						step = item.step;
					}
				}
				elementInput.setAttribute('min', min);
				elementInput.setAttribute('max', max);
				if (item.step != null) {
					elementInput.setAttribute('step', step);
				}
				if (shared === undefined) {
					elementInput.setAttribute('placeholder', '\u2014');
				}
				else {
					elementInput.setAttribute('value', shared);
				}

				//events
				let focus_text = null;
				let items = null; //[{layer, value}] at start
				elementInput.addEventListener('focus', function (e) {
					focus_text = this.value;
					items = layers.map((layer) => ({ layer: layer, value: layer.params[this.dataset.key] }));
					_this.layer_details_active = true;
				});
				elementInput.addEventListener('blur', function (e) {
					//on leave
					_this.layer_details_active = false;
					if (items == null) {
						return;
					}
					let key = this.dataset.key;
					let current = items;
					items = null;
					_this.restore_params(current, key);
					let new_value = parseInt(this.value);
					if (this.value !== focus_text && isFinite(new_value)) {
						_this.set_params(layers, key, new_value);
					}
					else {
						config.need_render = true;
					}
				});
				elementInput.addEventListener('change', function (e) {
					//on change - lots of events here in short time
					let new_value = parseInt(this.value);
					if (items != null && isFinite(new_value)) {
						_this.preview_params(items, this.dataset.key, new_value);
					}
				});
			}
			else if (typeof item == 'string' && item[0] == '#') {
				//color

				var elementInput = document.createElement('input');
				elementInput.type = 'color';
				const $colorInput = $(elementInput).uiColorInput({
						id: k,
						value: item
					})
					.on('change', () => {
						let key = $colorInput.uiColorInput('get_id');
						_this.set_params(layers, key, $colorInput.uiColorInput('get_value'));
					});
				//different values: color of active layer
				$colorInput.uiColorInput('set_value', config.layer.params[k]);

				item_row.appendChild($colorInput[0]);
			}
			else {
				alertify.error('Error: unsupported attribute type:' + typeof item + ', ' + k);
			}
		}
	}

}

export default GUI_details_class;
