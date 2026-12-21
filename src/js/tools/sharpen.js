import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import ImageFilters from './../libs/imagefilters.js';
import { apply_filter_dab } from './../libs/retouch.js';

/**
 * Sharpen: repeated strokes make it stronger.
 */
class Sharpen_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'sharpen', 'Sharpen Tool');
		this.spacing = 0.25;
	}

	init_stroke(e, stroke) {
		stroke.margin = 2;
	}

	paint(pixels, rect, dabs, stroke) {
		//about 4 dabs cover each pixel of the stroke
		var power = stroke.params.strength / 100 / 2;
		var filter = (image_data) => ImageFilters.Sharpen(image_data, power);
		for (var dab of dabs) {
			apply_filter_dab(pixels, rect, dab, stroke.params.hardness / 100, stroke.margin, filter, false);
		}
	}

}

export default Sharpen_class;
