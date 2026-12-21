import Base_shape_class from './../../core/base-shape.js';

class Callout_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'callout', 1.3, [
			[0, 0],
			[100, 0],
			[100, 60],
			[60, 60],
			[12.5, 100],
			[40, 60],
			[0, 60],
		]);
		this.demo_fit = true;
	}

}

export default Callout_class;
