import Base_shape_class from './../../core/base-shape.js';

class Parallelogram_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'parallelogram', 2, [
			[25, 0],
			[100, 0],
			[75, 100],
			[0, 100],
			[25, 0],
		]);
	}

}

export default Parallelogram_class;
