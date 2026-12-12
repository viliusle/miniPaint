import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import { Smudge } from './../libs/retouch.js';

/**
 * Smudge: moves colors along the stroke, like finger on wet paint.
 */
class Smudge_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'smudge', 'Smudge Tool');
		this.spacing = 0.05;
	}

	start_stroke(e, stroke) {
		var params = stroke.params;
		//"strength" of color is left after each 5% of brush size, so trail has the same shape for any size. Brush also takes
		//color that it just painted, so trail is much longer: at 50% color fades to half after about 0.7 of brush size.
		var keep = Math.pow(params.strength / 100, stroke.spacing / (Math.max(1, params.size) * this.spacing));
		stroke.smudge = new Smudge(stroke.rx, stroke.ry, params.hardness / 100, keep);
	}

	paint(pixels, rect, dabs, stroke) {
		for (var dab of dabs) {
			stroke.smudge.apply(pixels, rect, dab);
		}
	}

}

export default Smudge_class;
