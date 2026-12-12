import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import { add_coverage, apply_table, get_dodge_burn_table } from './../libs/retouch.js';

/**
 * Dodge makes painted area lighter, burn makes it darker. Alt switches between them for one stroke.
 */
class Dodge_burn_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'dodge_burn', 'Dodge/Burn Tool');
		this.accumulate = false;
	}

	start_stroke(e, stroke) {
		var params = stroke.params;
		var is_burn = (params.mode.value == 'Burn') != (e.altKey === true);
		stroke.table = get_dodge_burn_table(params.range.value, params.exposure / 100 * (is_burn ? -1 : 1));
		stroke.coverage = new Uint8Array(stroke.width * stroke.height);
	}

	paint(pixels, rect, dabs, stroke) {
		for (var dab of dabs) {
			add_coverage(stroke.coverage, stroke.width, stroke.height, dab, stroke.params.hardness / 100);
		}
		apply_table(pixels, rect, stroke.table, stroke.coverage, stroke.width);
	}

}

export default Dodge_burn_class;
