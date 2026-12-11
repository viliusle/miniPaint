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
 * Rectangle selection tool. Selection is stored as document mask (core/base-selection-mask.js),
 * it stays when tool changes.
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

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (this.Base_selection.is_drag == false || mouse.click_valid == false)
			return;

		this.drag_from = { x: Math.round(mouse.x), y: Math.round(mouse.y) };
		this.drag_rect = null;
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.drag_from == null || mouse.is_drag == false)
			return;

		this.drag_rect = Mask.clip_rect(this.drag_from.x, this.drag_from.y,
			Math.round(mouse.x) - this.drag_from.x, Math.round(mouse.y) - this.drag_from.y,
			config.WIDTH, config.HEIGHT);

		var path = null;
		if (this.drag_rect) {
			path = new Path2D();
			path.rect(this.drag_rect.x, this.drag_rect.y, this.drag_rect.width, this.drag_rect.height);
		}
		this.Selection.set_preview(path, Mask.MODE_REPLACE);
	}

	mouseup(e) {
		if (this.drag_from == null)
			return;
		var rect = this.drag_rect;
		this.drag_from = null;
		this.drag_rect = null;
		this.Selection.set_preview(null);

		if (rect == null) {
			//click without drag (or outside of document) removes selection
			this.clear_selection();
			return;
		}
		this.Selection.select_rect(rect.x, rect.y, rect.width, rect.height);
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

		if (layer.type != 'image') {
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
		ctx.drawImage(layer.link, 0, 0);
		ctx.globalCompositeOperation = 'destination-out';
		ctx.drawImage(layer_mask, 0, 0);

		app.State.do_action(
			new app.Actions.Bundle_action('delete_selection', 'Delete Selection', [
				new app.Actions.Update_layer_image_action(canvas),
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
