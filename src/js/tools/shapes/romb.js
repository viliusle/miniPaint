import Base_shape_class from './../../core/base-shape.js';

class Romb_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'romb', 0.8, [
			[50, 0],
			[100, 50],
			[50, 100],
			[0, 50],
			[50, 0],
		]);
		this.demo_fit = true;
	}

}

export default Romb_class;
