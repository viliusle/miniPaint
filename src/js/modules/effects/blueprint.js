import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Base_layers_class from './../../core/base-layers.js';
import { apply_effect_to_layer, whole_place } from './../../libs/filters/effect-area.js';
import ImageFilters from './../../libs/imagefilters.js';
import glfx from './../../libs/glfx.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

//edge 1, denoise 2 passes of 9 x 9 pixels
const EFFECT_RADIUS = 9;

class Effects_blueprint_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Base_layers = new Base_layers_class();
		this.ImageFilters = ImageFilters;
		this.fx_filter = false;
	}

	blueprint() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		//only selected part of layer is processed, or whole layer
		return apply_effect_to_layer((canvas, place) => this.change(canvas, canvas.width, canvas.height, place),
			{ description: 'Blueprint', margin: EFFECT_RADIUS });
	}

	change(canvas, width, height, place = whole_place(canvas)) {
		if (this.fx_filter == false) {
			//init glfx lib
			this.fx_filter = glfx.canvas();
		}
		var ctx = canvas.getContext("2d");
		
		//create blue layer
		var canvas2 = document.createElement('canvas');
		var ctx2 = canvas2.getContext("2d");
		canvas2.width = width;
		canvas2.height = height;
		ctx2.fillStyle = '#0e58a3';
		ctx2.fillRect(0, 0, width, height);
		
		//apply edges
		var img = ctx.getImageData(0, 0, width, height);
		var img = this.ImageFilters.Edge(img);
		ctx.putImageData(img, 0, 0);
		
		//denoise
		var texture = this.fx_filter.texture(canvas);
		this.fx_filter.draw(texture).denoise(20).update();	//effect
		canvas = this.fx_filter;
		
		//Brightness
		var img = ctx.getImageData(0, 0, width, height);
		var img = this.ImageFilters.BrightnessContrastPhotoshop(img, 80, 0);
		ctx.putImageData(img, 0, 0);

		//merge
		ctx2.globalCompositeOperation = "screen";
		ctx2.filter = 'grayscale(1)';
		ctx2.drawImage(canvas, 0, 0);
		ctx2.globalCompositeOperation = "source-over";
		ctx2.filter = 'none';

		//draw lines
		ctx2.translate(-place.x, -place.y);
		this.draw_grid(ctx2, 20, place.width, place.height);
		ctx2.setTransform(1, 0, 0, 1, 0, 0);
		
		return canvas2;
	}
	
	/**
	 * draw grid
	 * 
	 * @param {CanvasContext} ctx
	 * @param {Int} size
	 * @param {Int} width size of whole layer
	 * @param {Int} height
	 */
	draw_grid(ctx, size, width, height) {
		if (this.grid == false)
			return;

		var color_main = 'rgba(255, 255, 255, 0.5)';
		var color_small = 'rgba(255, 255, 255, 0.1)';

		//size
		if (size != undefined && size != undefined)
			this.grid_size = [size, size];
		else {
			size = this.grid_size[0];
			size = this.grid_size[1];
		}
		size = parseInt(size);
		size = parseInt(size);
		ctx.lineWidth = 1;
		ctx.beginPath();
		if (size < 2)
			size = 2;
		if (size < 2)
			size = 2;
		for (var i = size; i < width; i = i + size) {
			if (size == 0)
				break;
			if (i % (size * 5) == 0) {
				//main lines
				ctx.strokeStyle = color_main;
			}
			else {
				//small lines
				ctx.strokeStyle = color_small;
			}
			ctx.beginPath();
			ctx.moveTo(0.5 + i, 0);
			ctx.lineTo(0.5 + i, height);
			ctx.stroke();
		}
		for (var i = size; i < height; i = i + size) {
			if (size == 0)
				break;
			if (i % (size * 5) == 0) {
				//main lines
				ctx.strokeStyle = color_main;
			}
			else {
				//small lines
				ctx.strokeStyle = color_small;
			}
			ctx.beginPath();
			ctx.moveTo(0, 0.5 + i);
			ctx.lineTo(width, 0.5 + i);
			ctx.stroke();
		}
	}

	demo(canvas_id, canvas_thumb){
		var canvas = document.getElementById(canvas_id);
		var ctx = canvas.getContext("2d");
		ctx.drawImage(canvas_thumb, 0, 0);

		//now update
		var data = this.change(canvas, canvas_thumb.width, canvas_thumb.height);
		ctx.drawImage(data, 0, 0);
	}
}

export default Effects_blueprint_class;