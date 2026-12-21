import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_toaster_class extends Photo_filter_class {

	constructor() {
		super('Toaster', {
			blend: 'screen',
			color: ({ width }) => ({ from: 0, to: width * 0.6, colors: ['#804e0f', '#3b003b'] }),
			filter: 'contrast(1.5) brightness(0.9)',
		});
	}

	toaster() {
		return this.start();
	}

}

export default Effects_toaster_class;
