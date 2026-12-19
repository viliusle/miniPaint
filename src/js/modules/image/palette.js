import app from './../../app.js';
import config from './../../config.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Image_adjust_class from './adjust.js';
import { build_palette, get_palette_coverage } from './../../libs/quantize.js';

//longest side of image that is used to choose colors
const SAMPLE_SIZE = 512;

/**
 * Image > Color Palette: colors that represent the layer (or its selected pixels) best, sorted by covered area
 */
class Image_palette_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Image_adjust = new Image_adjust_class();
	}

	palette() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		var layer = app.Layers.get_pixel_layer();
		//without smoothing: it would add colors that image does not have
		var pixels = this.Image_adjust.get_small_pixels(app.Layers.get_pixel_source(layer),
			layer.width_original, layer.height_original, { size: SAMPLE_SIZE, smoothing: false });
		if (this.get_colors(pixels, 2).length == 0) {
			alertify.error('Can not find colors in this layer.');
			return;
		}

		var colors = [];
		var render = (params) => {
			colors = this.get_colors(pixels, parseInt(params.colors) || 2);
			this.POP.el.querySelector('.palette_colors').innerHTML = colors.map((item) => this.get_color_html(item)).join('');
		};

		var settings = {
			title: 'Color Palette',
			live: true,
			params: [
				{name: "colors", title: "Colors:", value: 8, range: [2, 32]},
				{title: "", html: '<div class="palette_colors"></div>'},
				{title: "", html: '<button type="button" class="trn" id="palette_add_swatches">Add to Swatches</button>'},
			],
			on_load: (params, popup) => {
				render(params);
				popup.el.querySelector('.palette_colors').addEventListener('click', (event) => {
					var button = event.target.closest('[data-hex]');
					if (button != null) {
						app.GUI.GUI_colors.set_color({ hex: button.dataset.hex, a: 255 });
					}
				});
				popup.el.querySelector('#palette_add_swatches').addEventListener('click', () => {
					if (app.GUI.GUI_colors.add_swatches(colors.map((item) => item.hex))) {
						alertify.success('Colors were added to swatches.');
					}
				});
			},
			on_change: render,
		};
		this.POP.show(settings);
	}

	/**
	 * returns colors of image, sorted by covered area
	 *
	 * @param {Uint8ClampedArray} pixels RGBA
	 * @param {int} count max colors
	 * @returns {object[]} {hex, share}, share is 0-1
	 */
	get_colors(pixels, count) {
		var palette = build_palette(pixels, count);
		var coverage = get_palette_coverage(pixels, palette);
		return coverage
			.map((share, i) => ({
				hex: this.Helper.rgbToHex(palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2]),
				share: share,
			}))
			.filter((item) => item.share > 0)
			.sort((a, b) => b.share - a.share);
	}

	get_color_html(item) {
		var percent = item.share * 100;
		percent = percent >= 10 ? Math.round(percent) : Math.round(percent * 10) / 10;
		return '<button type="button" class="palette_color" data-hex="' + item.hex + '" title="' + item.hex + '">'
			+ '<span class="palette_swatch" style="background-color:' + item.hex + '"></span>'
			+ '<span class="palette_hex">' + item.hex + '</span>'
			+ '<span class="palette_share">' + percent + '%</span>'
			+ '</button>';
	}

}

export default Image_palette_class;
