import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import GUI_tools_class from './../core/gui/gui-tools.js';
import Base_gui_class from './../core/base-gui.js';
import Base_selection_class from './../core/base-selection.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

class Crop_class extends Base_tools_class {

	constructor(ctx) {
		super();
		var _this = this;
		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.GUI_tools = new GUI_tools_class();
		this.ctx = ctx;
		this.name = 'crop';
		this.selection = {
			x: null,
			y: null,
			width: null,
			height: null,
		};
		var sel_config = {
			enable_background: true,
			enable_borders: true,
			enable_controls: true,
			crop_lines: true,
			enable_rotation: false,
			enable_move: false,
			data_function: function () {
				return _this.selection;
			},
		};
		this.mousedown_selection = null;
		this.Base_selection = new Base_selection_class(ctx, sel_config, this.name);
	}

	load() {
		this.default_events();
	}

	default_dragStart(event) {
		this.is_mousedown_canvas = false;
		if (config.TOOL.name != this.name)
			return;
		if (!event.target.closest('#main_wrapper'))
			return;

		this.is_mousedown_canvas = true;
		this.mousedown(event);
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (this.Base_selection.is_drag == false || mouse.click_valid == false)
			return;

		this.mousedown_selection = JSON.parse(JSON.stringify(this.selection));

		if (this.Base_selection.mouse_lock !== null) {
			return;
		}

		//create new selection
		this.Base_selection.set_selection(mouse.x, mouse.y, 0, 0);
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.Base_selection.is_drag == false || mouse.is_drag == false) {
			return;
		}
		if (e.type == 'mousedown' && mouse.click_valid == false) {
			return;
		}
		if (this.Base_selection.mouse_lock !== null) {
			return;
		}

		var width = mouse.x - mouse.click_x;
		var height = mouse.y - mouse.click_y;
		
		if (e.shiftKey == true) {
			//Shift is pressed - crop will be calculated based on global width and height ratio
			var ratio = config.WIDTH / config.HEIGHT;
			var width_new = Math.round(height * ratio);
			var height_new = Math.round(width / ratio);

			if(Math.abs(width * 100 / width_new) > Math.abs(height * 100 / height_new)){
				if (width * 100 / width_new > 0)
					height = height_new;
				else
					height = -height_new;
			}
			else{
				if (height * 100 / height_new > 0)
					width = width_new;
				else
					width = -width_new;
			}
		}

		this.Base_selection.set_selection(null, null, width, height);
	}

	mouseup(e) {
		var mouse = this.get_mouse_info(e);

		if (!this.Base_selection.is_drag) {
			return;
		}
		if (e.type == 'mousedown' && mouse.click_valid == false) {
			return;
		}

		var width = mouse.x - this.selection.x;
		var height = mouse.y - this.selection.y;

		if (width == 0 || height == 0) {
			//cancel selection
			this.Base_selection.reset_selection();
			config.need_render = true;
			return;
		}

		if (this.selection.width != null) {
			//make sure coords not negative
			var details = this.selection;
			var x = details.x;
			var y = details.y;
			if (details.width < 0) {
				x = x + details.width;
			}
			if (details.height < 0) {
				y = y + details.height;
			}
			this.selection = {
				x: x,
				y: y,
				width: Math.abs(details.width),
				height: Math.abs(details.height),
			};
		}

		//control boundaries
		if (this.selection.x < 0) {
			this.selection.width += this.selection.x;
			this.selection.x = 0;
		}
		if (this.selection.y < 0) {
			this.selection.height += this.selection.y;
			this.selection.y = 0;
		}
		if (this.selection.x + this.selection.width > config.WIDTH) {
			this.selection.width = config.WIDTH - this.selection.x;
		}
		if (this.selection.y + this.selection.height > config.HEIGHT) {
			this.selection.height = config.HEIGHT - this.selection.y;
		}

		app.State.do_action(
			new app.Actions.Set_selection_action(this.selection.x, this.selection.y, this.selection.width, this.selection.height, this.mousedown_selection)
		);
	}

	render(ctx, layer) {
		//nothing
	}

	/**
	 * button "Crop"
	 */
	async on_params_update() {
		var params = this.getParams();
		var selection = this.selection;
		params.crop = true;
		this.GUI_tools.show_action_attributes();

		if (selection.width == null || selection.width == 0 || selection.height == 0) {
			alertify.error('Empty selection');
			return;
		}

		//controll boundaries
		selection.x = Math.max(selection.x, 0);
		selection.y = Math.max(selection.y, 0);
		selection.width = Math.min(selection.width, config.WIDTH - selection.x);
		selection.height = Math.min(selection.height, config.HEIGHT - selection.y);

		var area = { x: selection.x, y: selection.y, width: selection.width, height: selection.height };
		await app.Recorder.record_change('image/crop.crop',
			{ ...area, document_width: config.WIDTH, document_height: config.HEIGHT }, () => this.crop(area));
	}

	/**
	 * do actual crop
	 *
	 * @param {{x: number, y: number, width: number, height: number}} selection inside of document
	 * @returns {Promise<object>} result of State.do_action()
	 */
	async crop(selection) {
		let actions = [];

		for (var i in config.layers) {
			var link = config.layers[i];
			if (link.type == null)
				continue;

			let x = link.x;
			let y = link.y;
			let width = link.width;
			let height = link.height;
			let width_original = link.width_original;
			let height_original = link.height_original;

			//move
			x -= parseInt(selection.x);
			y -= parseInt(selection.y);

			if (this.Base_layers.is_adjustment(link) && link.mask == null) {
				//affects whole document
				continue;
			}
			if (this.Base_layers.is_group(link)) {
				//its layers are cropped, mask stays at same place
				let group_mask_action = this.Base_layers.get_group_mask_move_action(link,
					-parseInt(selection.x), -parseInt(selection.y));
				if (group_mask_action) {
					actions.push(group_mask_action);
				}
				continue;
			}

			//visible part in layer pixels (image can be stretched). Rounded to whole pixels outwards, so layer can
			//be a bit bigger than crop area, but nothing visible is lost.
			let width_ratio = width / width_original;
			let height_ratio = height / height_original;
			let left = Math.max(0, Math.floor(this.fix_fraction(-x / width_ratio)));
			let top = Math.max(0, Math.floor(this.fix_fraction(-y / height_ratio)));
			let right = Math.min(width_original, Math.ceil(this.fix_fraction((selection.width - x) / width_ratio)));
			let bottom = Math.min(height_original, Math.ceil(this.fix_fraction((selection.height - y) / height_ratio)));

			//rotated layer rotates around its center, so it is only moved (with its mask). Same for layer that is
			//outside of crop area.
			if ((link.type == 'image' || this.Base_layers.is_adjustment(link)) && !link.rotate
				&& right > left && bottom > top) {
				//also remove unvisible data
				let canvas = document.createElement('canvas');
				let ctx = canvas.getContext("2d");
				canvas.width = right - left;
				canvas.height = bottom - top;

				//cut required part (of pixels and mask)
				let draw = function (draw_ctx, source) {
					draw_ctx.drawImage(source, -left, -top);
				};
				if (link.type == 'image') {
					draw(ctx, link.link);
					actions.push(
						new app.Actions.Update_layer_image_action(canvas, link.id, null, { selection: false, target: 'link' })
					);
				}
				let mask_action = this.Base_layers.get_mask_transform_action(link, canvas.width, canvas.height, draw);
				if (mask_action) {
					actions.push(mask_action);
				}

				//update attributes
				x = this.fix_fraction(x + left * width_ratio);
				y = this.fix_fraction(y + top * height_ratio);
				width = this.fix_fraction(canvas.width * width_ratio);
				height = this.fix_fraction(canvas.height * height_ratio);
				width_original = canvas.width;
				height_original = canvas.height;
			}

			actions.push(
				new app.Actions.Update_layer_action(link.id, {
					x,
					y,
					width,
					height,
					width_original,
					height_original
				})
			);
		}

		actions.push(
			new app.Actions.Prepare_canvas_action('undo'),
			new app.Actions.Update_config_action({
				WIDTH: parseInt(selection.width),
				HEIGHT: parseInt(selection.height),
				SIZE_LOCKED: true,
			}),
			new app.Actions.Prepare_canvas_action('do'),
			new app.Actions.Reset_selection_action(this.selection)
		);
		//pixel selection stays on same pixels
		var selection_action = app.Selection.get_transform_action(
			new DOMMatrix().translateSelf(-parseInt(selection.x), -parseInt(selection.y)),
			parseInt(selection.width), parseInt(selection.height));
		if (selection_action) {
			actions.push(selection_action);
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('crop_tool', 'Crop Tool', actions),
			{ ignore_locks: true }
		);
	}

	/**
	 * removes error of floating point numbers, e.g. 0.3 / 0.1 = 2.9999999999999996
	 */
	fix_fraction(value) {
		return Math.round(value * 1e6) / 1e6;
	}

	on_leave() {
		return [
			new app.Actions.Reset_selection_action()
		];
	}

}

export default Crop_class;
