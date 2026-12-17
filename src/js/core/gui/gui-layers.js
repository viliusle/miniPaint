/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../base-layers.js';
import Helper_class from './../../libs/helpers.js';
import Layer_rename_class from './../../modules/layer/rename.js';
import Effects_browser_class from './../../modules/effects/browser.js';
import Layer_duplicate_class from './../../modules/layer/duplicate.js';
import Layer_raster_class from './../../modules/layer/raster.js';
import Layer_mask_class from './../../modules/layer/mask.js';
import Layer_adjustment_class from './../../modules/layer/adjustment.js';
import Layer_group_class from './../../modules/layer/group.js';
import Layer_style_class from './../../modules/layer/style.js';
import Layer_lock_class from './../../modules/layer/lock.js';
import Layer_move_class from './../../modules/layer/move.js';
import { STYLE_TITLES } from './../../libs/layer-styles.js';
import { get_ancestors } from './../../libs/layer-groups.js';
import Tools_translate_class from './../../modules/tools/translate.js';

var template = `
	<div class="layer_blending" id="layer_blending"></div>

	<button type="button" class="layer_add trn" id="insert_layer" title="Insert new layer">+</button>
	<button type="button" class="layer_duplicate trn" id="layer_duplicate" title="Duplicate layer">D</button>
	<button type="button" class="layer_raster trn" id="layer_raster" title="Convert layer to raster">R</button>
	<button type="button" class="layer_mask_add trn" id="layer_mask_add" title="Add layer mask">M</button>
	<button type="button" class="layer_group_add trn" id="layer_group_add" title="New group">G</button>

	<button type="button" class="layers_arrow trn" title="Move layer down" id="layer_down">&darr;</button>
	<button type="button" class="layers_arrow trn" title="Move layer up" id="layer_up">&uarr;</button>

	<div class="layers_list" id="layers"></div>
`;

/**
 * GUI class responsible for rendering layers on right sidebar
 */
class GUI_layers_class {

	constructor(ctx) {
		this.Base_layers = new Base_layers_class();
		this.Helper = new Helper_class();
		this.Layer_rename = new Layer_rename_class();
		this.Effects_browser = new Effects_browser_class();
		this.Layer_duplicate = new Layer_duplicate_class();
		this.Layer_raster = new Layer_raster_class();
		this.Layer_mask = new Layer_mask_class();
		this.Layer_adjustment = new Layer_adjustment_class();
		this.Layer_group = new Layer_group_class();
		this.Layer_style = new Layer_style_class();
		this.Layer_lock = new Layer_lock_class();
		this.Layer_move = new Layer_move_class();
		this.Tools_translate = new Tools_translate_class();
	}

	render_main_layers() {
		document.getElementById('layers_base').innerHTML = template;
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, document.getElementById('layers_base'));
		}
		this.render_layers();
		this.set_events();
	}

	set_events() {
		var _this = this;

		document.getElementById('layers_base').addEventListener('click', function (event) {
			var target = event.target;
			if (target.id == 'insert_layer') {
				//new layer
				app.State.do_action(
					new app.Actions.Insert_layer_action()
				);
			}
			else if (target.id == 'layer_duplicate') {
				//duplicate
				_this.Layer_duplicate.duplicate();
			}
			else if (target.id == 'layer_raster') {
				//raster
				_this.Layer_raster.raster();
			}
			else if (target.id == 'layer_mask_add') {
				//add layer mask
				_this.Layer_mask.add();
			}
			else if (target.id == 'layer_group_add') {
				//new group
				_this.Layer_group.new();
			}
			else if (target.id == 'layer_group') {
				//show or hide layers of group in the list
				_this.Layer_group.toggle_collapsed(parseInt(target.dataset.id));
			}
			else if (target.id == 'layer_adjustment') {
				//edit adjustment layer
				var adjustment_id = parseInt(target.dataset.id);
				var activate = adjustment_id == config.layer.id ? Promise.resolve()
					: app.State.do_action(new app.Actions.Select_layer_action(adjustment_id));
				activate.then(() => _this.Layer_adjustment.edit());
			}
			else if (target.id == 'layer_mask') {
				//layer mask: click - edit mask or pixels, Shift+click - disable / enable
				var layer_id = parseInt(target.dataset.id);
				var select = layer_id == config.layer.id ? Promise.resolve()
					: app.State.do_action(new app.Actions.Select_layer_action(layer_id));
				select.then(() => {
					if (event.shiftKey) {
						_this.Layer_mask.toggle_enabled();
					}
					else if (!event.altKey) {
						_this.Base_layers.set_mask_edit(layer_id, !_this.Base_layers.is_mask_edit(config.layer));
					}
				});
			}
			else if (target.id == 'layer_up') {
				//move layer up, or all selected layers
				_this.Layer_move.up();
			}
			else if (target.id == 'layer_down') {
				//move layer down, or all selected layers
				_this.Layer_move.down();
			}
			else if (target.id == 'visibility') {
				//change visibility
				return app.State.do_action(
					new app.Actions.Toggle_layer_visibility_action(target.dataset.id)
				);
			}
			else if (target.id == 'lock') {
				//lock or unlock layer, or all selected layers if it is one of them
				_this.Layer_lock.toggle(parseInt(target.dataset.id));
			}
			else if (target.id == 'delete') {
				//delete layer, or all selected layers if it is one of them
				var selected = _this.Base_layers.get_selected_top_layers();
				if (selected.length > 1 && selected.some((layer) => layer.id == target.dataset.id)) {
					app.State.do_action(
						new app.Actions.Bundle_action('delete_layers', 'Delete Layers',
							selected.map((layer) => new app.Actions.Delete_layer_action(layer.id)))
					);
					return;
				}
				app.State.do_action(
					new app.Actions.Delete_layer_action(target.dataset.id)
				);
			}
			else if (target.id == 'layer_name') {
				//select layer. Ctrl + click: add or remove other selected layer, Shift + click: select layers between
				if ((event.ctrlKey || event.metaKey || event.shiftKey) && config.layer != null) {
					_this.select_more(parseInt(target.dataset.id), event.shiftKey);
					return;
				}
				if (_this.Base_layers.get_selected_layers().length > 1) {
					_this.Base_layers.set_extra_selection([]);
				}
				if (target.dataset.id == config.layer.id) {
					if (_this.Base_layers.is_mask_edit(config.layer)) {
						//click on layer name: edit pixels instead of mask
						_this.Base_layers.set_mask_edit(config.layer.id, false);
					}
					return;
				}
				app.State.do_action(
					new app.Actions.Select_layer_action(target.dataset.id)
				);
			}
			else if (target.id == 'delete_style') {
				//delete layer style
				_this.Layer_style.delete(parseInt(target.dataset.pid), target.dataset.style);
			}
			else if (target.id == 'style_name') {
				//edit layer style
				var style_layer_id = parseInt(target.dataset.pid);
				var select_layer = style_layer_id == config.layer.id ? Promise.resolve()
					: app.State.do_action(new app.Actions.Select_layer_action(style_layer_id));
				select_layer.then(() => _this.Layer_style.edit(target.dataset.style));
			}
			else if (target.id == 'delete_filter') {
				//delete filter
				app.State.do_action(
					new app.Actions.Delete_layer_filter_action(target.dataset.pid, target.dataset.id)
				);
			}
			else if (target.id == 'filter_name') {
				//edit filter
				var effects = _this.Effects_browser.get_effects_list();
				var key = target.dataset.filter.toLowerCase();
				for (var i in effects) {
					if(effects[i].title.toLowerCase() == key){
						_this.Base_layers.select(target.dataset.pid);
						var function_name = _this.Effects_browser.get_function_from_path(key);
						effects[i].object[function_name](target.dataset.id);
					}
				}
			}
		});

		document.getElementById('layers_base').addEventListener('dblclick', function (event) {
			var target = event.target;
			if (target.id == 'layer_name') {
				//rename layer
				_this.Layer_rename.rename(target.dataset.id);
			}
		});

		this.set_drag_events();
	}

	/**
	 * selects other layers together with active one: free transform, move tool, delete, duplicate, group, merge
	 *
	 * @param {int} id clicked layer
	 * @param {boolean} range all layers between active and clicked one in the list
	 */
	select_more(id, range) {
		var selected = this.Base_layers.get_selected_layers().map((layer) => layer.id);
		if (range) {
			var ids = Array.from(document.querySelectorAll('#layers .item')).map((item) => parseInt(item.dataset.id));
			var from = ids.indexOf(config.layer.id);
			var to = ids.indexOf(id);
			if (from == -1 || to == -1) {
				return;
			}
			selected = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
		}
		else if (selected.includes(id)) {
			selected = selected.filter((item) => item != id);
			if (id == config.layer.id) {
				if (selected.length == 0) {
					//last selected layer stays
					return;
				}
				//other selected layer becomes active, like in Photoshop
				return app.State.do_action(new app.Actions.Select_layer_action(selected[0]))
					.then(() => this.Base_layers.set_extra_selection(selected));
			}
		}
		else {
			selected.push(id);
		}
		this.Base_layers.set_extra_selection(selected);
	}

	/**
	 * drag layer name in the list: moves layer to other place or group. Touch scrolls the list.
	 */
	set_drag_events() {
		var list = document.getElementById('layers');
		var drag = null; //{id, x, y, active, position}

		var clear = () => {
			for (var item of list.querySelectorAll('.drop_above, .drop_below, .drop_inside')) {
				item.classList.remove('drop_above', 'drop_below', 'drop_inside');
			}
		};
		var finish = () => {
			clear();
			list.classList.remove('dragging');
			drag = null;
		};

		list.addEventListener('pointerdown', (event) => {
			if (event.button == 0 && event.pointerType != 'touch' && event.target.id == 'layer_name') {
				drag = { id: parseInt(event.target.dataset.id), x: event.clientX, y: event.clientY, active: false, position: null };
			}
		});
		document.addEventListener('pointermove', (event) => {
			if (drag == null) {
				return;
			}
			if (event.buttons == 0) {
				//button was released outside of window
				finish();
				return;
			}
			if (!drag.active && Math.abs(event.clientX - drag.x) + Math.abs(event.clientY - drag.y) < 6) {
				return;
			}
			drag.active = true;
			list.classList.add('dragging');
			clear();
			var target = this.get_drop_target(drag.id, event);
			drag.position = target ? target.position : null;
			if (target) {
				target.item.classList.add('drop_' + target.place);
			}
		});
		document.addEventListener('pointerup', () => {
			if (drag == null) {
				return;
			}
			var { id, position } = drag;
			finish();
			if (position == null) {
				return;
			}
			var layers = this.get_dragged_layers(id);
			if (layers.length > 1) {
				//all selected layers, same sequence
				var positions = this.Base_layers.get_positions_for(layers, position);
				app.State.do_action(
					new app.Actions.Bundle_action('move_layers', 'Move Layers', layers.map((layer, index) =>
						new app.Actions.Move_layer_action(layer.id, positions[index])))
				);
				return;
			}
			app.State.do_action(
				new app.Actions.Move_layer_action(id, position)
			);
		});
		document.addEventListener('pointercancel', () => {
			if (drag != null) {
				finish();
			}
		});
	}

	/**
	 * returns layers that are moved by dragging layer in the list: all selected layers if it is one of them
	 *
	 * @param {int} layer_id
	 * @returns {object[]} top first
	 */
	get_dragged_layers(layer_id) {
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length > 1 && selected.some((layer) => layer.id == layer_id)) {
			return selected;
		}
		var layer = config.layers.find((value) => value.id == layer_id);
		return layer ? [layer] : [];
	}

	/**
	 * finds where dragged layer would be dropped
	 *
	 * @param {int} layer_id dragged layer
	 * @param {PointerEvent} event
	 * @returns {{item: HTMLElement, place: string, position: object}|null} place: above, below or inside
	 */
	get_drop_target(layer_id, event) {
		var element = document.elementFromPoint(event.clientX, event.clientY);
		var item = element ? element.closest('#layers .item') : null;
		var layer = config.layers.find((value) => value.id == layer_id);
		var target = item ? config.layers.find((value) => value.id == item.dataset.id) : null;
		var dragged = this.get_dragged_layers(layer_id);
		if (layer == null || target == null || dragged.some((value) => value === target
			|| this.Base_layers.get_group_layers(value).includes(target))) {
			return null;
		}
		var rect = item.getBoundingClientRect();
		var y = (event.clientY - rect.top) / rect.height;
		if (this.Base_layers.is_group(target) && y > 0.3 && (y < 0.7 || !target.params.collapsed)) {
			//middle of group, or place between opened group and its first layer
			return { item: item, place: 'inside', position: this.Base_layers.get_position_inside(target, true) };
		}
		var above = y < 0.5;
		var siblings = this.Base_layers.get_siblings(target).filter((value) => !dragged.includes(value));
		return {
			item: item,
			place: above ? 'above' : 'below',
			position: this.Base_layers.get_position_beside(target, above, siblings),
		};
	}

	/**
	 * renders layers list
	 */
	render_layers() {
		var target_id = 'layers';
		var layers = this.Base_layers.get_sorted_layers();

		document.getElementById(target_id).innerHTML = '';
		var html = '';
		
		if (config.layer) {
			var selected = this.Base_layers.get_selected_layers();
			for (var i in layers) {
				var value = layers[i];
				var is_group = this.Base_layers.is_group(value);
				var parents = get_ancestors(config.layers, value);
				if (parents.some((group) => this.is_collapsed(group))) {
					continue;
				}
				var class_extra = '';
				if (parents.some((group) => group.visible == false)) {
					class_extra += ' hidden_by_group';
				}
				if (is_group) {
					class_extra += ' is_group';
				}
				if(value.composition === 'source-atop'){
					class_extra += ' shorter';
				}
				var locked = value.locked === true;
				if (locked) {
					class_extra += ' locked';
				}
				else if (this.Base_layers.is_locked(value)) {
					class_extra += ' locked_by_group';
				}
				if (value.id == config.layer.id){
					class_extra += ' active';
				}
				else if (selected.includes(value)) {
					class_extra += ' selected';
				}
				var has_mask = this.Base_layers.can_have_mask(value) && value.mask != null;
				var mask_edit = has_mask && this.Base_layers.is_mask_edit(value);
				var is_adjustment = this.Base_layers.is_adjustment(value);
				if (is_adjustment) {
					//mask is always edited, show it only on active layer
					mask_edit = mask_edit && value.id == config.layer.id;
					class_extra += ' adjustment';
				}
				if (has_mask) {
					class_extra += ' has_mask';
				}
				if (mask_edit) {
					class_extra += ' mask_edit';
				}

				var indent = Math.min(parents.length, 6) * 12;
				html += '<div class="item ' + class_extra + '" data-id="' + value.id + '"'
					+ (indent > 0 ? ' style="margin-left:' + indent + 'px"' : '') + '>';
				if (value.visible == true)
					html += '	<button class="visibility visible trn" id="visibility" data-id="' + value.id + '" title="Hide"></button>';
				else
					html += '	<button class="visibility trn" id="visibility" data-id="' + value.id + '" title="Show"></button>';
				html += '	<button class="delete trn" id="delete" data-id="' + value.id + '" title="Delete"></button>';
				html += '	<button class="lock' + (locked ? ' locked' : '') + ' trn" id="lock" data-id="' + value.id + '"'
					+ ' title="' + (locked ? 'Unlock' : 'Lock') + '"></button>';
				if (has_mask) {
					var mask_class = (mask_edit ? ' editing' : '') + (value.mask_enabled === false ? ' disabled' : '');
					html += '	<canvas class="layer_mask' + mask_class + '" id="layer_mask" data-id="' + value.id + '"'
						+ ' width="34" height="34" title="Layer mask: click to edit, Shift+click to disable or enable"></canvas>';
				}

				if (is_adjustment) {
					html += '	<button class="layer_adjustment trn" id="layer_adjustment" data-id="' + value.id + '" title="Edit Adjustment">&#9680;</button>';
				}

				if(value.composition === 'source-atop'){
					html += '	<button class="arrow_down" data-id="' + value.id + '" ></button>';
				}

				if (is_group) {
					html += '	<button class="layer_group trn" id="layer_group" data-id="' + value.id + '" title="Show or hide layers of group">'
						+ (this.is_collapsed(value) ? '&#9656;' : '&#9662;') + '</button>';
				}

				var layer_title = this.Helper.escapeHtml(value.name);
				
				html += '	<button class="layer_name" id="layer_name" data-id="' + value.id + '">' + layer_title + '</button>';
				html += '	<div class="clear"></div>';
				html += '</div>';

				//show styles
				var styles = Object.keys(STYLE_TITLES).filter((type) => value.styles != null && value.styles[type] != null);
				if (styles.length > 0) {
					html += '<div class="filters styles"' + (indent > 0 ? ' style="margin-left:' + indent + 'px"' : '') + '>';
					for (var type of styles) {
						html += '<div class="filter">';
						html += '	<span class="delete" id="delete_style" data-pid="' + value.id + '" data-style="' + type + '" title="delete"></span>';
						html += '	<span class="layer_name trn" id="style_name" data-pid="' + value.id + '" data-style="' + type + '">' + STYLE_TITLES[type] + '</span>';
						html += '	<div class="clear"></div>';
						html += '</div>';
					}
					html += '</div>';
				}

				//show filters
				if (layers[i].filters.length > 0) {
					html += '<div class="filters"' + (indent > 0 ? ' style="margin-left:' + indent + 'px"' : '') + '>';
					for (var j in layers[i].filters) {
						var filter = layers[i].filters[j];
						var title = this.Helper.ucfirst(filter.name);
						title = title.replace(/-/g, ' ');

						html += '<div class="filter">';
						html += '	<span class="delete" id="delete_filter" data-pid="' + layers[i].id + '" data-id="' + filter.id + '" title="delete"></span>';
						html += '	<span class="layer_name" id="filter_name" data-pid="' + layers[i].id + '" data-id="' + filter.id + '" data-filter="' + filter.name + '">' + title + '</span>';
						html += '	<div class="clear"></div>';
						html += '</div>';
					}
					html += '</div>';
				}
			}
		}

		//register
		document.getElementById(target_id).innerHTML = html;
		this.rendered_masks = this.get_masks_state();
		this.render_mask_thumbnails(document.getElementById(target_id));
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, document.getElementById(target_id));
		}
	}

	/**
	 * true if layers of group are not shown in the list. Group of active layer is always open.
	 */
	is_collapsed(group) {
		return group.params.collapsed === true && !get_ancestors(config.layers, config.layer).includes(group);
	}

	/**
	 * returns string that changes when layers get or lose mask, or it is disabled
	 */
	get_masks_state() {
		return config.layers.map((layer) => layer.mask == null ? '' : layer.id + ':' + layer.mask_enabled).join(',');
	}

	/**
	 * draws layer masks into thumbnails: white = visible, black = hidden
	 */
	render_mask_thumbnails(container) {
		if (container == null) {
			container = document.getElementById('layers');
			if (container == null) {
				return;
			}
			if (this.rendered_masks != null && this.rendered_masks !== this.get_masks_state()) {
				//mask added, deleted or disabled (also by undo): list shows old state
				this.render_layers();
				return;
			}
		}
		var canvases = container.querySelectorAll('canvas.layer_mask');
		for (var canvas of canvases) {
			var layer = config.layers.find((item) => item.id == canvas.dataset.id);
			if (layer == null || layer.mask == null || canvas._mask === layer.mask) {
				//mask is immutable: same object, same thumbnail
				continue;
			}
			canvas._mask = layer.mask;
			var ctx = canvas.getContext('2d');
			var w = canvas.width;
			var h = canvas.height;
			var scale = Math.min(w / layer.mask.width, h / layer.mask.height);
			var dw = Math.max(1, layer.mask.width * scale);
			var dh = Math.max(1, layer.mask.height * scale);
			//mask alpha as white
			ctx.clearRect(0, 0, w, h);
			ctx.drawImage(layer.mask, (w - dw) / 2, (h - dh) / 2, dw, dh);
			ctx.globalCompositeOperation = 'source-in';
			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, w, h);
			//over black
			ctx.globalCompositeOperation = 'destination-over';
			ctx.fillStyle = '#000000';
			ctx.fillRect(0, 0, w, h);
			ctx.globalCompositeOperation = 'source-over';
		}
	}
}

export default GUI_layers_class;
