import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Helper_class from './../libs/helpers.js';
import Base_gui_class from './../core/base-gui.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Pick color: click or drag sets current color from document.
 * Samples active layer (gray view of mask if mask is edited), or all visible layers. Only sampled area is rendered,
 * so dragging stays fast on big documents. Sample size averages square area, transparent pixels count less.
 * Transparent place does not change color. Optionally copies picked color to clipboard on release.
 */
class Pick_color_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.Helper = new Helper_class();
		this.Base_gui = new Base_gui_class();
		this.ctx = ctx;
		this.name = 'pick_color';
		this.picked = false; //color was picked by current click or drag
		this.last_touch = 0;
	}

	load() {
		document.addEventListener('mousedown', (event) => {
			//touch screens also send mouse events after touch events
			if (Date.now() - this.last_touch > 1000)
				this.press(event);
		});
		document.addEventListener('mousemove', (event) => this.move(event));
		document.addEventListener('mouseup', (event) => {
			if (Date.now() - this.last_touch > 1000)
				this.release(event);
		});

		document.addEventListener('touchstart', (event) => {
			this.last_touch = Date.now();
			this.press(event);
		});
		document.addEventListener('touchmove', (event) => this.move(event));
		document.addEventListener('touchend', (event) => {
			this.last_touch = Date.now();
			this.release(event);
		});
	}

	press(event) {
		if (config.TOOL.name != this.name)
			return;
		var mouse = this.get_mouse_info(event);
		this.picked = false;
		if (mouse.click_valid == false)
			return;
		this.pick(mouse);
	}

	move(event) {
		if (config.TOOL.name != this.name)
			return;
		var mouse = this.get_mouse_info(event);
		if (mouse.is_drag == false || mouse.click_valid == false)
			return;
		this.pick(mouse);
	}

	release(event) {
		if (config.TOOL.name != this.name || this.picked == false)
			return;
		this.picked = false;
		if (this.getParams().copy_to_clipboard) {
			this.copy_color_to_clipboard(config.COLOR);
		}
	}

	pick(mouse) {
		var params = this.getParams();
		var size = parseInt(String(params.sample_size?.value ?? params.sample_size)) || 1;
		var color = this.get_color(mouse.x, mouse.y, size, params.sample_all_layers);
		if (color == null) {
			return;
		}
		this.picked = true;
		this.Base_gui.GUI_colors.set_color({
			hex: this.Helper.rgbToHex(color[0], color[1], color[2]),
			a: color[3],
		});
	}

	/**
	 * returns average color of square area of document
	 *
	 * @param {number} x document coordinates
	 * @param {number} y
	 * @param {int} size side of area, odd
	 * @param {boolean} all_layers all visible layers, otherwise active layer
	 * @returns {int[]|null} [r, g, b, a], null if outside of document or transparent
	 */
	get_color(x, y, size, all_layers) {
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return null;
		}
		x = Math.floor(x);
		y = Math.floor(y);
		if (x < 0 || y < 0 || x >= config.WIDTH || y >= config.HEIGHT) {
			return null;
		}
		var half = Math.floor(size / 2);
		var left = Math.max(0, x - half);
		var top = Math.max(0, y - half);
		var width = Math.min(config.WIDTH, x + half + 1) - left;
		var height = Math.min(config.HEIGHT, y + half + 1) - top;

		var canvas = this.Base_layers.create_new_canvas(null, width, height);
		var ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.translate(-left, -top);
		this.render_source(ctx, all_layers);
		var data = ctx.getImageData(0, 0, width, height).data;

		//average weighted by alpha, so transparent pixels do not darken color
		var r = 0, g = 0, b = 0, a = 0;
		for (var i = 0; i < data.length; i += 4) {
			var alpha = data[i + 3];
			r += data[i] * alpha;
			g += data[i + 1] * alpha;
			b += data[i + 2] * alpha;
			a += alpha;
		}
		if (a == 0) {
			return null;
		}
		var count = data.length / 4;
		return [Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / count)];
	}

	/**
	 * draws what is sampled on ctx in document coordinates
	 */
	render_source(ctx, all_layers) {
		var Layers = this.Base_layers;
		var layer = config.layer;
		if (all_layers || layer == null || !config.layers.includes(layer)
			|| (Layers.is_adjustment(layer) && !Layers.is_mask_edit(layer))) {
			//adjustment layer without mask has nothing of its own to sample
			Layers.convert_layers_to_canvas(ctx, null, false);
		}
		else if (Layers.is_mask_edit(layer)) {
			//gray view of mask, same as painting tools see it
			ctx.save();
			Layers.draw_layer_source(ctx, Layers.get_pixel_layer(layer), Layers.get_pixel_source(layer));
			ctx.restore();
		}
		else {
			//layer as rendered: text, vector, group, image with its mask
			Layers.render_object(ctx, layer);
		}
	}

	copy_color_to_clipboard(color) {
		if (navigator.clipboard == undefined || navigator.clipboard.writeText == undefined) {
			alertify.error('Browser does not allow to write to Clipboard.');
			return;
		}
		navigator.clipboard.writeText(color).then(
			() => alertify.success('<span class="trn">Copied to clipboard</span>: ' + this.Helper.escapeHtml(color), 2),
			() => alertify.error('Browser does not allow to write to Clipboard.')
		);
	}

	render(ctx, layer) {
		//nothing
	}

}

export default Pick_color_class;
