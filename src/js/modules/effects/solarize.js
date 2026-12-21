import { Filter_effect_class } from './abstract/effect.js';

class Effects_solarize_class extends Filter_effect_class {

	constructor() {
		super('Solarize', 'Solarize');
	}

	solarize() {
		return this.start();
	}

}

export default Effects_solarize_class;
