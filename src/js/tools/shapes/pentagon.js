import Base_shape_class from './../../core/base-shape.js';

class Pentagon_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'pentagon', 1.051, [
			[100.40599536364314, 38.90073974812779],
			[81.15261837150108, 98.1565411518722],
			[18.84738162849893, 98.1565411518722],
			[-0.40599536364314304, 38.90073974812779],
			[49.99999999999999, 2.2786404499999975],
			[100.40599536364314, 38.900739748127776],
			[100.40599536364314, 38.90073974812779],
		]);
	}

	draw(ctx, x, y, width, height) {
		//regular shape is lower than its box
		ctx.scale(1, this.best_ratio);
		this.draw_coords(ctx, x, y, width, height, this.coords);
	}

}

export default Pentagon_class;
