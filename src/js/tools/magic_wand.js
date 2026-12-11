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
	}

	load() {
		document.addEventListener('mousedown', (event) => this.dragStart(event));
		document.addEventListener('touchstart', (event) => this.dragStart(event));

		document.addEventListener('keydown', (e) => {
			if (this.Helper.is_input(e.target))
				return;
			var code = e.keyCode;
			var ctrl = e.ctrlKey == true || e.metaKey;
			if (code == 87 && !ctrl && !e.altKey && !e.shiftKey) {
				//W
				app.GUI.GUI_tools.activate_tool(this.name);
			}
			if (config.TOOL.name != this.name)
				return;
			if (code == 27) {
				//escape
				this.Selection_tool.clear_selection();
			}
			if (code == 46) {
				//delete
				this.Selection_tool.delete_selection();
			}
		}, false);
	}

	dragStart(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousedown(event);
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false)
			return;
		var params = this.getParams();
		var mode = this.Selection.get_event_mode(e, params.mode ? params.mode.value : null);
		var x = Math.floor(mouse.x);
		var y = Math.floor(mouse.y);
		if (x < 0 || y < 0 || x >= config.WIDTH || y >= config.HEIGHT) {
			//click outside of document removes selection
			if (mode == Mask.MODE_REPLACE) {
				this.Selection_tool.clear_selection();
			}
			return;
		}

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

}

export default Magic_wand_class;
