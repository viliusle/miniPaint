import { Filter_effect_class } from './abstract/effect.js';

class Effects_edge_class extends Filter_effect_class {

	constructor() {
		super('Edge', 'Edge');
	}

	edge() {
		return this.start();
	}

}

export default Effects_edge_class;
