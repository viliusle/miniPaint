import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_xpro2_class extends Photo_filter_class {

	constructor() {
		super('X-Pro II', {
			blend: 'color-burn',
			color: ({ width, height }) => ({
				from: Math.min(width, height) * 0.4,
				to: Math.min(width, height) * 1.1,
				colors: ['#e6e7e0', 'rgba(43, 42, 161, 0.6)'],
			}),
			filter: 'sepia(0.3)',
		});
	}

	xpro2() {
		return this.start();
	}

}

export default Effects_xpro2_class;
