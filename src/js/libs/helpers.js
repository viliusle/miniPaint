import config from "../config";
import { rgb_to_hsl, hsl_to_rgb, rgb_to_hsv, hsv_to_rgb, hsv_to_hsl, hsl_to_hsv } from './hsl.js';

/**
 * various helpers
 * 
 * @author ViliusL
 */
class Helper_class {

	constructor() {
		this.time = null;
	}

	get_url_parameters() {
		var queryDict = {};
		location.search.substr(1).split("&").forEach(
			function (item) {
				queryDict[item.split("=")[0]] = item.split("=")[1];
			}
		);

		return queryDict;
	}

	//format time
	format_time(datetime) {
		return new Date(datetime).toJSON().slice(0, 19).replace(/T/g, ' ');
	}

	/**
	 * Find the position of the first occurrence of string or false.
	 * 
	 * @param {string} haystack
	 * @param {string} needle
	 * @param {int} offset
	 * @returns {Boolean|String}
	 */
	strpos(haystack, needle, offset = 0) {
		var i = (haystack + '').indexOf(needle, (offset || 0));
		return i === -1 ? false : i;
	}

	/**
	 * return cookie value from global cookie
	 * 
	 * @param {string} name
	 * @returns {object|string}
	 */
	getCookie(name) {
		var cookie = this._getCookie('config');
		if (cookie == '')
			cookie = {};
		else
			cookie = JSON.parse(cookie);

		if (cookie[name] != undefined)
			return cookie[name];
		else
			return null;
	}

	/**
	 * sets cookie value to global cookie
	 * 
	 * @param {string} name
	 * @param {string|number} value
	 */
	setCookie(name, value) {
		var cookie = this._getCookie('config');
		if (cookie == '')
			cookie = {};
		else
			cookie = JSON.parse(cookie);

		cookie[name] = value;
		var cookie = JSON.stringify(cookie);

		this._setCookie('config', cookie);
	}

	_getCookie(NameOfCookie) {
		if (document.cookie.length > 0) {
			var begin = document.cookie.indexOf(NameOfCookie + "=");
			if (begin != -1) {
				begin += NameOfCookie.length + 1;
				var end = document.cookie.indexOf(";", begin);
				if (end == -1)
					end = document.cookie.length;
				return document.cookie.substring(begin, end);
			}
		}
		return '';
	}

	_setCookie(NameOfCookie, value, expire_days) {
		if (expire_days == undefined)
			expire_days = 180;
		var ExpireDate = new Date();
		ExpireDate.setTime(ExpireDate.getTime() + (expire_days * 24 * 3600 * 1000));
		document.cookie = NameOfCookie + "=" + value +
			((expire_days == null) ? "" : "; expires=" + ExpireDate.toGMTString());
	}

	getRandomInt(min, max) {
		return Math.floor(Math.random() * (max - min + 1)) + min;
	}

	hex(x) {
		x = parseInt(x);
		return ("0" + x.toString(16)).slice(-2);
	}

	hex_set_hsl(hex, newHsl) {
		const rgb = this.hexToRgb(hex);
		const hsl = this.rgbToHsl(rgb.r, rgb.g, rgb.b);
		if ('h' in newHsl) {
			hsl.h = newHsl.h;
		}
		if ('s' in newHsl) {
			hsl.s = newHsl.s;
		}
		if ('l' in newHsl) {
			hsl.l = newHsl.l;
		}
		return this.hslToHex(hsl.h, hsl.s, hsl.l);
	}

	rgbToHex(r, g, b) {
		if (r > 255 || g > 255 || b > 255)
			throw "Invalid color component";
		var tmp = ((r << 16) | (g << 8) | b).toString(16);

		return "#" + ("000000" + tmp).slice(-6);
	}

	hexToRgb(hex) {
		if (hex[0] == "#")
			hex = hex.substr(1);
		if (hex.length == 3) {
			var temp = hex;
			hex = '';
			temp = /^([a-f0-9])([a-f0-9])([a-f0-9])$/i.exec(temp).slice(1);
			for (var i = 0; i < 3; i++)
				hex += temp[i] + temp[i];
		}
		var triplets = /^([a-f0-9]{2})([a-f0-9]{2})([a-f0-9]{2})/i.exec(hex).slice(1);
		return {
			r: parseInt(triplets[0], 16),
			g: parseInt(triplets[1], 16),
			b: parseInt(triplets[2], 16),
			a: 255
		};
	}

	hslToHex(h, s, l) {
		const rgb = this.hslToRgb(h, s, l);
		return this.rgbToHex(rgb.r, rgb.g, rgb.b);
	}

	hsvToHex(h, s, v) {
		const rgb = this.hsvToRgb(h, s, v);
		return this.rgbToHex(Math.round(rgb.r), Math.round(rgb.g), Math.round(rgb.b));
	}

	//colors: r, g, b are 0-255, h, s, l and v are 0-1. See hsl.js.

	/**
	 * @returns {{r: number, g: number, b: number}} whole numbers
	 */
	hslToRgb(h, s, l) {
		const [r, g, b] = hsl_to_rgb(h, s, l);
		return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
	}

	/**
	 * @returns {{h: number, s: number, l: number}}
	 */
	rgbToHsl(r, g, b) {
		const [h, s, l] = rgb_to_hsl(r / 255, g / 255, b / 255);
		return { h, s, l };
	}

	/**
	 * @returns {{h: number, s: number, v: number}}
	 */
	rgbToHsv(r, g, b) {
		const [h, s, v] = rgb_to_hsv(r / 255, g / 255, b / 255);
		return { h, s, v };
	}

	/**
	 * @returns {{r: number, g: number, b: number}} not rounded
	 */
	hsvToRgb(h, s, v) {
		const [r, g, b] = hsv_to_rgb(h, s, v);
		return { r: r * 255, g: g * 255, b: b * 255 };
	}

	/**
	 * @returns {{h: number, s: number, l: number}}
	 */
	hsvToHsl(h, s, v) {
		const [saturation, l] = hsv_to_hsl(s, v);
		return { h, s: saturation, l };
	}

	/**
	 * @returns {{h: number, s: number, v: number}}
	 */
	hslToHsv(h, s, l) {
		const [saturation, v] = hsl_to_hsv(s, l);
		return { h, s: saturation, v };
	}

	/**
	 * JavaScript Number Formatter, author: KPL, KHL
	 * 
	 * @param {int} n
	 * @param {int} maximumFractionDigits
	 * @returns {string}
	 */
	number_format(n, maximumFractionDigits) {
		let x = parseFloat(n);
		var number = x.toLocaleString('us', {minimumFractionDigits: 0, maximumFractionDigits: maximumFractionDigits});
		number = number.replaceAll(',', '');
		number = parseFloat(number);

		return number;
	}

	escapeHtml(text) {
		return text
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#039;");
	}

	ucfirst(string) {
		return string.charAt(0).toUpperCase() + string.slice(1);
	}

	/**
	 * change canvas size without loosing data
	 * 
	 * @param {canvas} canvas
	 * @param {int} width
	 * @param {int} height
	 * @param {int} offset_x
	 * @param {int} offset_y
	 */
	change_canvas_size(canvas, width, height, offset_x, offset_y) {
		if (offset_x == undefined)
			offset_x = 0;
		if (offset_y == undefined)
			offset_y = 0;

		//copy data;
		var tmp = document.createElement('canvas');
		var ctx = tmp.getContext("2d");
		tmp.width = canvas.width;
		tmp.height = canvas.height;
		ctx.drawImage(canvas, 0, 0);

		canvas.width = Math.max(1, width);
		canvas.height = Math.max(1, height);

		//restore image
		canvas.getContext("2d").drawImage(tmp, -offset_x, -offset_y);
	}

	is_input(element) {
		if (!element) {
			return false;
		}
		if (element.type == 'text' || element.tagName == 'INPUT' || element.type == 'textarea') {
			return true;
		} else {
			return element.closest('.ui_color_picker_gradient, .ui_number_input, .ui_range, .ui_swatches') != null;
		}
	}

	/**
	 * limits how often function runs: first call runs at once, calls during the next "wait" ms are joined into one, which
	 * runs after it with values of the last call.
	 *
	 * @param {function} func
	 * @param {number} wait ms
	 * @returns {function} it does not return result of func
	 */
	throttle(func, wait) {
		var is_waiting = false;
		var last_call = null; //call that came while waiting

		function run(context, args) {
			is_waiting = true;
			setTimeout(() => {
				is_waiting = false;
				if (last_call != null) {
					var call = last_call;
					last_call = null;
					run(call.context, call.args);
				}
			}, wait);
			func.apply(context, args);
		}

		return function (...args) {
			if (is_waiting) {
				last_call = { context: this, args: args };
			}
			else {
				run(this, args);
			}
		};
	}

	/**
	 * draws line that is visible on white and black backgrounds.
	 *
	 * @param ctx
	 * @param start_x
	 * @param start_y
	 * @param end_x
	 * @param end_y
	 */
	draw_special_line(ctx, start_x, start_y, end_x, end_y){
		const wholeLineWidth = 2 / config.ZOOM;
		const halfLineWidth = wholeLineWidth / 2;

		ctx.lineWidth = wholeLineWidth;
		ctx.strokeStyle = 'rgb(255, 255, 255)';
		ctx.beginPath();
		ctx.moveTo(start_x - halfLineWidth, start_y);
		ctx.lineTo(end_x - halfLineWidth, end_y);
		ctx.stroke();

		ctx.lineWidth = halfLineWidth;
		ctx.strokeStyle = 'rgb(0, 0, 0)';
		ctx.beginPath();
		ctx.moveTo(start_x - halfLineWidth, start_y);
		ctx.lineTo(end_x - halfLineWidth, end_y);
		ctx.stroke();
	}

	/**
	 * draws control point that is visible on white and black backgrounds.
	 *
	 * @param ctx
	 * @param x
	 * @param y
	 * @returns {Path2D}
	 */
	draw_control_point(ctx, x, y) {
		var dx = 0;
		var dy = 0;
		var block_size = 12 / config.ZOOM;
		const wholeLineWidth = 2 / config.ZOOM;

		ctx.strokeStyle = "#000000";
		ctx.fillStyle = "#ffffff";
		ctx.lineWidth = wholeLineWidth;

		//create path
		const circle = new Path2D();
		circle.arc(x + dx * block_size, y + dy * block_size, block_size / 2, 0, 2 * Math.PI);

		//draw
		ctx.fill(circle);
		ctx.stroke(circle);

		return circle;
	}

	/**
	 * converts internal unit (pixel) to user defined
	 *
	 * @param data
	 * @param type
	 * @param resolution
	 * @returns {string|number}
	 */
	get_user_unit(data, type, resolution){
		data = parseFloat(data);

		if(type == 'pixels'){
			//no conversion
			return parseInt(data);
		}
		else if(type == 'inches'){
			return this.number_format(data / resolution, 3);
		}
		else if(type == 'centimeters'){
			return this.number_format(data / resolution * 2.54, 3);
		}
		else if(type == 'millimetres'){
			return this.number_format(data / resolution * 25.4, 3);
		}
	}

	/**
	 * converts user defined unit to internal (pixels)
	 *
	 * @param data
	 * @param type
	 * @param resolution
	 * @returns {number}
	 */
	get_internal_unit(data, type, resolution){
		data = parseFloat(data);

		//round, not ceil: value shown by get_user_unit() (3 decimals) must give back same pixels
		if(type == 'pixels'){
			//no conversion
			return parseInt(data);
		}
		else if(type == 'inches'){
			return Math.round(data * resolution);
		}
		else if(type == 'centimeters'){
			return Math.round(data * resolution / 2.54);
		}
		else if(type == 'millimetres'){
			return Math.round(data * resolution / 25.4);
		}
	}

}
export default Helper_class;