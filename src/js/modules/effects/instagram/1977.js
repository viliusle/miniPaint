import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_1977_class extends Photo_filter_class {

	constructor() {
		super('1977', {
			blend: 'screen',
			color: 'rgba(243, 106, 188, 0.3)',
			filter: 'contrast(1.1) brightness(1.1) saturate(1.3)',
		});
	}

	1977() {
		return this.start();
	}

}

export default Effects_1977_class;
