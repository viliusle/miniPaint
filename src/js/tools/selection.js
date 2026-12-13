import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_class from './../core/base-selection.js';
import Base_selection_mask_class from './../core/base-selection-mask.js';
import Helper_class from './../libs/helpers.js';
import * as Mask from './../libs/selection-mask.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

var instance = null;

/**
 * Rectangle and ellipse selection tool. Selection is stored as document mask (core/base-selection-mask.js),
 * it stays when tool changes.
 *
 * Mode: tool attribute, or Shift (add), Alt (subtract), Shift+Alt (intersect) when drag starts.
 * Shift pressed later during drag makes square/circle.
 * Drag inside of selection (replace mode) moves its outline, Shift keeps direction.
 * Also handles selection shortcuts for all tools: Ctrl+A, Ctrl+D, Ctrl+Shift+I, Q (quick mask), M.
 */
class Selection_class extends Base_tools_class {

	constructor(ctx, ctx_overlay) {
		super();

		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'selection';
		this.drag_from = null;
		this.drag_rect = null;
		this.drag_mode = null;
		this.drag_shift_mode = false;
		this.moving = false;

		//layer handles are not shown while this tool is active
		var empty = { x: null, y: null, width: null, height: null };
		var sel_config = {
			enable_background: false,
			enable_borders: false,
			enable_controls: false,
			enable_rotation: false,
			enable_move: false,
			data_function: function () {
				return empty;
			},
		};
		this.Base_selection = new Base_selection_class(ctx, sel_config, this.name, ctx_overlay);
	}

	load() {
		document.addEventListener('mousedown', (event) => this.dragStart(event));
		document.addEventListener('mousemove', (event) => this.dragMove(event));
		document.addEventListener('mouseup', (event) => this.dragEnd(event));
		document.addEventListener('touchstart', (event) => this.dragStart(event));
		document.addEventListener('touchmove', (event) => this.dragMove(event));
		document.addEventListener('touchend', (event) => this.dragEnd(event));

		document.addEventListener('keydown', (e) => {
			var code = e.keyCode;
			if (this.Helper.is_input(e.target))
				return;

			if (code == 27 && config.TOOL.name == this.name) {
				//escape
				if (this.moving) {
					this.moving = false;
					this.Selection.cancel_move();
					return;
				}
				this.clear_selection();
			}
			if (code == 46 && !e.altKey && config.TOOL.name == this.name) {
				//delete
				this.delete_selection();
			}
		}, false);
	}

	dragStart(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousedown(event);
	}

	dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);
	}

	dragEnd(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mouseup(event);
	}

	is_ellipse() {
		var shape = this.getParams().shape;
		return (shape && shape.value ? shape.value : shape) == 'Ellipse';
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (this.Base_selection.is_drag == false || mouse.click_valid == false)
			return;

		var params = this.getParams();
		this.drag_mode = this.Selection.get_event_mode(e, params.mode ? params.mode.value : null);
		if (this.drag_mode == Mask.MODE_REPLACE && this.Selection.begin_move(mouse)) {
			this.moving = true;
			return;
		}
		this.drag_shift_mode = e.shiftKey == true; //shift was used for mode, not for proportions
		this.drag_from = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		this.drag_rect = null;
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.moving) {
			this.Selection.update_move(mouse, e.shiftKey);
			return;
		}
		if (this.drag_from == null) {
			if (mouse.valid) {
				this.Selection.update_cursor(this.is_move_event(e) ? mouse : null);
			}
			return;
		}
		if (mouse.is_drag == false)
			return;

		var width = Math.round(mouse.x) - this.drag_from.x;
		var height = Math.round(mouse.y) - this.drag_from.y;
		if (e.shiftKey && !this.drag_shift_mode) {
			//square or circle
			var size = Math.max(Math.abs(width), Math.abs(height));
			width = (width < 0 ? -1 : 1) * size;
			height = (height < 0 ? -1 : 1) * size;
		}
		var rect = { x: this.drag_from.x, y: this.drag_from.y, width: width, height: height };
		if (rect.width < 0) {
			rect.x += rect.width;
			rect.width = -rect.width;
		}
		if (rect.height < 0) {
			rect.y += rect.height;
			rect.height = -rect.height;
		}
		this.drag_rect = rect.width > 0 && rect.height > 0 ? rect : null;
		this.Selection.set_preview(this.get_path(this.drag_rect), this.drag_mode);
	}

	/**
	 * @param {object|null} rect not clipped to document
	 * @returns {Path2D|null}
	 */
	get_path(rect) {
		if (rect == null) {
			return null;
		}
		var path = new Path2D();
		if (this.is_ellipse()) {
			path.ellipse(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, rect.height / 2,
				0, 0, Math.PI * 2);
		}
		else {
			var clipped = Mask.clip_rect(rect.x, rect.y, rect.width, rect.height, config.WIDTH, config.HEIGHT);
			if (clipped == null) {
				return null;
			}
			path.rect(clipped.x, clipped.y, clipped.width, clipped.height);
		}
		return path;
	}

	/**
	 * true if dragging from mouse position would move selection outline (no keys changing mode)
	 */
	is_move_event(e) {
		var params = this.getParams();
		return this.Selection.get_event_mode(e, params.mode ? params.mode.value : null) == Mask.MODE_REPLACE;
	}

	mouseup(e) {
		if (this.moving) {
			this.moving = false;
			if (this.Selection.end_move() == false) {
				//click inside of selection removes it, as click outside
				this.clear_selection();
			}
			return;
		}
		if (this.drag_from == null)
			return;
		var rect = this.drag_rect;
		var mode = this.drag_mode;
		this.drag_from = null;
		this.drag_rect = null;
		this.Selection.set_preview(null);

		if (rect == null) {
			//click without drag removes selection
			if (mode == Mask.MODE_REPLACE) {
				this.clear_selection();
			}
			return;
		}
		if (this.is_ellipse()) {
			var params = this.getParams();
			this.Selection.select_path(this.get_path(rect), rect, mode, params.anti_aliasing !== false);
		}
		else {
			this.Selection.select_rect(rect.x, rect.y, rect.width, rect.height, mode);
		}
	}

	select_all() {
		this.Selection.select_all();
	}

	clear_selection() {
		this.Selection.deselect();
	}

	invert_selection() {
		this.Selection.invert();
	}

	/**
	 * clears selected pixels of active image layer
	 */
	delete_selection() {
		var layer = config.layer;

		if (!app.Layers.has_pixels(layer)) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (!this.Selection.has_selection()) {
			alertify.error('Nothing is selected.');
			return;
		}

		app.State.do_action(
			new app.Actions.Bundle_action('delete_selection', 'Delete Selection', [
				this.Selection.get_clear_action(layer),
			])
		);
	}

	render(ctx, layer) {
		//nothing
	}

	on_leave() {
		//selection stays when tool changes
		if (this.moving) {
			this.moving = false;
			this.Selection.cancel_move();
		}
		if (this.drag_from != null) {
			this.drag_from = null;
			this.drag_rect = null;
			this.Selection.set_preview(null);
		}
		return [];
	}

}

export default Selection_class;
