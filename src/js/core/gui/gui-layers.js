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
import Layer_clip_class from './../../modules/layer/clip.js';
import Layer_delete_class from './../../modules/layer/delete.js';
import { STYLE_TITLES } from './../../libs/layer-styles.js';
import { get_ancestors } from './../../libs/layer-groups.js';
import Tools_translate_class from './../../modules/tools/translate.js';

var template = `
	<div class="layers_head">
		<div class="layer_blending" id="layer_blending"></div>

		<div class="layers_toolbar" role="toolbar">
			<button type="button" class="layer_add trn" id="insert_layer" title="Insert new layer"></button>
			<button type="button" class="layer_group_add trn" id="layer_group_add" title="New group"></button>
			<button type="button" class="layer_duplicate trn" id="layer_duplicate" title="Duplicate layer"></button>
			<button type="button" class="layer_mask_add trn" id="layer_mask_add" title="Add layer mask"></button>
			<button type="button" class="layer_clip_toggle trn" id="layer_clipped" title="Clip to layer below" aria-pressed="false"></button>
			<button type="button" class="layer_raster trn" id="layer_raster" title="Convert layer to raster"></button>
			<span class="separator"></span>
			<button type="button" class="layer_up trn" id="layer_up" title="Move layer up"></button>
			<button type="button" class="layer_down trn" id="layer_down" title="Move layer down"></button>
			<span class="separator"></span>
			<button type="button" class="layer_delete trn" id="layer_delete" title="Delete layer"></button>
		</div>
	</div>

	<div class="layers_list" id="layers"></div>
`;

//groups inside of groups are not moved right after this level, names would not fit
const MAX_LEVEL = 6;

//pixels, 2 times bigger than in css
const THUMBNAIL_SIZE = 44;

//layers that are not images: icon from images/icons/, shapes have icon of their tool
const TYPE_ICONS = { text: 'text', brush: 'brush', pencil: 'pencil', gradient: 'layer-gradient' };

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
		this.Layer_clip = new Layer_clip_class();
		this.Layer_delete = new Layer_delete_class();
		this.thumbnails = new WeakMap(); //layer.link => small canvas, link is immutable
		this.type_icons = {}; //layer type => canvas
		this.rename = null; //{id, value, input}, name that is edited in the list
		this.is_pointer_down = false;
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
			var target = _this.get_event_target(event);
			if (target == null) {
				return;
			}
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
			else if (target.id == 'layer_clipped') {
				//clip to layer below, or release
				_this.Layer_clip.clip();
			}
			else if (target.id == 'layer_group_add') {
				//new group
				_this.Layer_group.new();
			}
			else if (target.id == 'layer_group') {
				//show or hide layers of group in the list
				_this.Layer_group.toggle_collapsed(parseInt(target.dataset.id), event.altKey);
			}
			else if (target.id == 'layer_effects') {
				//show or hide styles and filters of layer in the list
				_this.toggle_effects(parseInt(target.dataset.id), event.altKey);
			}
			else if (target.id == 'layer_delete') {
				//delete active layer, or all selected layers
				_this.Layer_delete.delete();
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
						app.Recorder.warn_not_recorded();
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
						app.Recorder.warn_not_recorded();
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
			var target = _this.get_event_target(event);
			if (target != null && target.id == 'layer_name' && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
				_this.start_rename(parseInt(target.dataset.id));
			}
		});

		document.addEventListener('pointerdown', () => this.is_pointer_down = true, true);
		for (var type of ['pointerup', 'pointercancel']) {
			document.addEventListener(type, () => this.is_pointer_down = false, true);
		}

		this.set_drag_events();
	}

	/**
	 * returns element with id that was clicked. Whole row works as layer name, except its buttons.
	 *
	 * @param {Event} event
	 * @returns {HTMLElement|null}
	 */
	get_event_target(event) {
		if (event.target.closest('.layer_rename')) {
			return null;
		}
		var button = event.target.closest('button, canvas[id]');
		if (button != null) {
			return button;
		}
		var item = event.target.closest('#layers .item');
		return item ? item.querySelector('.layer_name') : null;
	}

	/**
	 * shows or hides styles and filters of layer in the list. Not undoable, like groups. Saved in JSON file.
	 *
	 * @param {int} layer_id
	 * @param {boolean} all same for all layers
	 */
	toggle_effects(layer_id, all = false) {
		var layer = this.Base_layers.get_layer(layer_id);
		var collapsed = layer.effects_collapsed !== true;
		for (var item of all ? config.layers : [layer]) {
			item.effects_collapsed = collapsed;
		}
		this.render_layers();
	}

	/**
	 * changes layer name in the list: Enter or click outside saves it, Escape cancels
	 *
	 * @param {int} layer_id
	 * @param {string} [value] text that was already typed, list was rendered again
	 */
	start_rename(layer_id, value) {
		var layer = config.layers.find((item) => item.id == layer_id);
		var button = document.querySelector('#layers .item[data-id="' + layer_id + '"] .layer_name');
		if (layer == null || button == null) {
			return;
		}
		var input = document.createElement('input');
		input.type = 'text';
		input.className = 'layer_rename';
		input.value = value === undefined ? layer.name : value;
		var rename = { id: layer_id, input: input };
		this.rename = rename;

		var finish = (save) => {
			if (input.parentNode != null) {
				input.replaceWith(button);
			}
			var name = input.value.trim();
			if (save && name != '' && name != layer.name && config.layers.includes(layer)) {
				button.textContent = name;
				this.Layer_rename.set_name(layer_id, name);
			}
		};
		input.addEventListener('keydown', (event) => {
			event.stopPropagation();
			if (event.isComposing) {
				return;
			}
			if ((event.key == 'Enter' || event.key == 'Escape') && this.rename === rename) {
				this.rename = null;
				finish(event.key == 'Enter');
			}
		});
		input.addEventListener('blur', () => {
			if (this.rename !== rename) {
				//already finished, or list was rendered again with new input
				return;
			}
			this.rename = null;
			if (this.is_pointer_down) {
				//saving renders the list, element that is being clicked must stay until its click event
				document.addEventListener('pointerup', () => setTimeout(() => finish(true)), { once: true });
				return;
			}
			finish(true);
		});
		button.replaceWith(input);
		input.focus();
		if (value === undefined) {
			input.select();
		}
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
	 * drag layer row in the list: moves layer to other place or group. Touch scrolls the list.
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
			var target = this.get_event_target(event);
			if (event.button == 0 && event.pointerType != 'touch' && target != null && target.id == 'layer_name') {
				drag = { id: parseInt(target.dataset.id), x: event.clientX, y: event.clientY, active: false, position: null };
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
		var container = document.getElementById('layers');
		var rename = this.rename;
		this.rename = null;

		var html = '';
		if (config.layer) {
			var selected = this.Base_layers.get_selected_layers();
			document.getElementById('layer_clipped').setAttribute('aria-pressed', this.Layer_clip.is_clipped());
			for (var layer of this.Base_layers.get_sorted_layers()) {
				var parents = get_ancestors(config.layers, layer);
				if (parents.some((group) => this.is_collapsed(group))) {
					continue;
				}
				html += this.get_layer_html(layer, parents, selected);
			}
		}

		//register
		container.innerHTML = html;
		this.rendered_state = this.get_list_state();
		this.render_thumbnails(container);
		this.render_mask_thumbnails(container);
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, container);
		}
		if (rename != null) {
			//user is still typing
			this.start_rename(rename.id, rename.input.value);
		}
	}

	/**
	 * @param {object} layer
	 * @param {object[]} parents groups of layer
	 * @param {object[]} selected selected layers
	 * @returns {string} row of layer and rows of its styles and filters
	 */
	get_layer_html(layer, parents, selected) {
		var is_active = layer.id == config.layer.id;
		var is_group = this.Base_layers.is_group(layer);
		var is_adjustment = this.Base_layers.is_adjustment(layer);
		var is_clipped = layer.clipped === true;
		var is_locked = layer.locked === true;
		var has_mask = this.Base_layers.can_have_mask(layer) && layer.mask != null;
		//mask of adjustment layer is always edited, show it only on active layer
		var mask_edit = has_mask && this.Base_layers.is_mask_edit(layer) && (!is_adjustment || is_active);
		var styles = Object.keys(STYLE_TITLES).filter((type) => layer.styles != null && layer.styles[type] != null);
		var has_effects = styles.length > 0 || layer.filters.length > 0;

		var classes = Object.entries({
			active: is_active,
			selected: !is_active && selected.includes(layer),
			is_group: is_group,
			adjustment: is_adjustment,
			clipped: is_clipped,
			hidden_layer: layer.visible == false,
			hidden_by_group: parents.some((group) => group.visible == false),
			locked: is_locked,
			locked_by_group: !is_locked && this.Base_layers.is_locked(layer),
			has_mask: has_mask,
			mask_edit: mask_edit,
			has_effects: has_effects,
		}).filter((item) => item[1]).map((item) => item[0]).join(' ');
		var id = 'data-id="' + this.Helper.escapeHtml(String(layer.id)) + '"';
		var level = ' style="--level:' + Math.min(parents.length, MAX_LEVEL) + '"';
		var name = this.Helper.escapeHtml(layer.name);

		var html = '<div class="item ' + classes + '" ' + id + level + '>';
		html += '<button type="button" class="visibility trn' + (layer.visible == true ? ' visible' : '') + '" id="visibility" ' + id
			+ ' title="' + (layer.visible == true ? 'Hide' : 'Show') + '"></button>';
		if (is_group) {
			html += '<button type="button" class="layer_group toggle_arrow trn" id="layer_group" ' + id
				+ ' aria-expanded="' + !this.is_collapsed(layer) + '" title="Show or hide layers of group"></button>';
		}
		if (is_clipped) {
			html += '<span class="layer_clip"></span>';
		}
		html += this.get_thumbnail_html(layer, id);
		if (has_mask) {
			var mask_class = (mask_edit ? ' editing' : '') + (layer.mask_enabled === false ? ' disabled' : '');
			html += '<canvas class="layer_mask trn' + mask_class + '" id="layer_mask" ' + id + ' width="' + THUMBNAIL_SIZE + '"'
				+ ' height="' + THUMBNAIL_SIZE + '" title="Layer mask: click to edit, Shift+click to disable or enable"></canvas>';
		}
		html += '<button type="button" class="layer_name" id="layer_name" ' + id + ' title="' + name + '"'
			+ (is_active ? ' aria-current="true"' : '') + '>' + name + '</button>';
		html += '<span class="layer_actions">';
		html += '<button type="button" class="delete trn" id="delete" ' + id + ' title="Delete"></button>';
		html += '<button type="button" class="lock trn' + (is_locked ? ' locked' : '') + '" id="lock" ' + id
			+ ' title="' + (is_locked ? 'Unlock' : 'Lock') + '"></button>';
		html += '</span>';
		if (has_effects) {
			html += '<button type="button" class="layer_effects trn" id="layer_effects" ' + id
				+ ' aria-expanded="' + (layer.effects_collapsed !== true) + '" title="Show or hide effects of layer"></button>';
		}
		html += '</div>';

		if (has_effects && layer.effects_collapsed !== true) {
			html += '<div class="filters"' + level + '>';
			for (var type of styles) {
				html += this.get_effect_html('style', STYLE_TITLES[type],
					'data-pid="' + this.Helper.escapeHtml(String(layer.id)) + '" data-style="' + type + '"');
			}
			for (var filter of layer.filters) {
				html += this.get_effect_html('filter', this.Helper.ucfirst(filter.name).replace(/-/g, ' '),
					'data-pid="' + this.Helper.escapeHtml(String(layer.id)) + '" data-id="' + this.Helper.escapeHtml(String(filter.id)) + '" data-filter="' + this.Helper.escapeHtml(filter.name) + '"');
			}
			html += '</div>';
		}
		return html;
	}

	/**
	 * @param {string} kind style or filter
	 * @param {string} title
	 * @param {string} data attributes
	 * @returns {string}
	 */
	get_effect_html(kind, title, data) {
		return '<div class="filter">'
			+ '<button type="button" class="effect_name trn" id="' + kind + '_name" ' + data + '>' + this.Helper.escapeHtml(title) + '</button>'
			+ '<button type="button" class="delete trn" id="delete_' + kind + '" ' + data + ' title="Delete"></button>'
			+ '</div>';
	}

	/**
	 * @param {object} layer
	 * @param {string} id attribute
	 * @returns {string} pixels of image, or icon of other layers
	 */
	get_thumbnail_html(layer, id) {
		if (this.Base_layers.is_group(layer)) {
			return '<span class="layer_thumbnail icon folder"></span>';
		}
		if (this.Base_layers.is_adjustment(layer)) {
			return '<button type="button" class="layer_thumbnail icon layer_adjustment trn" id="layer_adjustment" ' + id
				+ ' title="Edit Adjustment"></button>';
		}
		if (TYPE_ICONS[layer.type]) {
			return '<span class="layer_thumbnail icon" style="--icon:url(images/icons/' + TYPE_ICONS[layer.type] + '.svg)"></span>';
		}
		return '<canvas class="layer_thumbnail' + (layer.type == 'image' ? ' pixels' : layer.type == null ? '' : ' shape') + '" '
			+ 'data-id="' + this.Helper.escapeHtml(String(layer.id)) + '" width="' + THUMBNAIL_SIZE + '" height="' + THUMBNAIL_SIZE + '"></canvas>';
	}

	/**
	 * draws image layers and icons of shapes into thumbnails
	 */
	render_thumbnails(container) {
		for (var canvas of container.querySelectorAll('canvas.layer_thumbnail')) {
			var layer = config.layers.find((item) => item.id == canvas.dataset.id);
			var source = null;
			if (layer != null && layer.type == 'image') {
				source = this.get_image_thumbnail(layer.link);
			}
			else if (layer != null && layer.type != null) {
				source = this.get_type_icon(layer.type);
			}
			if (source == null || canvas._source === source) {
				continue;
			}
			canvas._source = source;
			var ctx = canvas.getContext('2d');
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
		}
	}

	/**
	 * @param {HTMLCanvasElement|HTMLImageElement} link
	 * @returns {HTMLCanvasElement|null} null if image is not loaded yet
	 */
	get_image_thumbnail(link) {
		var width = link ? link.naturalWidth || link.width : 0;
		var height = link ? link.naturalHeight || link.height : 0;
		if (!width || !height || link.complete === false) {
			return null;
		}
		var result = this.thumbnails.get(link);
		if (result == undefined) {
			result = this.create_thumbnail(link, width, height);
			this.thumbnails.set(link, result);
		}
		return result;
	}

	create_thumbnail(source, width, height) {
		var canvas = document.createElement('canvas');
		canvas.width = canvas.height = THUMBNAIL_SIZE;
		var scale = Math.min(THUMBNAIL_SIZE / width, THUMBNAIL_SIZE / height);
		var w = Math.max(1, width * scale);
		var h = Math.max(1, height * scale);
		var ctx = canvas.getContext('2d');
		ctx.imageSmoothingQuality = 'medium';
		ctx.drawImage(source, (THUMBNAIL_SIZE - w) / 2, (THUMBNAIL_SIZE - h) / 2, w, h);
		return canvas;
	}

	/**
	 * @param {string} type type of layer, same as name of its tool
	 * @returns {HTMLCanvasElement|null} same icon as in menu of shapes
	 */
	get_type_icon(type) {
		if (this.type_icons[type] === undefined) {
			var tools = app.GUI && app.GUI.GUI_tools.tools_modules;
			if (!tools || !tools.shape) {
				//not loaded yet
				return null;
			}
			var Shape = tools.shape.object;
			this.type_icons[type] = Shape.is_shape(type) ? Shape.create_icon(type, 22, 22) : null;
		}
		return this.type_icons[type];
	}

	/**
	 * true if layers of group are not shown in the list. Group of active layer is always open.
	 */
	is_collapsed(group) {
		return group.params.collapsed === true && !get_ancestors(config.layers, config.layer).includes(group);
	}

	/**
	 * returns string that changes when layers get or lose mask, it is disabled, or type or clipping of layer is changed
	 */
	get_list_state() {
		return config.layers.map((layer) => layer.id + ':' + layer.type + (layer.clipped ? ':clipped' : '') + (layer.mask == null ? '' : ':' + layer.mask_enabled)).join(',');
	}

	/**
	 * pixels, masks, types or clipping of layers could be changed without rendering the list (also by undo)
	 */
	update_thumbnails() {
		var container = document.getElementById('layers');
		if (container == null) {
			return;
		}
		if (this.rendered_state != null && this.rendered_state !== this.get_list_state()) {
			this.render_layers();
			return;
		}
		this.render_thumbnails(container);
		this.render_mask_thumbnails(container);
	}

	/**
	 * draws layer masks into thumbnails: white = visible, black = hidden
	 */
	render_mask_thumbnails(container) {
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
