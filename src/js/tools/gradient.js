import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Helper_class from './../libs/helpers.js';
import { get_valid_params, get_drawn_box, get_layer_line, fill_gradient, reverse_stops } from './../libs/gradient.js';

class Gradient_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'gradient';
		this.layer = {};
	}

	load() {
		this.default_events();
	}

	/**
	 * @returns {object} parameters of new gradient, see libs/gradient.js
	 */
	get_gradient_params() {
		return get_valid_params(Object.fromEntries(Object.entries(config.TOOL.attributes)
			.map(([key, item]) => [key, item !== null && typeof item == 'object' ? item.value : item])));
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		var params = this.get_gradient_params();
		if (mouse.click_valid == false)
			return;
		if (app.Layers.is_mask_edit(config.layer) && app.Layers.warn_if_locked()) {
			//draft is painted on mask of locked layer
			return;
		}

		var name = params.style == 'linear' ? this.name : params.style + ' gradient';

		//register new object - current layer is not ours or params changed
		var previous_layer = config.layer;
		this.layer = {
			type: this.name,
			name: this.Helper.ucfirst(name) + ' #' + this.Base_layers.auto_increment,
			params: params,
			status: 'draft',
			render_function: [this.name, 'render'],
			x: mouse.x,
			y: mouse.y,
			rotate: null,
			is_vector: true,
			color: null,
			data: {
				center_x: mouse.x,
				center_y: mouse.y,
			},
		};
		app.State.do_action(
			new app.Actions.Bundle_action('new_gradient_layer', 'New Gradient Layer', [
				new app.Actions.Insert_layer_action(this.layer)
			])
		);
		//clipped to selection, or painted on layer mask
		this.start_draft(config.layer, previous_layer);
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.is_drag == false)
			return;
		if (mouse.click_valid == false) {
			return;
		}

		Object.assign(config.layer, this.get_box(mouse));

		this.Base_layers.render();
	}

	/**
	 * @returns {object} position and size of layer while it is drawn
	 */
	get_box(mouse) {
		var { params, data } = this.layer;
		return get_drawn_box(params.style, data.center_x, data.center_y, mouse.x - data.center_x, mouse.y - data.center_y);
	}

	async mouseup(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			config.layer.status = null;
			return;
		}

		if (mouse.x == this.layer.x && mouse.y == this.layer.y) {
			//same coordinates - cancel
			app.State.scrap_last_action();
			return;
		}

		let new_settings = Object.assign(this.get_box(mouse), { status: null });

		var layer = config.layer;
		await app.State.do_action(
			new app.Actions.Update_layer_action(config.layer.id, new_settings),
			{ merge_with_history: 'new_gradient_layer' }
		);
		await this.apply_draft(layer, ['new_gradient_layer']);

		this.Base_layers.render();
	}

	render(ctx, layer) {
		if (layer.width == 0 && layer.height == 0)
			return;

		var params = get_valid_params(layer.params);
		var line = get_layer_line({ ...layer, params });
		var stops = params.reverse ? reverse_stops(params.stops) : params.stops;
		fill_gradient(ctx, params.style, stops, line, { x: 0, y: 0, width: config.WIDTH, height: config.HEIGHT });
	}

}
export default Gradient_class;
