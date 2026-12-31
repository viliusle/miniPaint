import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

var instance = null;

/**
 * Skew (shear) image layer. Destructive: pixels are transformed and layer bounds are updated.
 */
class Image_skew_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Dialog = new Dialog_class();
	}

	skew() {
		var _this = this;
		var layer = config.layer;

		if (layer.type != 'image') {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var source = this.get_source_canvas(layer);
		var original = {
			x: layer.x,
			y: layer.y,
			width: layer.width,
			height: layer.height,
			rotate: layer.rotate,
		};
		var restore = function () {
			Object.assign(layer, original);
			delete layer.link_canvas;
			delete layer.link_canvas_mask;
			config.need_render = true;
		};

		var settings = {
			title: 'Skew',
			params: [
				{name: "skew_x", title: "Horizontal:", value: 0, range: [-60, 60]},
				{name: "skew_y", title: "Vertical:", value: 0, range: [-60, 60]},
			],
			on_change: function (params) {
				//live preview on main canvas
				var result = _this.skew_canvas(source, params.skew_x, params.skew_y);
				var geometry = _this.get_geometry(original, result);
				Object.assign(layer, geometry);
				layer.rotate = 0;
				layer.link_canvas = result;
				layer.link_canvas_mask = false; //pixels preview, also when layer mask is edited
				config.need_render = true;
			},
			on_finish: function (params) {
				restore();
				return _this.apply(layer, source, original, params.skew_x, params.skew_y);
			},
			on_cancel: function () {
				restore();
			},
		};
		this.Dialog.show(settings);
	}

	apply(layer, source, original, skew_x, skew_y) {
		skew_x = parseFloat(skew_x) || 0;
		skew_y = parseFloat(skew_y) || 0;
		if (skew_x == 0 && skew_y == 0) {
			return;
		}

		var canvas = this.skew_canvas(source, skew_x, skew_y);
		var geometry = this.get_geometry(original, canvas);
		var mask_action = null;
		if (layer.mask != null) {
			//mask gets same rotation and skew
			var mask = this.skew_canvas(this.get_source_canvas(Object.assign({}, layer, original, { link: layer.mask })),
				skew_x, skew_y);
			mask_action = app.Layers.get_mask_transform_action(layer, canvas.width, canvas.height, function (ctx) {
				ctx.drawImage(mask, 0, 0);
			});
		}

		return app.State.do_action(
			new app.Actions.Bundle_action('skew_layer', 'Skew Layer', [
				new app.Actions.Update_layer_image_action(canvas, layer.id, null, { selection: false, target: 'link' }),
				...(mask_action ? [mask_action] : []),
				new app.Actions.Update_layer_action(layer.id, {
					x: geometry.x,
					y: geometry.y,
					width: geometry.width,
					height: geometry.height,
					width_original: canvas.width,
					height_original: canvas.height,
					rotate: 0,
				}),
			])
		);
	}

	/**
	 * Returns canvas with layer image at its displayed size, with rotation baked in.
	 *
	 * @param {object} layer
	 * @returns {HTMLCanvasElement}
	 */
	get_source_canvas(layer) {
		var w = layer.width;
		var h = layer.height;
		var angle = (layer.rotate || 0) * Math.PI / 180;
		var cos = Math.abs(Math.cos(angle));
		var sin = Math.abs(Math.sin(angle));

		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.ceil(Math.round((w * cos + h * sin) * 1000) / 1000));
		canvas.height = Math.max(1, Math.ceil(Math.round((w * sin + h * cos) * 1000) / 1000));
		var ctx = canvas.getContext('2d');
		ctx.imageSmoothingQuality = 'high';
		ctx.translate(canvas.width / 2, canvas.height / 2);
		ctx.rotate(angle);
		ctx.drawImage(layer.link, -w / 2, -h / 2, w, h);

		return canvas;
	}

	/**
	 * Skews canvas: horizontal shear first, then vertical. Area is preserved (determinant is 1),
	 * so the image never collapses, whatever the combination of angles.
	 *
	 * @param {HTMLCanvasElement} source
	 * @param {number} skew_x horizontal angle in degrees
	 * @param {number} skew_y vertical angle in degrees
	 * @returns {HTMLCanvasElement}
	 */
	skew_canvas(source, skew_x, skew_y) {
		var c = Math.tan((parseFloat(skew_x) || 0) * Math.PI / 180);
		var b = Math.tan((parseFloat(skew_y) || 0) * Math.PI / 180);
		//matrix = shear_y * shear_x = [1, c; b, 1 + b*c]
		var a = 1, d = 1 + b * c;

		var sw = source.width;
		var sh = source.height;
		var xs = [], ys = [];
		[[-sw / 2, -sh / 2], [sw / 2, -sh / 2], [sw / 2, sh / 2], [-sw / 2, sh / 2]].forEach(function (p) {
			xs.push(a * p[0] + c * p[1]);
			ys.push(b * p[0] + d * p[1]);
		});
		var width = Math.max(...xs) - Math.min(...xs);
		var height = Math.max(...ys) - Math.min(...ys);

		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.ceil(Math.round(width * 1000) / 1000));
		canvas.height = Math.max(1, Math.ceil(Math.round(height * 1000) / 1000));
		var ctx = canvas.getContext('2d');
		ctx.imageSmoothingQuality = 'high';
		ctx.setTransform(a, b, c, d, canvas.width / 2, canvas.height / 2);
		ctx.drawImage(source, -sw / 2, -sh / 2);

		return canvas;
	}

	/**
	 * New layer position and size, keeping the center of the original layer in place.
	 */
	get_geometry(original, canvas) {
		var center_x = original.x + original.width / 2;
		var center_y = original.y + original.height / 2;
		return {
			x: Math.round(center_x - canvas.width / 2),
			y: Math.round(center_y - canvas.height / 2),
			width: canvas.width,
			height: canvas.height,
		};
	}

}

export default Image_skew_class;
