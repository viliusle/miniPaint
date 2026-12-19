import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Image_adjust_class from './adjust.js';
import { Live_histogram, CHANNEL_TITLES } from './../../libs/live-histogram.js';
import { multiply_alpha } from './../../libs/adjustments.js';

const SOURCES = ['Layer', 'Image'];

/**
 * Image > Histogram: colors of active layer or of whole image, only of selected part if something is selected. Same
 * histogram as in Levels dialog. Partly transparent or partly selected pixels are counted by their alpha.
 */
class Image_histogram_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Image_adjust = new Image_adjust_class();
	}

	histogram() {
		var _this = this;
		var histograms = {};
		var source = 'Layer';
		var channel = 'rgb';
		var level = null;
		var get_histogram = () => {
			if (histograms[source] == null) {
				histograms[source] = new Live_histogram(this.get_pixels(source));
			}
			return histograms[source];
		};
		var update = () => this.show(this.POP.el, get_histogram(), channel, level);
		var text = (name) => '<span id="histogram_' + name + '"></span>';

		var settings = {
			title: 'Histogram',
			params: [
				{name: "source", title: "Source:", type: 'select', value: source, values: SOURCES},
				{name: "channel", title: "Channel:", type: 'select', value: 'RGB', values: Object.keys(CHANNEL_TITLES)},
				{function: () => '<canvas id="histogram_canvas" class="adjustment_histogram" width="256" height="100"></canvas>'},
				{title: "Total pixels:", html: text('total')},
				{title: "Average:", html: text('average')},
				{title: "Std. deviation:", html: text('deviation')},
				{title: "Median:", html: text('median')},
				{title: "Level:", html: text('level')},
				{title: "Count:", html: text('count')},
				{title: "Percentile:", html: text('percentile')},
			],
			on_load: function (params, popup) {
				var canvas = popup.el.querySelector('#histogram_canvas');
				canvas.addEventListener('pointermove', (event) => {
					var rect = canvas.getBoundingClientRect();
					level = Math.max(0, Math.min(255, Math.floor((event.clientX - rect.left) / rect.width * 256)));
					update();
				});
				canvas.addEventListener('pointerleave', () => {
					level = null;
					update();
				});
				update();
			},
			on_change: function (params) {
				source = SOURCES.includes(params.source) ? params.source : source;
				channel = CHANNEL_TITLES[params.channel] || channel;
				update();
			},
		};
		this.POP.show(settings);
	}

	/**
	 * returns statistics of one channel
	 *
	 * @param {Float64Array} counts 256 values
	 * @returns {object}
	 */
	get_statistics(counts) {
		var total = counts.reduce((sum, count) => sum + count, 0);
		if (total == 0) {
			return { total: 0, average: null, deviation: null, median: null };
		}
		var average = counts.reduce((sum, count, value) => sum + count * value, 0) / total;
		var variance = counts.reduce((sum, count, value) => sum + count * (value - average) ** 2, 0) / total;
		var median = 0;
		for (var sum = counts[0]; sum < total / 2; sum += counts[median]) {
			median++;
		}
		return { total: total, average: average, deviation: Math.sqrt(variance), median: median };
	}

	show(element, histogram, channel, level) {
		if (element == null) {
			return;
		}
		var counts = histogram.after[channel];
		var stats = this.get_statistics(counts);
		var format = (value, digits) => value == null ? '-' : this.Helper.number_format(value, digits);
		var set = (name, value) => element.querySelector('#histogram_' + name).textContent = value;

		var canvas = element.querySelector('#histogram_canvas');
		histogram.draw_canvas(canvas, channel);
		if (level != null) {
			var ctx = canvas.getContext('2d');
			ctx.fillStyle = 'rgba(128, 128, 128, 0.6)';
			ctx.fillRect(level * canvas.width / 256, 0, Math.max(1, canvas.width / 256), canvas.height);
		}

		set('total', format(stats.total, 0));
		set('average', format(stats.average, 1));
		set('deviation', format(stats.deviation, 1));
		set('median', format(stats.median, 0));
		var below = 0;
		for (var i = 0; level != null && i <= level; i++) {
			below += counts[i];
		}
		set('level', format(level, 0));
		set('count', level == null ? '-' : format(counts[level], 0));
		set('percentile', level == null || stats.total == 0 ? '-' : format(below / stats.total * 100, 1) + '%');
	}

	/**
	 * returns pixels (RGBA) of active layer or of whole image, only selected part if something is selected. Alpha of
	 * partly selected pixels is reduced.
	 *
	 * @param {string} source 'Layer' or 'Image'
	 * @returns {Uint8ClampedArray}
	 */
	get_pixels(source) {
		var layer = app.Layers.get_pixel_layer();
		if (source == 'Layer' && layer != null && app.Layers.has_pixels(layer)) {
			return this.Image_adjust.get_small_pixels(app.Layers.get_pixel_source(layer),
				layer.width_original, layer.height_original, { size: Infinity });
		}

		//whole image, or text, shapes, groups: as they are shown in document
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d');
		if (source == 'Image') {
			app.Layers.convert_layers_to_canvas(ctx, null, false);
		}
		else if (config.layer != null && config.layer.type != null) {
			layer = config.layer;
			//hidden layer: its colors are still shown (not a copy of layer: text tool keeps editor of each layer object)
			var visible = layer.visible;
			layer.visible = true;
			try {
				app.Layers.render_object(ctx, layer);
			}
			finally {
				layer.visible = visible;
			}
		}
		var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
		if (app.Selection.has_selection()) {
			//alpha of selection, applied without loss of colors of partly selected pixels
			ctx.globalCompositeOperation = 'copy';
			ctx.fillStyle = '#fff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.globalCompositeOperation = 'source-over';
			app.Selection.clip_canvas(canvas);
			multiply_alpha(pixels, ctx.getImageData(0, 0, canvas.width, canvas.height).data);
		}
		return pixels;
	}

}

export default Image_histogram_class;
