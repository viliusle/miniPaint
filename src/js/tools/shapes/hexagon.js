import Base_shape_class from './../../core/base-shape.js';

class Hexagon_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'hexagon', 1.1547005, [
			[75, 6.698729810778069],
			[100, 50],
			[75, 93.30127018922192],
			[24.99999999999999, 93.30127018922192],
			[0, 50.00000000000001],
			[24.99999999999998, 6.698729810778076],
			[75, 6.698729810778069],
			[75, 6.698729810778069],
		]);
	}

	draw(ctx, x, y, width, height) {
		//regular shape is lower than its box
		ctx.scale(1, this.best_ratio);
		this.draw_coords(ctx, x, y, width, height, this.coords);
	}

}

export default Hexagon_class;
