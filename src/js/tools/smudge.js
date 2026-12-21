import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import { Smudge } from './../libs/retouch.js';

/**
 * Smudge: moves colors along the stroke, like finger on wet paint.
 */
class Smudge_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'smudge', 'Smudge Tool');
		this.spacing = 0.05;
		this.expand_layer = true; //layer grows when pixels are moved over its edge
	}

	init_stroke(e, stroke) {
		stroke.smudge = new Smudge(stroke.max_rx, stroke.max_ry, stroke.params.hardness / 100, 0);
	}

	paint(pixels, rect, dabs, stroke) {
		for (var dab of dabs) {
			//"strength" of color is left after each 5% of brush size, so trail has the same shape for any size. Brush also
			//takes color that it just painted, so trail is much longer: at 50% color fades to half after about 0.7 of
			//brush size.
			dab.keep = Math.pow(stroke.params.strength / 100, dab.distance / (Math.max(1, dab.size) * this.spacing));
			stroke.smudge.apply(pixels, rect, dab);
		}
	}

}

export default Smudge_class;
