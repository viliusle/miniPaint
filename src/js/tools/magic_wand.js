import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_mask_class from './../core/base-selection-mask.js';
import Helper_class from './../libs/helpers.js';
import Selection_class from './selection.js';
import * as Mask from './../libs/selection-mask.js';

/**
 * Magic wand: selects pixels with color similar to clicked pixel.
 * Contiguous: only connected area, otherwise all similar pixels (select by color).
 * Samples active layer as rendered, or all visible layers.
 * Mode: tool attribute, or Shift (add), Alt (subtract), Shift+Alt (intersect).
 * Drag inside of selection (replace mode) moves its outline, Shift keeps direction; click there selects as usual.
 */
class Magic_wand_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.Selection_tool = new Selection_class(ctx, this.Base_layers.ctx_overlay);
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'magic_wand';
		this.moving = null; //{x, y, mode}: outline of selection is dragged, clicked pixel
	}

	load() {
		document.addEventListener('mousedown', (event) => this.dragStart(event));
		document.addEventListener('touchstart', (event) => this.dragStart(event));
		document.addEventListener('mousemove', (event) => this.dragMove(event));
		document.addEventListener('touchmove', (event) => this.dragMove(event));
		document.addEventListener('mouseup', (event) => this.dragEnd(event));
		document.addEventListener('touchend', (event) => this.dragEnd(event));

		document.addEventListener('keydown', (e) => {
			if (this.Helper.is_input(e.target))
				return;
			if (config.TOOL.name != this.name)
				return;
			if (e.key == 'Escape') {
				if (this.moving) {
					this.moving = null;
					this.Selection.cancel_move();
					return;
				}
				this.Selection_tool.clear_selection();
			}
			if (e.key == 'Delete' && !e.altKey) {
				this.Selection_tool.delete_selection();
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
		var mouse = this.get_mouse_info(event);
		if (this.moving) {
			this.Selection.update_move(mouse, event.shiftKey);
		}
		else if (mouse.valid && mouse.is_drag == false) {
			var mode = this.get_mode(event);
			this.Selection.update_cursor(mode == Mask.MODE_REPLACE ? mouse : null);
		}
	}

	dragEnd(event) {
		if (config.TOOL.name != this.name || this.moving == null)
			return;
		var moving = this.moving;
		this.moving = null;
		if (this.Selection.end_move() == false) {
			//click
			this.select(moving.x, moving.y, moving.mode);
		}
	}

	/**
	 * returns what click does: selection mode (see libs/selection-mask.js)
	 */
	get_mode(event) {
		var params = this.getParams();
		return this.Selection.get_event_mode(event, params.mode ? params.mode.value : null);
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false)
			return;
		var mode = this.get_mode(e);
		var x = Math.floor(mouse.x);
		var y = Math.floor(mouse.y);
		if (x < 0 || y < 0 || x >= config.WIDTH || y >= config.HEIGHT) {
			//click outside of document removes selection
			if (mode == Mask.MODE_REPLACE) {
				this.Selection_tool.clear_selection();
			}
			return;
		}
		if (mode == Mask.MODE_REPLACE && this.Selection.begin_move(mouse)) {
			//drag moves outline, click selects on mouse up
			this.moving = { x: x, y: y, mode: mode };
			return;
		}
		this.select(x, y, mode);
	}

	select(x, y, mode) {
		var params = this.getParams();
		this.Selection.select_color({
			point: { x: x, y: y },
			tolerance: params.tolerance,
			contiguous: params.contiguous,
			all_layers: params.sample_all_layers,
			anti_aliasing: params.anti_aliasing,
			mode: mode,
		});
	}

	render(ctx, layer) {
		//nothing
	}

	on_leave() {
		if (this.moving) {
			this.moving = null;
			this.Selection.cancel_move();
		}
		return [];
	}

}

export default Magic_wand_class;
