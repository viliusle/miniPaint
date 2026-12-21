import Base_pixel_brush_class from './../core/base-pixel-brush.js';
import { Liquify } from './../libs/liquify.js';

//change of one brush mark at 100% strength
const MAX_STRENGTH = 0.15;
//while mouse does not move, brush mark is repeated
const HOLD_INTERVAL = 40; //ms

/**
 * Bulge makes painted area bigger, pinch makes it smaller. Alt switches between them for one stroke. Effect grows while
 * button is held.
 */
class BulgePinch_class extends Base_pixel_brush_class {

	constructor(ctx) {
		super(ctx, 'bulge_pinch', 'Bulge/Pinch Tool');
		//offsets are collected in liquify, image is always drawn from original pixels
		this.accumulate = false;
		this.hold_timer = null;
		this.expand_layer = true; //layer grows when pixels are moved over its edge
	}

	init_stroke(e, stroke) {
		var params = stroke.params;
		var is_pinch = (params.mode.value == 'Pinch') != (e.altKey === true);
		stroke.strength = params.strength / 100 * MAX_STRENGTH * (is_pinch ? -1 : 1);
		stroke.liquify = new Liquify(stroke.width, stroke.height);
		//offsets are interpolated between nodes, so change is a bit wider than brush
		stroke.margin = stroke.liquify.step + 1;
		stroke.change_margin = stroke.margin;
		stroke.last_dab = null;
		stroke.has_moved = false;

		clearInterval(this.hold_timer);
		this.hold_timer = setInterval(() => this.hold(stroke), HOLD_INTERVAL);
	}

	stroke_end(e, input) {
		clearInterval(this.hold_timer);
		this.hold_timer = null;
		super.stroke_end(e, input);
	}

	hold(stroke) {
		if (this.stroke !== stroke) {
			clearInterval(this.hold_timer);
			return;
		}
		if (!stroke.has_moved && stroke.last_dab != null) {
			this.draw_dabs([Object.assign({}, stroke.last_dab)]);
		}
		stroke.has_moved = false;
	}

	on_expand(dx, dy, stroke) {
		stroke.liquify = stroke.liquify.grow(stroke.width, stroke.height, dx, dy);
		stroke.margin = stroke.liquify.step + 1;
		stroke.change_margin = stroke.margin;
		if (stroke.last_dab != null) {
			stroke.last_dab.x += dx;
			stroke.last_dab.y += dy;
		}
	}

	paint(pixels, rect, dabs, stroke) {
		for (var dab of dabs) {
			stroke.liquify.add_dab(dab, stroke.strength);
		}
		stroke.last_dab = Object.assign({}, dabs[dabs.length - 1]);
		stroke.has_moved = true;

		var source_rect = stroke.liquify.get_source_rect(rect);
		var source = stroke.pixels_ctx.getImageData(source_rect.x, source_rect.y, source_rect.width, source_rect.height);
		stroke.liquify.render(pixels, rect, source.data, source_rect);
	}

}

export default BulgePinch_class;
