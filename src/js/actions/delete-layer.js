import config from '../config.js';
import app from './../app.js';
import { Base_action } from './base.js';

export class Delete_layer_action extends Base_action {
	/**
	 * removes layer. Group is removed with all its layers.
	 *
	 * @param {int} id
	 * @param {boolean} force - Force to delete first layer?
	 */
	constructor(layer_id, force) {
		super('delete_layer', 'Delete Layer');
		this.layer_id = parseInt(layer_id);
		this.force = force || false;
		this.insert_layer_action = null;
		this.select_layer_action = null;
		this.deleted_layers = null; // {index, layer}, in order they were removed
	}

	get_changed_layer_ids() {
		const target = config.layers.find((layer) => layer.id == this.layer_id);
		if (target == null) {
			return [];
		}
		return [target, ...app.Layers.get_group_layers(target)].map((layer) => layer.id);
	}

	async do() {
		super.do();
		const id = this.layer_id;
		const force = this.force;

		// Determine if there is a layer to delete, abort if not
		const target = config.layers.find((layer) => layer.id == id);
		if (target == null) {
			throw new Error('Aborted - Layer to delete not found');
		}
		const layers = [target, ...app.Layers.get_group_layers(target)];

		if (config.layers.length == layers.length && (force == undefined || force == false)) {
			// Nothing else is left
			if (target.type == null) {
				//STOP
				throw new Error('Aborted - Will not delete last layer');
			}
			else {
				// Delete it, but before that - create new empty layer
				this.insert_layer_action = new app.Actions.Insert_layer_action({ parent_id: 0 }, false);
				await this.insert_layer_action.do();
			}
		}

		if (config.layers.length > layers.length && layers.includes(config.layer)) {
			// Select next or previous layer
			try {
				const select_action = new app.Actions.Select_next_layer_action(id);
				await select_action.do();
				this.select_layer_action = select_action;
			} catch (error) {
				const select_action = new app.Actions.Select_previous_layer_action(id);
				await select_action.do();
				this.select_layer_action = select_action;
			}
		}

		// Remove layers from list
		this.deleted_layers = [];
		this.memory_estimate = 0;
		for (let layer of layers) {
			const index = config.layers.indexOf(layer);
			config.layers.splice(index, 1);
			this.deleted_layers.push({ index, layer });

			// Estimate memory
			if (layer.link && layer.link.width) {
				this.memory_estimate += layer.link.width * layer.link.height * 4;
			}
		}

		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	async undo() {
		super.undo();
		if (this.deleted_layers) {
			for (let { index, layer } of this.deleted_layers.reverse()) {
				config.layers.splice(index, 0, layer);
			}
			this.deleted_layers = null;
		}
		if (this.select_layer_action) {
			await this.select_layer_action.undo();
			this.select_layer_action.free();
			this.select_layer_action = null;
		}
		if (this.insert_layer_action) {
			await this.insert_layer_action.undo();
			this.insert_layer_action.free();
			this.insert_layer_action = null;
		}

		// Estimate memory
		this.memory_estimate = 0;

		app.Layers.render();
		app.GUI.GUI_layers.render_layers();
	}

	free() {
		for (let { layer } of this.deleted_layers || []) {
			delete layer.link;
			delete layer.data;
		}
		if (this.insert_layer_action) {
			this.insert_layer_action.free();
			this.insert_layer_action = null;
		}
		if (this.select_layer_action) {
			this.select_layer_action.free();
			this.select_layer_action = null;
		}
		this.deleted_layers = null;
	}
}