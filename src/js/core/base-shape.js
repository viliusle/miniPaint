import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './base-tools.js';

/**
 * Base class of shape tools: one drag creates one vector layer.
 *
 * Simple shape needs only its name, best_ratio and coords. Other shapes have their own draw(). If shape is added not by
 * dragging its box, override mousedown(), mousemove() and mouseup().
 */
class Base_shape_class extends Base_tools_class {

	/**
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {string} name tool and layer type
	 * @param {number} [best_ratio] width / height, used when Ctrl is pressed
	 * @param {number[][]} [coords] corners in 100 x 100 box
	 */
	constructor(ctx, name, best_ratio = 1, coords = null) {
		super();
		this.ctx = ctx;
		this.name = name;
		this.title = this.Helper.ucfirst(name).replace(/_/g, ' '); //in history
		this.best_ratio = best_ratio;
		this.coords = coords;
		this.layer = {};
		this.snap_line_info = {x: null, y: null};
		this.shape_mouse_click = {x: null, y: null};

		//icon in the list of shapes
		this.demo_params = {};
		this.demo_fit = false; //true: icon has best_ratio, otherwise it fills all place
	}

	load() {
		this.default_events();
	}

	//drawing

	render(ctx, layer) {
		ctx.save();
		this.set_styles(ctx, layer.params);

		//draw with rotation support
		ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
		ctx.rotate(layer.rotate * Math.PI / 180);
		this.draw(ctx, -layer.width / 2, -layer.height / 2, layer.width, layer.height, layer.params, layer);

		ctx.restore();
	}

	set_styles(ctx, params) {
		ctx.strokeStyle = params.border ? params.border_color : 'transparent';
		ctx.fillStyle = params.fill ? params.fill_color : 'transparent';
		ctx.lineWidth = params.border_size;
	}

	/**
	 * draws shape with styles that are already set, position 0, 0 is center of shape
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 * @param {number} x
	 * @param {number} y
	 * @param {number} width
	 * @param {number} height
	 * @param {object} params
	 * @param {object} [layer] not given for icon
	 */
	draw(ctx, x, y, width, height, params, layer) {
		this.draw_coords(ctx, x, y, width, height, this.coords);
	}

	draw_coords(ctx, x, y, width, height, coords) {
		ctx.lineJoin = 'round';
		ctx.beginPath();
		for (var point of coords) {
			ctx.lineTo(x + point[0] * width / 100, y + point[1] * height / 100);
		}
		ctx.closePath();
		ctx.fill();
		ctx.stroke();
	}

	/**
	 * draws icon for the list of shapes
	 */
	demo(ctx, x, y, width, height) {
		if (this.demo_fit) {
			x += (width - height * this.best_ratio) / 2;
			width = height * this.best_ratio;
		}
		ctx.save();
		this.set_demo_styles(ctx);
		ctx.translate(x + width / 2, y + height / 2);
		this.draw(ctx, -width / 2, -height / 2, width, height, this.demo_params);
		ctx.restore();
	}

	set_demo_styles(ctx) {
		ctx.fillStyle = '#aaa';
		ctx.strokeStyle = '#555';
		ctx.lineWidth = 2;
	}

	render_overlay() {
		this.render_overlay_parent(this.Base_layers.ctx);
	}

	//mouse

	/**
	 * returns given position, or the closest snap position
	 *
	 * @param {Event} e
	 * @param {number} x
	 * @param {number} y
	 * @param {int} [exclude_id] layer that is not used for snapping
	 * @returns {{x: number, y: number}}
	 */
	get_snapped_position(e, x, y, exclude_id) {
		var snap = this.calc_snap_position(e, x, y, exclude_id);
		return { x: snap?.x ?? x, y: snap?.y ?? y };
	}

	/**
	 * returns true if shape must keep best_ratio
	 */
	is_fixed_ratio(e, params) {
		return e.ctrlKey == true || e.metaKey == true;
	}

	/**
	 * properties of new layer that are different from default
	 */
	get_layer_settings(params) {
		return {};
	}

	/**
	 * adds new draft layer
	 *
	 * @param {object} position {x, y}
	 * @param {object} [settings]
	 */
	insert_shape_layer(position, settings) {
		this.layer = {
			type: this.name,
			params: this.clone(this.getParams()),
			status: 'draft',
			render_function: [this.name, 'render'],
			x: Math.round(position.x),
			y: Math.round(position.y),
			color: null,
			is_vector: true,
			...settings,
		};
		app.State.do_action(
			new app.Actions.Bundle_action('new_' + this.name + '_layer', 'New ' + this.title + ' Layer', [
				new app.Actions.Insert_layer_action(this.layer)
			])
		);
	}

	/**
	 * returns position and size of layer for current mouse position
	 */
	get_shape_box(e, mouse) {
		var click_x = Math.round(this.shape_mouse_click.x);
		var click_y = Math.round(this.shape_mouse_click.y);
		var position = this.get_snapped_position(e, Math.round(mouse.x), Math.round(mouse.y), config.layer.id);

		var x = Math.min(position.x, click_x);
		var y = Math.min(position.y, click_y);
		var width = Math.abs(position.x - click_x);
		var height = Math.abs(position.y - click_y);

		if (this.is_fixed_ratio(e, this.getParams())) {
			if (width < height * this.best_ratio) {
				width = height * this.best_ratio;
			}
			else {
				height = width / this.best_ratio;
			}
			if (position.x < click_x) {
				x = click_x - width;
			}
			if (position.y < click_y) {
				y = click_y - height;
			}
		}
		return { x, y, width, height };
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		this.shape_mouse_click = this.get_snapped_position(e, mouse.x, mouse.y);
		this.insert_shape_layer(this.shape_mouse_click, this.get_layer_settings(this.getParams()));
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.is_drag == false || mouse.click_valid == false) {
			return;
		}
		Object.assign(config.layer, this.get_shape_box(e, mouse));
		this.Base_layers.render();
	}

	mouseup(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			config.layer.status = null;
			return;
		}

		var box = this.get_shape_box(e, mouse);
		this.snap_line_info = {x: null, y: null};

		if (box.width == 0 && box.height == 0) {
			//same coordinates - cancel
			app.State.scrap_last_action();
			return;
		}

		app.State.do_action(
			new app.Actions.Update_layer_action(config.layer.id, { ...box, status: null }),
			{ merge_with_history: 'new_' + this.name + '_layer' }
		);
	}

}

export default Base_shape_class;
