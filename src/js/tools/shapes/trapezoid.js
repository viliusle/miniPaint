import Base_shape_class from './../../core/base-shape.js';

class Trapezoid_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'trapezoid', 2, [
			[20, 0],
			[80, 0],
			[100, 100],
			[0, 100],
			[20, 0],
		]);
	}

}

export default Trapezoid_class;
