/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import config from './../config.js';
import Base_layers_class from './base-layers.js';
import Base_gui_class from './base-gui.js';
import Helper_class from './../libs/helpers.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';
import app from '../app.js';

var instance = null;

/**
 * Undo state class. Supports multiple levels undo.
 */
class Base_state_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.Base_gui = new Base_gui_class();
		this.Helper = new Helper_class();
		this.layers_archive = [];
		this.levels = 3;
		this.levels_optimal = 3;
		this.enabled = true;
		this.action_history = [];
		this.action_history_index = 0;
		this.action_history_max = 50;
		this.queue = null; // running undo, redo or go_to()
		this.running_actions = 0; // actions that are changing document now
		this.group = null; // finished actions that will be one history step, see run_as_one_step()
	}

	/**
	 * history was changed: updates what is shown to user
	 */
	on_history_change() {
		app.DocumentFile.update_title();
		app.GUI.GUI_history.update();
		app.Autosave.schedule();
		app.Recorder.on_history_change();
	}

	/**
	 * Undo and redo are asynchronous, next one starts only when previous one is finished. If nothing is running, it starts immediately.
	 *
	 * @param {function} callback returns promise
	 * @returns {Promise}
	 */
	run_queued(callback) {
		if (this.group != null) {
			// Actions of group are not in history yet
			return Promise.resolve();
		}
		const result = this.queue == null ? callback() : this.queue.then(callback);
		const queue = result.catch(() => {}).then(() => {
			if (this.queue === queue) {
				this.queue = null;
			}
		});
		this.queue = queue;
		return result;
	}

	/**
	 * runs action and adds it to history
	 *
	 * @param {object} action
	 * @param {object} options
	 * @param {string|string[]} options.merge_with_history merge into last history step if it has this id
	 * @param {boolean} options.ignore_locks change also locked layers: for changes of whole document (image size,
	 *     crop, flatten), not of chosen layers
	 * @returns {Promise<object>} {status: 'completed', action: history step} or {status: 'aborted', reason: Error}
	 */
	async do_action(action, options = {}) {
		if (!options.ignore_locks && typeof action.get_changed_layer_ids == 'function'
			&& app.Layers.warn_if_locked(action.get_changed_layer_ids())) {
			//no-translate BEGIN
			return { status: 'aborted', reason: new Error('Aborted - layer is locked') };
			//no-translate END
		}
		this.running_actions++;
		try {
			await action.do();
		} catch (error) {
			// Action aborted. This is usually expected behavior as actions throw errors if they shouldn't run.
			return { status: 'aborted', reason: error };
		} finally {
			this.running_actions--;
		}
		if (this.group != null) {
			this.group.push(action);
			return { status: 'completed', action: action };
		}
		action = await this.add_to_history(action, options);
		return { status: 'completed', action: action };
	}

	/**
	 * all actions that are done by callback become one history step
	 *
	 * @param {string} id
	 * @param {string} name
	 * @param {function} callback returns promise
	 * @returns {Promise} result of callback
	 */
	async run_as_one_step(id, name, callback) {
		this.group = [];
		try {
			return await callback();
		} finally {
			const actions = this.group;
			this.group = null;
			if (actions.length > 0) {
				const bundle = new app.Actions.Bundle_action(id, name, actions);
				bundle.is_done = true;
				for (let action of actions) {
					bundle.memory_estimate += action.memory_estimate;
					bundle.database_estimate += action.database_estimate;
				}
				await this.add_to_history(bundle);
			}
		}
	}

	/**
	 * @param {object} action already done
	 * @param {object} options see do_action()
	 * @returns {Promise<object>} history step: action, or bundle if it was merged
	 */
	async add_to_history(action, options = {}) {
		let error_during_free = false;
		// Remove all redo actions from history
		if (this.action_history_index < this.action_history.length) {
			const freed_actions = this.action_history.slice(this.action_history_index, this.action_history.length).reverse();
			this.action_history = this.action_history.slice(0, this.action_history_index);
			for (let freed_action of freed_actions) {
				try {
					await freed_action.free();
				} catch (error) {
					error_during_free = true;
				}
			}
		}
		// Add the new action to history
		const last_action = this.action_history[this.action_history.length - 1];
		let merge_ids = options.merge_with_history;
		if (typeof merge_ids === 'string') {
			merge_ids = [merge_ids];
		}
		if (merge_ids && last_action && merge_ids.includes(last_action.action_id)
			&& this.action_history_index == this.action_history.length) {
			action = new app.Actions.Bundle_action(
				last_action.action_id,
				last_action.action_description,
				[last_action, action]
			);
			this.action_history[this.action_history.length - 1] = action;
		} else {
			//also if merge was asked but last action is different: action must not be lost from history
			this.action_history.push(action);
			if (this.action_history.length > this.action_history_max) {
				let action_to_free = this.action_history.shift();
				try {
					await action_to_free.free();
				} catch (error) {
					error_during_free = true;
				}
			} else {
				this.action_history_index++;
			}
		}

		// Chrome arbitrary method to determine memory usage, but most people use Chrome so...
		if (window.performance && window.performance.memory) {
			if (window.performance.memory.usedJSHeapSize > window.performance.memory.jsHeapSizeLimit * 0.8) {
				this.free(window.performance.memory.jsHeapSizeLimit * 0.2);
			}
		}

		if (error_during_free) {
			alertify.error('A problem occurred while removing undo history. It\'s suggested you save your work and refresh the page in order to free up memory.');
		}
		this.on_history_change();
		app.Recorder.on_action(action);
		return action;
	}

	can_redo() {
		return this.action_history_index < this.action_history.length;
	}

	can_undo() {
		return this.action_history_index > 0;
	}

	async redo_action() {
		return this.run_queued(() => this.redo_step());
	}

	async undo_action() {
		return this.run_queued(() => this.undo_step());
	}

	async redo_step() {
		if (this.can_redo()) {
			const action = this.action_history[this.action_history_index];
			await action.do();
			this.action_history_index++;
			this.on_history_change();
		} else {
			alertify.success('There\'s nothing to redo', 3);
		}
	}

	async undo_step() {
		if (this.can_undo()) {
			this.action_history_index--;
			await this.action_history[this.action_history_index].undo();
			this.on_history_change();
		} else {
			alertify.success('There\'s nothing to undo', 3);
		}
	}

	/**
	 * undo or redo until there are this many done steps
	 *
	 * @param {int} index 0 - undo everything
	 */
	async go_to(index) {
		return this.run_queued(async () => {
			while (this.action_history_index > index && this.can_undo()) {
				await this.undo_step();
			}
			while (this.action_history_index < index && this.can_redo()) {
				await this.redo_step();
			}
		});
	}

	async scrap_last_action() {
		return this.run_queued(async () => {
			if (this.can_undo()) {
				await this.undo_step();
				this.action_history.pop();
				this.on_history_change();
			}
		});
	}

	// Frees history actions up to the specified memory & database size. Starts with undo history, then moves to redo history.
	async free(memory_size = 0, database_size = 0) {
		let total_memory_freed = 0;
		let total_database_freed = 0;
		let has_error = false;
		let free_complete = false;
		while (this.action_history_index > 0) {
			let action = this.action_history.shift();
			this.action_history_index--;
			total_memory_freed += action.memory_estimate;
			total_database_freed += action.database_estimate;
			try {
				await action.free();
			} catch (error) {
				has_error = true;
			}
			if (total_memory_freed >= memory_size && total_database_freed >= database_size) {
				free_complete = true;
				break;
			}
		}
		if (!free_complete) {
			for (let i = this.action_history.length - 1; i >= 0; i--) {
				let action = this.action_history.pop();
				total_memory_freed += action.memory_estimate;
				total_database_freed += action.database_estimate;
				try {
					await action.free();
				} catch (error) {
					has_error = true;
				}
				if (total_memory_freed >= memory_size && total_database_freed >= database_size) {
					free_complete = true;
					break;
				}
			}
		}
		if (has_error) {
			alertify.error('A problem occurred while removing undo history. It\'s suggested you save your work and refresh the page in order to free up memory.');
		}
		return {
			total_memory_freed,
			total_database_freed
		}
	}

	save() {
		const message = 'window.State.save() is removed. Use State.do_action() to manage undo history instead.';
		console.warn(message);
		alertify.error(message);
	}

	/**
	 * supports multiple levels undo system
	 */
	undo() {
		this.undo_action();
	}

	/**
	 * supports multiple levels redo system
	 */
	redo() {
		this.redo_action();
	}

}

export default Base_state_class;
