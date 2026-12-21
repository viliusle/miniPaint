import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_aden_class extends Photo_filter_class {

	constructor() {
		super('Aden', {
			blend: 'darken',
			color: 'rgba(66, 10, 14, 0.2)',
			below: true,
			filter: 'hue-rotate(-20deg) contrast(0.9) saturate(0.85) brightness(1.2)',
		});
	}

	aden() {
		return this.start();
	}

}

export default Effects_aden_class;
