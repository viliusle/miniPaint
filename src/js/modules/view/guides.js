import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Base_layers_class from './../../core/base-layers.js';
import Base_gui_class from './../../core/base-gui.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Tools_settings_class from './../tools/settings.js';
import app from './../../app.js';

var instance = null;

/**
 * Guides: menu dialogs, and dragging with mouse or touch:
 * - drag from top ruler creates horizontal guide, from left ruler vertical one,
 * - with Select object tool, guide on canvas can be moved,
 * - guide dropped outside of document (or on ruler) is deleted.
 * Snaps to document edges and center, grid, and edges and centers of layers (Shift: no snap).
 */
class View_guides_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.Tools_settings = new Tools_settings_class();
		this.Helper = new Helper_class();

		this.HIT_DISTANCE = 4; //screen pixels
		this.HIT_DISTANCE_TOUCH = 10;
		this.SNAP_DISTANCE = 6; //screen pixels
		this.drag = null;
		this.block_up_event = false;

		this.set_events();
	}

	toggle() {
		config.guides_enabled = !config.guides_enabled;
		this.Tools_settings.save_setting('guides', config.guides_enabled);
		config.need_render = true;
	}

	insert() {
		var _this = this;
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		//convert units
		var position = 20;
		var position = this.Helper.get_user_unit(position, units, resolution);

		var settings = {
			title: 'Insert guides',
			params: [
				{name: "type", title: "Type:", values: ["Vertical", "Horizontal"], value :"Vertical"},
				{name: "position", title: "Position:",  value: position},
			],
			on_finish: function (params) {
				_this.insert_handler(params);
			},
		};
		this.POP.show(settings);
	}

	insert_handler(data){
		var type = data.type;
		var position = parseFloat(data.position);
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		//convert units
		position = this.Helper.get_internal_unit(position, units, resolution);
		if (isNaN(position) || position === 0) {
			return;
		}

		var x = null;
		var y = null;
		if(type == 'Vertical')
			x = position;
		if(type == 'Horizontal')
			y = position;

		this.enable_guides();
		this.set_guides([...config.guides, {x: x, y: y}], 'New guide');
	}

	update(){
		var _this = this;
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		var params = [];
		for(var i in config.guides){
			var guide = config.guides[i];

			//convert units
			var value = guide.x;
			var value = this.Helper.get_user_unit(value, units, resolution);

			if(guide.y === null) {
				params.push({name: i, title: "Vertical:", value: value});
			}
		}
		for(var i in config.guides){
			var guide = config.guides[i];

			//convert units
			var value = guide.y;
			var value = this.Helper.get_user_unit(value, units, resolution);

			if(guide.x === null) {
				params.push({name: i, title: "Horizontal:", value: value});
			}
		}

		var settings = {
			title: 'Update guides',
			params: params,
			on_finish: function (params) {
				_this.update_handler(params);
			},
		};
		this.POP.show(settings);
	}

	update_handler(data){
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		var guides = config.guides.map((guide) => ({x: guide.x, y: guide.y}));
		for (var i in data) {
			var key = parseInt(i);
			var value = parseFloat(data[i]);

			//convert units
			value = this.Helper.get_internal_unit(value, units, resolution);

			if (guides[key].x === null)
				guides[key].y = value;
			else
				guides[key].x = value;
		}

		//remove empty
		guides = guides.filter((guide) => guide.x !== 0 && guide.y !== 0
			&& !isNaN(guide.x) && !isNaN(guide.y));

		this.set_guides(guides, 'Update guides');
	}

	remove(params) {
		this.set_guides([], 'Remove guides');
	}

	/**
	 * replaces guides as one undo step, if they changed
	 *
	 * @param {object[]} guides
	 * @param {string} name history name
	 */
	set_guides(guides, name) {
		if (JSON.stringify(guides) == JSON.stringify(config.guides)) {
			return;
		}
		return app.State.do_action(new app.Actions.Set_guides_action(guides, name));
	}

	enable_guides() {
		if (config.guides_enabled == false) {
			config.guides_enabled = true;
			this.Tools_settings.save_setting('guides', true);
			alertify.warning('Guides enabled.');
		}
	}

	//dragging

	set_events() {
		//window, capture: comes before tools, they must not get events of guide dragging
		window.addEventListener('pointerdown', (event) => this.on_pointerdown(event), true);
		window.addEventListener('pointermove', (event) => this.on_pointermove(event), true);
		window.addEventListener('pointerup', (event) => this.on_pointerup(event, false), true);
		window.addEventListener('pointercancel', (event) => this.on_pointerup(event, true), true);
		window.addEventListener('blur', () => this.cancel_drag(), false);

		//mouse and touch events, generated by same pointer
		var block = (event) => {
			var is_up = event.type == 'mouseup' || event.type == 'touchend' || event.type == 'touchcancel';
			if (this.drag != null || (is_up && this.block_up_event)) {
				event.stopPropagation();
				if (is_up && this.drag == null) {
					this.block_up_event = false;
				}
			}
		};
		for (var type of ['mousedown', 'mousemove', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'touchcancel']) {
			window.addEventListener(type, block, true);
		}
	}

	/**
	 * true if canvas events go somewhere else: panning with space, compare preview, ...
	 */
	is_canvas_busy() {
		var main_wrapper = document.getElementById('main_wrapper');
		return this.Base_layers.compare_preview != null
			|| (main_wrapper != null && main_wrapper.classList.contains('space_pan'));
	}

	on_pointerdown(event) {
		this.block_up_event = false;
		if (this.drag != null) {
			//other pointer
			if (event.isPrimary == false) {
				event.stopPropagation();
			}
			return;
		}
		if (event.isPrimary == false || event.button !== 0 || event.target.closest == undefined) {
			return;
		}
		if (config.layers.length == 0 || this.is_canvas_busy()) {
			return;
		}

		var drag = null;
		if (event.target.id == 'ruler_top' || event.target.id == 'ruler_left') {
			//new guide
			var vertical = event.target.id == 'ruler_left';
			this.enable_guides(); //preview must be visible
			drag = {
				index: null,
				vertical: vertical,
				name: 'New guide',
			};
		}
		else if (event.target.closest('#main_wrapper') != null && this.can_move_guides()) {
			var index = this.find_guide(event);
			if (index === null) {
				return;
			}
			drag = {
				index: index,
				vertical: config.guides[index].y === null,
				name: 'Move guide',
			};
		}
		if (drag == null) {
			return;
		}

		event.stopPropagation();
		event.preventDefault(); //no mouse events and text selection
		drag.original = config.guides;
		drag.pointer_id = event.pointerId;
		this.drag = drag;
		this.set_cursor(drag.vertical ? 'v' : 'h');
		this.update_drag(event);
	}

	on_pointermove(event) {
		this.block_up_event = false;
		if (this.drag != null) {
			if (event.pointerId === this.drag.pointer_id) {
				event.stopPropagation();
				this.update_drag(event);
			}
			return;
		}

		//hover
		var cursor = null;
		if (event.pointerType == 'mouse' && event.buttons == 0 && event.target.closest != undefined
			&& event.target.closest('#main_wrapper') != null
			&& this.can_move_guides() && this.is_canvas_busy() == false) {
			var index = this.find_guide(event);
			if (index !== null) {
				cursor = config.guides[index].y === null ? 'v' : 'h';
			}
		}
		this.set_cursor(cursor);
	}

	on_pointerup(event, cancel) {
		if (this.drag == null || event.pointerId !== this.drag.pointer_id) {
			return;
		}
		event.stopPropagation();
		if (cancel) {
			this.cancel_drag();
			return;
		}

		this.update_drag(event);
		var drag = this.drag;
		var guides = config.guides;
		this.drag = null;
		this.block_up_event = true;
		this.set_cursor(null);

		config.guides = drag.original;
		config.need_render = true;
		var name = drag.name;
		if (drag.index !== null && drag.position === null) {
			name = 'Delete guide';
		}
		this.set_guides(guides, name);
	}

	cancel_drag() {
		if (this.drag == null) {
			return;
		}
		config.guides = this.drag.original;
		config.need_render = true;
		this.drag = null;
		this.block_up_event = true;
		this.set_cursor(null);
	}

	/**
	 * moves dragged guide to pointer position, preview only: config.guides gets new array, original is kept in drag
	 *
	 * @param {PointerEvent} event
	 */
	update_drag(event) {
		var drag = this.drag;
		var position = this.get_drag_position(event);
		drag.position = position;

		var guides = drag.original.slice();
		if (drag.index !== null) {
			guides.splice(drag.index, 1);
		}
		if (position !== null) {
			var guide = drag.vertical ? {x: position, y: null} : {x: null, y: position};
			if (drag.index !== null) {
				guides.splice(drag.index, 0, guide);
			}
			else {
				guides.push(guide);
			}
		}
		config.guides = guides;
		config.need_render = true;
	}

	/**
	 * @param {PointerEvent} event
	 * @returns {number|null} position of dragged guide in document, null if it would be deleted
	 */
	get_drag_position(event) {
		var target = event.target;
		if (target != null && (target.id == 'ruler_top' || target.id == 'ruler_left')) {
			//back on ruler
			return null;
		}
		var world = this.get_world_position(event);
		var vertical = this.drag.vertical;
		var value = vertical ? world.x : world.y;
		var max = vertical ? config.WIDTH : config.HEIGHT;

		if (config.SNAP !== false && event.shiftKey != true) {
			value = this.snap(value, vertical);
		}
		value = Math.round(value);

		if (value <= 0 || value > max) {
			return null;
		}
		return value;
	}

	snap(value, vertical) {
		var targets = vertical ? [config.WIDTH / 2, config.WIDTH] : [config.HEIGHT / 2, config.HEIGHT];
		for (var layer of config.layers) {
			if (layer.visible == false || layer.x === null || layer.y === null
				|| layer.width === null || layer.height === null) {
				continue;
			}
			var start = vertical ? layer.x : layer.y;
			var size = vertical ? layer.width : layer.height;
			targets.push(start, start + size / 2, start + size);
		}

		var best = value;
		var best_distance = this.SNAP_DISTANCE / config.ZOOM;
		for (var target of targets) {
			var distance = Math.abs(target - value);
			if (distance < best_distance) {
				best_distance = distance;
				best = target;
			}
		}
		//grid, own snap distance
		var grid = this.Base_gui.get_grid_snap(value, vertical);
		if (grid != null && grid.distance < best_distance) {
			best = grid.position;
		}
		return best;
	}

	get_world_position(event) {
		var offset = this.Base_gui.canvas_offset;
		return this.Base_layers.get_world_coords(event.pageX - offset.x, event.pageY - offset.y);
	}

	can_move_guides() {
		return config.guides_enabled == true && config.TOOL != null && config.TOOL.name == 'select'
			&& config.guides.length > 0;
	}

	/**
	 * @param {PointerEvent} event
	 * @returns {int|null} index of guide under pointer
	 */
	find_guide(event) {
		var world = this.get_world_position(event);
		var max_distance = (event.pointerType == 'touch' ? this.HIT_DISTANCE_TOUCH : this.HIT_DISTANCE) / config.ZOOM;
		var result = null;
		for (var i = 0; i < config.guides.length; i++) {
			var guide = config.guides[i];
			var vertical = guide.y === null;
			var value = vertical ? guide.x : guide.y;
			if (value === 0 || value === null) {
				continue;
			}
			//along guide: inside document
			var along = vertical ? world.y : world.x;
			var length = vertical ? config.HEIGHT : config.WIDTH;
			if (along < -max_distance || along > length + max_distance) {
				continue;
			}
			var distance = Math.abs((vertical ? world.x : world.y) - value);
			if (distance <= max_distance) {
				max_distance = distance;
				result = i;
			}
		}
		return result;
	}

	/**
	 * @param {string|null} type v, h or null
	 */
	set_cursor(type) {
		document.body.classList.toggle('guide_cursor_v', type == 'v');
		document.body.classList.toggle('guide_cursor_h', type == 'h');
	}

}

export default View_guides_class;
