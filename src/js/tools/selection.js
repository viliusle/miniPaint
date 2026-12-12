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
			var ctrl = e.ctrlKey == true || e.metaKey;

			if (code == 27 && config.TOOL.name == this.name) {
				//escape
				this.clear_selection();
			}
			if (code == 46 && config.TOOL.name == this.name) {
				//delete
				this.delete_selection();
			}
			if (code == 65 && ctrl) {
				//Ctrl+A
				e.preventDefault();
				this.select_all();
			}
			if (code == 68 && ctrl) {
				//Ctrl+D
				e.preventDefault();
				this.clear_selection();
			}
			if (code == 73 && ctrl && e.shiftKey) {
				//Ctrl+Shift+I
				e.preventDefault();
				this.invert_selection();
			}
			if (code == 81 && !ctrl && !e.altKey && !e.shiftKey) {
				//Q
				e.preventDefault();
				this.Selection.toggle_quick_mask();
			}
			if (code == 77 && !ctrl && !e.altKey && !e.shiftKey) {
				//M
				app.GUI.GUI_tools.activate_tool(this.name);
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
		this.drag_shift_mode = e.shiftKey == true; //shift was used for mode, not for proportions
		this.drag_from = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		this.drag_rect = null;
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag_from == null || mouse.is_drag == false)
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

	mouseup(e) {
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
		var layer_mask = this.Selection.get_layer_mask(layer);
		if (layer_mask == null) {
			alertify.error('Nothing is selected.');
			return;
		}

		var canvas = document.createElement('canvas');
		canvas.width = layer.width_original;
		canvas.height = layer.height_original;
		var ctx = canvas.getContext('2d');
		ctx.drawImage(app.Layers.get_pixel_source(layer), 0, 0);
		ctx.globalCompositeOperation = 'destination-out';
		ctx.drawImage(layer_mask, 0, 0);

		app.State.do_action(
			new app.Actions.Bundle_action('delete_selection', 'Delete Selection', [
				new app.Actions.Update_layer_image_action(canvas, null, null, { selection: false }),
			])
		);
	}

	render(ctx, layer) {
		//nothing
	}

	on_leave() {
		//selection stays when tool changes
		if (this.drag_from != null) {
			this.drag_from = null;
			this.drag_rect = null;
			this.Selection.set_preview(null);
		}
		return [];
	}

}

export default Selection_class;
