import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import {inpaint_canvas} from './../libs/inpaint/inpaint.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Remove tool: paint over an object, on release the painted area is filled with content
 * from its surroundings (PatchMatch inpainting, see libs/inpaint).
 */
class Remove_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.ctx = ctx;
		this.name = 'remove';
		this.mask_canvas = null;
		this.mask_ctx = null;
		this.mask_layer = null;
		this.started = false;
		this.busy = false;
	}

	load() {
		this.default_events();
	}

	default_dragMove(event, is_touch) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event, is_touch);

		//mouse cursor
		var mouse = this.get_mouse_info(event);
		var params = this.getParams();
		this.show_mouse_cursor(mouse.x, mouse.y, params.size, 'circle');
	}

	mousedown(e) {
		this.started = false;
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		if (this.busy) {
			alertify.error('Please wait, previous removal is still processing.');
			return;
		}
		if (config.layer.type != 'image') {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (config.layer.rotate || 0 > 0) {
			alertify.error('Remove on rotate object is disabled. Please rasterize first.');
			return;
		}
		this.started = true;

		//mask in layer pixel coordinates
		var layer = config.layer;
		this.mask_layer = layer;
		this.mask_canvas = document.createElement('canvas');
		this.mask_canvas.width = layer.width_original;
		this.mask_canvas.height = layer.height_original;
		this.mask_ctx = this.mask_canvas.getContext('2d');
		this.mask_ctx.scale(
			layer.width_original / layer.width,
			layer.height_original / layer.height
		);

		this.draw_mask(mouse, 'click');
		config.need_render = true;
	}

	mousemove(e, is_touch) {
		var mouse = this.get_mouse_info(e);
		if (mouse.is_drag == false || mouse.click_valid == false || this.started == false) {
			return;
		}
		this.draw_mask(mouse, 'move');
		config.need_render = true;
	}

	mouseup(e) {
		if (this.started == false) {
			return;
		}
		this.started = false;
		this.apply();
	}

	draw_mask(mouse, type) {
		var ctx = this.mask_ctx;
		var size = this.getParams().size;
		var x = mouse.x - this.mask_layer.x;
		var y = mouse.y - this.mask_layer.y;

		ctx.fillStyle = '#ff0000';
		ctx.strokeStyle = '#ff0000';
		ctx.beginPath();
		ctx.arc(x, y, size / 2, 0, Math.PI * 2, true);
		ctx.fill();

		if (type == 'move' && mouse.last_x !== false && mouse.last_y !== false) {
			ctx.lineWidth = size;
			ctx.lineCap = 'round';
			ctx.beginPath();
			ctx.moveTo(mouse.last_x - this.mask_layer.x, mouse.last_y - this.mask_layer.y);
			ctx.lineTo(x, y);
			ctx.stroke();
		}
	}

	render_overlay(ctx) {
		if (this.mask_canvas == null || this.mask_layer == null)
			return;
		var layer = this.mask_layer;
		ctx.save();
		ctx.globalAlpha = 0.5;
		ctx.drawImage(this.mask_canvas, layer.x, layer.y, layer.width, layer.height);
		ctx.restore();
	}

	async apply() {
		var layer = this.mask_layer;
		var mask_canvas = this.mask_canvas;
		//pixels, or gray view of layer mask if mask is edited
		var source_link = this.Base_layers.get_pixel_source(layer);
		var target = this.Base_layers.is_mask_edit(layer) ? 'gray' : 'link';

		var source = document.createElement('canvas');
		source.width = layer.width_original;
		source.height = layer.height_original;
		source.getContext('2d').drawImage(source_link, 0, 0);

		this.busy = true;
		var notification = alertify.message('Removing object... 0%', 0);
		var result = null;
		try {
			result = await inpaint_canvas(source, mask_canvas, function (value) {
				notification.setContent('Removing object... ' + Math.round(value * 100) + '%');
			});
		}
		catch (error) {
			alertify.error(error.message);
		}
		finally {
			notification.dismiss();
			this.busy = false;
			this.clear_mask();
		}

		if (result == null)
			return;

		//layer changed or was deleted while processing
		var current = this.Base_layers.get_layer(layer.id);
		if (current == null || this.Base_layers.get_pixel_source(current) !== source_link) {
			alertify.error('Layer was changed while processing, removal was canceled.');
			return;
		}

		await app.State.do_action(
			new app.Actions.Bundle_action('remove_tool', 'Remove Tool', [
				new app.Actions.Update_layer_image_action(result, layer.id, null, { target: target })
			])
		);
	}

	clear_mask() {
		if (this.mask_canvas) {
			this.mask_canvas.width = 1;
			this.mask_canvas.height = 1;
		}
		this.mask_canvas = null;
		this.mask_ctx = null;
		this.mask_layer = null;
		config.need_render = true;
	}

}
export default Remove_class;
