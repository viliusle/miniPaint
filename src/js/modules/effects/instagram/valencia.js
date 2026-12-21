import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_valencia_class extends Photo_filter_class {

	constructor() {
		super('Valencia', {
			blend: 'exclusion',
			color: 'rgba(58, 3, 57, 0.5)',
			filter: 'contrast(1.08) brightness(1.08) sepia(0.08)',
		});
	}

	valencia() {
		return this.start();
	}

}

export default Effects_valencia_class;
