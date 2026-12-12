import Base_shape_class from './../../core/base-shape.js';

class Triangle_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'triangle', 2 / Math.sqrt(3), [
			[50, 0],
			[100, 100],
			[0, 100],
			[50, 0],
		]);
	}

}

export default Triangle_class;
