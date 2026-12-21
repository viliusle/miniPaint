import Base_shape_class from './../../core/base-shape.js';

class Plus_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'plus', 1, [
			[35, 0],
			[65, 0],
			[65, 35],
			[100, 35],
			[100, 65],
			[65, 65],
			[65, 100],
			[35, 100],
			[35, 65],
			[0, 65],
			[0, 35],
			[35, 35],
			[35, 0],
		]);
	}

}

export default Plus_class;
