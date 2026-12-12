import app from './../../app.js';
import config from "../../config";
import Base_layers_class from './../../core/base-layers.js';
import File_save_class from './../file/save.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

var instance = null;

class Copy_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.File_save = new File_save_class();
	}

	/**
	 * copies selected pixels to clipboard and removes them from layer
	 */
	async cut() {
		var layer = config.layer;
		var mask = app.Selection.get_mask();
		if (layer.type != 'image') {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (mask == null) {
			alertify.error('Nothing is selected.');
			return;
		}
		var link = layer.link;

		//pixels are removed only if they are in clipboard
		if (!await this.copy_to_clipboard()) {
			return;
		}
		if (config.layer !== layer || layer.link !== link || app.Selection.get_mask() !== mask) {
			//changed while browser was writing
			return;
		}
		return app.State.do_action(
			new app.Actions.Bundle_action('cut', 'Cut', [
				app.Selection.get_clear_action(layer, 'link'),
				new app.Actions.Set_selection_mask_action(null),
			])
		);
	}

	/**
	 * copies active layer, or only its selected part
	 *
	 * @returns {Promise<boolean>} false if it failed
	 */
	async copy_to_clipboard(){
		if (navigator.clipboard == undefined || navigator.clipboard.write == undefined || window.ClipboardItem == undefined) {
			//old browser, or page is not opened with HTTPS
			alertify.error('Browser does not allow to write to Clipboard.');
			return false;
		}

		//get data - current layer
		var canvas = this.get_canvas();
		var ctx = canvas.getContext("2d");

		if (config.TRANSPARENCY == false && !app.Selection.has_selection()) {
			//add white background, but not around selected pixels: shape of selection would be lost
			ctx.globalCompositeOperation = 'destination-over';
			this.File_save.fillCanvasBackground(ctx, '#ffffff');
			ctx.globalCompositeOperation = 'source-over';
		}

		try {
			//Permission is not asked before: Firefox and Safari do not know "clipboard-write", write() fails if it is
			//not allowed. They also need write() directly in user event, so image is given as promise.
			const blob = new Promise((resolve, reject) => {
				canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('Image can not be encoded'))));
			});
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
			return true;
		}
		catch (error) {
			console.warn(error);
			alertify.error('Can not write to Clipboard.');
			return false;
		}
	}

	/**
	 * @returns {HTMLCanvasElement} active layer as it is shown, only selected area if something is selected
	 */
	get_canvas() {
		var mask = app.Selection.get_mask();
		if (mask == null) {
			return this.Base_layers.convert_layer_to_canvas();
		}
		var layer_canvas = this.Base_layers.convert_layer_to_canvas(null, false, false);
		var canvas = document.createElement('canvas');
		canvas.width = mask.width;
		canvas.height = mask.height;
		canvas.getContext('2d').drawImage(layer_canvas, -mask.x, -mask.y);
		app.Selection.clip_canvas(canvas, mask);
		return canvas;
	}

}

export default Copy_class;
