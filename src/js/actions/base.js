
export class Base_action {
	constructor(action_id, action_description) {
		this.action_id = action_id;
		this.action_description = action_description;
		this.is_done = false;
		this.memory_estimate = 0; // Estimate of how much memory will be freed when the free() method is called (in bytes)
		this.database_estimate = 0; // Estimate of how much database space will be freed when the free() method is called (in bytes)
	}
	do() {
		this.is_done = true;
	}
	undo() {
		this.is_done = false;
	}
	/**
	 * ids of layers that action changes, State.do_action() refuses it if one of them is locked (Layers.is_locked())
	 *
	 * @returns {int[]}
	 */
	get_changed_layer_ids() {
		return [];
	}
	/**
	 * true if action removes all layers (new document): later actions of bundle change new layers, not locked ones
	 */
	replaces_layers() {
		return false;
	}
	free() {
		// Override if need to run tasks to free memory when action is discarded from history
	}
}