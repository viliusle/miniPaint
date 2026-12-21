import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_clarendon_class extends Photo_filter_class {

	constructor() {
		super('Clarendon', {
			blend: 'overlay',
			color: 'rgba(127, 187, 227, 0.2)',
			below: true,
			filter: 'contrast(1.2) saturate(1.35)',
		});
	}

	clarendon() {
		return this.start();
	}

}

export default Effects_clarendon_class;
