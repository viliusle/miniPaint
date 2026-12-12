import Base_shape_class from './../../core/base-shape.js';

class Right_Triangle_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'right_triangle', 1, [
			[0, 0],
			[100, 100],
			[0, 100],
			[0, 0],
		]);
	}

}

export default Right_Triangle_class;
