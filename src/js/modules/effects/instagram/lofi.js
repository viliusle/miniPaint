import Photo_filter_class from '../abstract/photo_filter.js';

class Effects_lofi_class extends Photo_filter_class {

	constructor() {
		super('Lo-fi', {
			blend: 'multiply',
			color: ({ width, height }) => ({
				from: Math.min(width, height) * 0.7,
				to: Math.min(width, height) * 1.5,
				colors: ['rgba(0,0,0,0)', '#222222'],
			}),
			filter: 'saturate(1.1) contrast(1.5)',
		});
	}

	lofi() {
		return this.start();
	}

}

export default Effects_lofi_class;
