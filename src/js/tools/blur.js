import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import ImageFilters from './../libs/imagefilters.js';
import { apply_filter_dab } from './../libs/retouch.js';

/**
 * Blur: repeated strokes make it stronger.
 */
class Blur_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'blur', 'Blur Tool');
		this.spacing = 0.25;
		this.expand_layer = true; //layer grows when pixels are moved over its edge
	}

	init_stroke(e, stroke) {
		//radius in pixels of layer
		stroke.radius = Math.min(150, Math.max(1, Math.round(stroke.params.strength)));
		stroke.margin = stroke.radius * 2;
	}

	paint(pixels, rect, dabs, stroke) {
		var filter = (image_data) => ImageFilters.StackBlur(image_data, stroke.radius);
		for (var dab of dabs) {
			apply_filter_dab(pixels, rect, dab, stroke.params.hardness / 100, stroke.margin, filter, true);
		}
	}

}

export default Blur_class;
