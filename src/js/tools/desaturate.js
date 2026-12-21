import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import { add_coverage, apply_gray } from './../libs/retouch.js';

/**
 * Removes colors.
 */
class Desaturate_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'desaturate', 'Desaturate Tool');
		this.accumulate = false;
	}

	init_stroke(e, stroke) {
		stroke.coverage = new Uint8Array(stroke.width * stroke.height);
	}

	paint(pixels, rect, dabs, stroke) {
		for (var dab of dabs) {
			add_coverage(stroke.coverage, stroke.width, stroke.height, dab, stroke.params.hardness / 100);
		}
		apply_gray(pixels, rect, stroke.coverage, stroke.width);
	}

}

export default Desaturate_class;
