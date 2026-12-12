import { Filter_effect_class } from './abstract/effect.js';

class Effects_emboss_class extends Filter_effect_class {

	constructor() {
		super('Emboss', 'Emboss');
	}

	emboss() {
		return this.start();
	}

}

export default Effects_emboss_class;
