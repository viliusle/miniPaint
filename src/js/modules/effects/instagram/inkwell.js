import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_inkwell_class extends Photo_filter_class {

	constructor() {
		super('Inkwell', {
			filter: 'sepia(0.3) contrast(1.1) brightness(1.1) grayscale(1)',
		});
	}

	inkwell() {
		return this.start();
	}

}

export default Effects_inkwell_class;
