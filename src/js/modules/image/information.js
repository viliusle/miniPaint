import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Base_layers_class from './../../core/base-layers.js';
import Tools_settings_class from './../tools/settings.js';

var instance = null;

//larger images are not counted: reading pixels of whole image takes too much memory
var MAX_COUNT_PIXELS = 50 * 1000 * 1000;

//exif-js tags that are binary data, not text
var SKIPPED_EXIF_TAGS = ['undefined', 'MakerNote', 'thumbnail'];

class Image_information_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Tools_settings = new Tools_settings_class();
	}

	information() {
		var units = this.Tools_settings.get_setting('default_units');
		var resolution = this.Tools_settings.get_setting('resolution');

		var width = this.Helper.get_user_unit(config.WIDTH, units, resolution) + ' ' + units;
		var height = this.Helper.get_user_unit(config.HEIGHT, units, resolution) + ' ' + units;
		if (units != 'pixels') {
			width += ' (' + config.WIDTH + ' pixels)';
			height += ' (' + config.HEIGHT + ' pixels)';
		}
		var groups = config.layers.filter((layer) => this.Base_layers.is_group(layer)).length;

		var params = [
			this.text_param("Width:", width),
			this.text_param("Height:", height),
			this.text_param("Pixels:", this.Helper.number_format(config.WIDTH * config.HEIGHT, 0)),
			this.text_param("Resolution:", resolution + ' DPI'),
			this.text_param("Layers:", config.layers.length - groups),
		];
		if (groups > 0) {
			params.push(this.text_param("Groups:", groups));
		}
		params.push({ title: "Unique colors:", html: '<span data-id="unique_colors">...</span>' });

		//file and exif data: of active layer, or of any layer that has it
		var layer = config.layer._exif != null ? config.layer : config.layers.find((item) => item._exif != null);
		if (layer != null) {
			var exif_data = layer._exif;

			for (var i in exif_data.general) {
				params.push(this.text_param(i + ":", exif_data.general[i]));
			}

			//date taken, exif format: "YYYY:MM:DD HH:MM:SS"
			var date_taken = this.format_exif_value('DateTimeOriginal', exif_data.exif.DateTimeOriginal);
			var match = date_taken.match(/^(\d{4}):(\d{2}):(\d{2})(.*)$/);
			if (match != null) {
				date_taken = match[1] + '-' + match[2] + '-' + match[3] + match[4];
			}
			if (date_taken !== '' && !/^0000/.test(date_taken)) {
				params.push(this.text_param("Date taken:", date_taken));
			}

			//location on map
			var location = this.get_gps_location(exif_data.exif);
			if (location != null) {
				var coordinates = location.latitude.toFixed(6) + ',' + location.longitude.toFixed(6);
				params.push({
					title: "Location:",
					html: '<a href="https://www.google.com/maps?q=' + coordinates + '" target="_blank" '
						+ 'rel="noopener noreferrer">' + coordinates + '</a>',
				});
			}

			var exif_params = [];
			for (var i in exif_data.exif) {
				if (SKIPPED_EXIF_TAGS.includes(i))
					continue;
				var value = this.format_exif_value(i, exif_data.exif[i]);
				if (value === '')
					continue;
				exif_params.push(this.text_param(i + ":", value));
			}
			if (exif_params.length > 0) {
				params.push({ html: '<strong>EXIF</strong>' });
				params.push(...exif_params);
			}
		}

		this.POP.show({
			title: 'Information',
			params: params,
		});

		//count colors after dialog is shown, it can take a moment
		var element = this.POP.el.querySelector('[data-id="unique_colors"]');
		setTimeout(() => {
			if (!element.isConnected) {
				return; //dialog was closed
			}
			var colors = this.unique_colors_count();
			element.textContent = colors == null ? '-' : this.Helper.number_format(colors, 0);
		}, 50);
	}

	/**
	 * returns dialog row with read only text. Text is escaped: it can come from file (exif, file name), and it is
	 * not translated.
	 *
	 * @param {string} title
	 * @param {*} value
	 * @returns {object}
	 */
	text_param(title, value) {
		var text = this.Helper.escapeHtml(String(value));
		if (text.length < 40) {
			return { title: title, html: text };
		}
		return { title: title, html: '<textarea class="long_text_value" disabled="disabled">' + text + '</textarea>' };
	}

	/**
	 * converts exif-js value to readable text
	 *
	 * @param {string} name tag name
	 * @param {*} value string, number, Number with numerator and denominator, or array of them
	 * @returns {string} empty if there is nothing to show
	 */
	format_exif_value(name, value) {
		if (value == null) {
			return '';
		}
		if (name == 'UserComment' && Array.isArray(value)) {
			//first 8 bytes are character code
			return String.fromCharCode(...value.slice(8)).replace(/\0/g, '').trim();
		}
		if (Array.isArray(value)) {
			if (value.length > 16) {
				return ''; //binary data
			}
			return value.map((item) => this.format_exif_value(name, item)).join(', ');
		}
		if (typeof value == 'object' && !(value instanceof Number)) {
			return '';
		}
		if (typeof value == 'number' || value instanceof Number) {
			var number = Number(value);
			if (!isFinite(number)) {
				return '';
			}
			if (name == 'ExposureTime' && number > 0 && number < 1) {
				return '1/' + Math.round(1 / number) + ' s';
			}
			if (name == 'FNumber') {
				return 'f/' + parseFloat(number.toFixed(1));
			}
			if (name == 'FocalLength' || name == 'FocalLengthIn35mmFilm') {
				return parseFloat(number.toFixed(1)) + ' mm';
			}
			return String(parseFloat(number.toFixed(4)));
		}
		return String(value).replace(/\0/g, '').trim();
	}

	/**
	 * returns GPS location from exif data in decimal degrees, or null
	 *
	 * @param {object} exif exif-js data: GPSLatitude, GPSLongitude are [degrees, minutes, seconds]
	 * @returns {{latitude: number, longitude: number}|null}
	 */
	get_gps_location(exif) {
		if (exif == null) {
			return null;
		}
		var to_degrees = function (value, ref) {
			if (!Array.isArray(value) || value.length == 0) {
				return null;
			}
			var degrees = Number(value[0]) + Number(value[1] || 0) / 60 + Number(value[2] || 0) / 3600;
			if (!isFinite(degrees)) {
				return null;
			}
			return ref == 'S' || ref == 'W' ? -degrees : degrees;
		};
		var latitude = to_degrees(exif.GPSLatitude, exif.GPSLatitudeRef);
		var longitude = to_degrees(exif.GPSLongitude, exif.GPSLongitudeRef);
		if (latitude == null || longitude == null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
			|| (latitude == 0 && longitude == 0)) {
			return null;
		}
		return { latitude: latitude, longitude: longitude };
	}

	/**
	 * counts unique RGB colors of whole visible image, as it is exported. Transparent pixels are not counted.
	 *
	 * @returns {number|null} null if image is too large
	 */
	unique_colors_count() {
		if (config.WIDTH * config.HEIGHT > MAX_COUNT_PIXELS) {
			return null;
		}

		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext("2d");
		this.Base_layers.convert_layers_to_canvas(ctx, null, false);
		var data = new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
		canvas.width = 1;
		canvas.height = 1;

		//one bit for each RGB color. Pixel is ABGR in little-endian Uint32.
		var seen = new Uint8Array(1 << 21);
		var count = 0;
		for (var i = 0, len = data.length; i < len; i++) {
			var pixel = data[i];
			if (pixel >>> 24 == 0) {
				continue; //transparent
			}
			var color = pixel & 0xffffff;
			var index = color >>> 3;
			var bit = 1 << (color & 7);
			if ((seen[index] & bit) == 0) {
				seen[index] |= bit;
				count++;
			}
		}
		return count;
	}
}

export default Image_information_class;
