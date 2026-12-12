import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_gingham_class extends Photo_filter_class {

	constructor() {
		super('Gingham', {
			blend: 'soft-light',
			color: '#e6e6fa',
			filter: 'brightness(1.05) hue-rotate(-10deg)',
		});
	}

	gingham() {
		return this.start();
	}

}

export default Effects_gingham_class;
