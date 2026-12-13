import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Image_adjust_class from './adjust.js';
import { Live_histogram, CHANNEL_TITLES } from './../../libs/live-histogram.js';

/**
 * Image > Histogram: colors of active layer, or of its selected part. Same histogram as in Levels dialog.
 */
class Image_histogram_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Image_adjust = new Image_adjust_class();
	}

	histogram() {
		var _this = this;
		var histogram = new Live_histogram(this.get_pixels());
		var text = (name) => '<span id="histogram_' + name + '"></span>';

		var settings = {
			title: 'Histogram',
			params: [
				{name: "channel", title: "Channel:", type: 'select', value: 'RGB', values: Object.keys(CHANNEL_TITLES)},
				{function: () => '<canvas id="histogram_canvas" class="adjustment_histogram" width="256" height="100"></canvas>'},
				{title: "Total pixels:", html: text('total')},
				{title: "Average:", html: text('average')},
				{title: "Median:", html: text('median')},
			],
			on_load: function (params, popup) {
				_this.show(popup.el, histogram, 'rgb');
			},
			on_change: function (params) {
				_this.show(_this.POP.el, histogram, CHANNEL_TITLES[params.channel]);
			},
		};
		this.POP.show(settings);
	}

	show(element, histogram, channel) {
		var counts = histogram.after[channel];
		var total = counts.reduce((sum, count) => sum + count, 0);
		var average = '-';
		var median = '-';
		if (total > 0) {
			average = Math.round(counts.reduce((sum, count, value) => sum + count * value, 0) / total * 10) / 10;
			median = 0;
			for (var sum = counts[0]; sum < total / 2; sum += counts[median]) {
				median++;
			}
		}

		histogram.draw_canvas(element.querySelector('#histogram_canvas'), channel);
		element.querySelector('#histogram_total').textContent = this.Helper.number_format(total, 0);
		element.querySelector('#histogram_average').textContent = average;
		element.querySelector('#histogram_median').textContent = median;
	}

	/**
	 * returns all pixels of active layer (RGBA), only selected part if something is selected
	 */
	get_pixels() {
		var layer = app.Layers.get_pixel_layer();
		if (app.Layers.has_pixels(layer)) {
			return this.Image_adjust.get_small_pixels(app.Layers.get_pixel_source(layer),
				layer.width_original, layer.height_original, { size: Infinity });
		}
		//text, shapes, groups: as they are shown in document
		var canvas = app.Layers.convert_layer_to_canvas(layer.id, false, false);
		app.Selection.clip_canvas(canvas);
		return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
	}

}

export default Image_histogram_class;
