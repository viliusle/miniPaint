/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import Tools_translate_class from './../modules/tools/translate.js';
import Helper_class from './../libs/helpers.js';
import { get_valid_data } from './../libs/adjustments.js';
import { ask_download } from './../libs/ai/ai.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

const STORAGE_KEY = 'actions';
const FILE_TYPE = 'miniPaint actions';
const MAX_NAME = 100;
const MAX_STEPS = 1000;
const MAX_PARAMS = 100;
const MAX_TEXT = 1000;

/**
 * Commands that can be recorded: module => methods. Command must return result of State.do_action() (also from on_finish
 * of its dialog). If dialog has own data, on_record must return it. Everything else is not recorded.
 */
const COMMANDS = {
	'edit/fill': ['fill'],
	'edit/selection': ['delete', 'select_all', 'deselect', 'reselect', 'invert', 'color_range', 'path_to_selection', 'border',
		'smooth', 'feather', 'expand', 'contract'],
	'image/remove_background': ['remove_background', 'select_subject'],
	'image/crop': ['crop'],
	'image/size': ['size'],
	'image/trim': ['trim'],
	'image/resize': ['resize'],
	'image/upscale': ['upscale'],
	'image/rotate': ['rotate', 'left', 'right'],
	'image/skew': ['skew'],
	'image/flip': ['vertical', 'horizontal'],
	'image/adjust': ['levels', 'curves'],
	'image/vibrance': ['vibrance'],
	'image/auto_adjust': ['auto_adjust', 'auto_contrast'],
	'image/decrease_colors': ['decrease_colors'],
	'layer/select': ['select'],
	'layer/new': ['new', 'new_selection'],
	'layer/duplicate': ['duplicate', 'via_copy', 'via_cut'],
	'layer/visibility': ['toggle'],
	'layer/lock': ['toggle'],
	'layer/delete': ['delete'],
	'layer/raster': ['raster'],
	'layer/move': ['up', 'down', 'top', 'bottom'],
	'layer/align': ['left', 'center', 'right', 'top', 'middle', 'bottom', 'distribute_left', 'distribute_center',
		'distribute_right', 'distribute_top', 'distribute_middle', 'distribute_bottom', 'distribute_horizontal',
		'distribute_vertical'],
	'layer/composition': ['composition'],
	'layer/clip': ['clip'],
	'layer/rename': ['rename'],
	'layer/clear': ['clear'],
	'layer/adjustment': ['brightness_contrast', 'levels', 'curves', 'exposure', 'vibrance', 'hue_saturation', 'color_balance',
		'black_white', 'channel_mixer', 'selective_color', 'gradient_map', 'color_lookup', 'edit'],
	'layer/style': ['drop_shadow', 'inner_shadow', 'outer_glow', 'inner_glow', 'bevel', 'stroke', 'color_overlay',
		'gradient_overlay', 'clear'],
	'layer/group': ['new', 'group', 'ungroup'],
	'layer/mask': ['add', 'add_hidden', 'edit', 'toggle_enabled', 'invert', 'apply', 'delete'],
	'layer/differences': ['differences'],
	'layer/merge': ['merge'],
	'layer/flatten': ['flatten'],
	'effects/common/blur': ['blur'],
	'effects/lens_blur': ['lens_blur'],
	'effects/motion_blur': ['motion_blur'],
	'effects/zoom_blur': ['zoom_blur'],
	'effects/tilt_shift': ['tilt_shift'],
	'effects/sharpen': ['sharpen'],
	'effects/unsharp_mask': ['unsharp_mask'],
	'effects/grains': ['grains'],
	'effects/denoise': ['denoise'],
	'effects/common/brightness': ['brightness'],
	'effects/common/contrast': ['contrast'],
	'effects/common/saturate': ['saturate'],
	'effects/common/hue-rotate': ['hue_rotate'],
	'effects/common/grayscale': ['grayscale'],
	'effects/common/sepia': ['sepia'],
	'effects/common/invert': ['invert'],
	'effects/black_and_white': ['black_and_white'],
	'effects/gradient_map': ['gradient_map'],
	'effects/heatmap': ['heatmap'],
	'effects/edge': ['edge'],
	'effects/emboss': ['emboss'],
	'effects/pencil': ['pencil'],
	'effects/blueprint': ['blueprint'],
	'effects/solarize': ['solarize'],
	'effects/oil': ['oil'],
	'effects/swirl': ['swirl'],
	'effects/mosaic': ['mosaic'],
	'effects/hexagonal_pixelate': ['hexagonal_pixelate'],
	'effects/dot_screen': ['dot_screen'],
	'effects/scribble': ['scribble'],
	'effects/instagram/1977': ['1977'],
	'effects/instagram/aden': ['aden'],
	'effects/instagram/clarendon': ['clarendon'],
	'effects/instagram/gingham': ['gingham'],
	'effects/instagram/inkwell': ['inkwell'],
	'effects/instagram/lofi': ['lofi'],
	'effects/instagram/toaster': ['toaster'],
	'effects/instagram/valencia': ['valencia'],
	'effects/instagram/xpro2': ['xpro2'],
	'effects/vintage': ['vintage'],
	'effects/vignette': ['vignette'],
	'tools/sprites': ['sprites'],
	'tools/content_fill': ['content_fill'],
	'tools/color_to_alpha': ['color_to_alpha'],
	'tools/replace_color': ['replace_color'],
};

//commands without dialog that depend on other settings: module has get_params()
const COMMANDS_WITH_SETTINGS = ['edit/fill.fill'];

//modules without dialog while action is playing: methods get saved values as second argument
const MODULES_WITH_PARAMS = ['edit/fill', 'image/crop', 'layer/adjustment', 'layer/select'];

//modules that save params.data: settings of adjustment, see libs/adjustments.js
const MODULES_WITH_DATA = ['image/adjust', 'layer/adjustment'];

//steps that are not menu commands, they are recorded by other code: command => name
const OTHER_STEPS = {
	'layer/select.select': 'Select Layer',
	'image/crop.crop': 'Crop',
};

//commands that need AI model from other website, see libs/ai/models.js
const COMMAND_MODELS = {
	'image/remove_background.remove_background': 'background',
	'image/remove_background.select_subject': 'background',
};

//history steps that are not changes of document
const SILENT_ACTIONS = ['activate_tool', 'set_selection'];

//user must not change the document while action is playing
const BLOCKED_EVENTS = ['keydown', 'keyup', 'paste', 'drop'];

/**
 * @param {Base_action} parent
 * @param {Base_action} action
 * @returns {boolean} true if it is the same action, or it was merged into parent
 */
function contains_action(parent, action) {
	return parent === action || (parent?.actions_to_do || []).some((child) => contains_action(child, action));
}

var instance = null;

/**
 * Recorded actions (app.Recorder): commands with values of their dialogs, that can be played again on other document.
 * Runs all commands of menu, shortcuts and search. List of actions is remembered in browser, see GUI_actions_class.
 *
 * Action: {name, steps: [{target: 'image/resize.resize', parameter: null, params: {mode: 'Lanczos', ...}}]}
 *
 * Played step runs the same module code. Its dialog is not shown, on_finish gets saved values, see prepare_dialog(). Values
 * that depend on settings or size of image are converted by on_record and on_play of dialog.
 *
 * Not to be confused with history actions (js/actions/): they have pixels and ids of layers of one document.
 */
class Base_actions_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Tools_translate = new Tools_translate_class();
		this.Helper = new Helper_class();
		this.actions = [];
		this.recording = null; //{action, steps}: steps also have history action, and done: false if it is undone
		this.command = null; //recorded command, while its method is called
		this.running = new Set(); //recorded commands that are changing the document
		this.unclaimed = []; //{action, params} history actions that do not belong to finished commands
		this.notice = null;
		this.playing = false;
		this.replay = null; //played step, while its method is called
		this.last_error = null;
		this.step_errors = []; //[{index, message}] steps of last played action that failed, or showed an error

		this.watch_errors();
		window.addEventListener('storage', (event) => {
			if (event.key == STORAGE_KEY && !this.is_recording() && !this.playing) {
				//changed in other tab
				this.load();
				this.update_gui();
			}
		});
	}

	/**
	 * modules only show errors, they do not return them
	 */
	watch_errors() {
		var show_error = alertify.error;
		alertify.error = (text, ...args) => {
			this.last_error = text;
			return show_error.call(alertify, text, ...args);
		};
	}

	is_recording() {
		return this.recording != null;
	}

	is_playing() {
		return this.playing;
	}

	//commands

	/**
	 * @returns {string[]} targets of commands that can be recorded
	 */
	get_commands() {
		return Object.keys(COMMANDS).flatMap((module) => COMMANDS[module].map((method) => module + '.' + method));
	}

	is_recordable(target) {
		var [module, method] = target.split('.');
		return Object.hasOwn(COMMANDS, module) && COMMANDS[module].includes(method);
	}

	/**
	 * runs command of menu, and records it if recording is started
	 *
	 * @param {string} target "module.method"
	 * @param {*} parameter
	 */
	async run_command(target, parameter = null) {
		var [module, method] = target.split('.');
		var object = app.GUI.modules[module];
		if (object == undefined) {
			alertify.error('Modules class not found: ' + module);
			return;
		}
		if (object[method] == undefined) {
			alertify.error('Module function not found. ' + module + '.' + method);
			return;
		}
		if (this.playing) {
			return;
		}
		var pending = module.startsWith('view/') ? null : app.GUI.finish_tool_changes();
		if (pending != null) {
			await pending;
		}
		if (this.is_recording() && this.is_recordable(target)) {
			this.record_command(object, method, target, parameter);
		}
		else {
			object[method](parameter);
		}
	}

	/**
	 * called by every dialog before it is shown
	 *
	 * @param {object} config settings of dialog
	 * @returns {object|null} settings to use, null if dialog must not be shown: values of played step were used
	 */
	prepare_dialog(config) {
		if (this.replay != null) {
			var replay = this.replay;
			var saved = this.restore_params(replay.step.params);
			var params = this.get_dialog_params(config.params || [], config.on_play ? config.on_play(saved) : saved);
			replay.has_dialog = true;
			replay.result = config.on_finish(params);
			return null;
		}
		if (this.command != null) {
			var command = this.command;
			command.has_dialog = true;
			return {
				...config,
				on_finish: (params) => {
					if (this.recording !== command.recording) {
						return config.on_finish(params);
					}
					command.params = this.clean_params(config.on_record ? config.on_record(params) : params);
					return this.run_recorded(command, () => config.on_finish(params));
				},
			};
		}
		return config;
	}

	/**
	 * For commands that show dialog later, not immediately when they are called: dialog will still belong to the command.
	 * If command already changed the document, dialog must merge its change into the same history step.
	 *
	 * @param {function} callback shows dialog
	 * @returns {function}
	 */
	keep_command(callback) {
		var command = this.command;
		return (...args) => {
			this.command = command;
			try {
				return callback(...args);
			}
			finally {
				this.command = null;
			}
		};
	}

	//recording

	record() {
		if (this.is_recording() || this.playing) {
			return;
		}
		var action = { name: this.get_new_name(), steps: [] };
		this.actions.push(action);
		this.recording = { action: action, steps: [] };
		this.unclaimed = [];
		app.GUI.GUI_actions.select(action);
		app.GUI.GUI_panels.show('actions');
		this.update_gui();
	}

	async stop() {
		var recording = this.recording;
		//effects can be still running
		while (this.running.size > 0) {
			await Promise.allSettled([...this.running].map((command) => command.promise));
		}
		if (recording == null || this.recording !== recording) {
			return;
		}
		this.recording = null;
		this.unclaimed = [];
		if (recording.action.steps.length == 0) {
			this.actions = this.actions.filter((action) => action !== recording.action);
			alertify.message('Nothing was recorded.');
		}
		this.save();
		this.update_gui();
	}

	record_command(object, method, target, parameter) {
		var params = COMMANDS_WITH_SETTINGS.includes(target) ? this.clean_params(object.get_params()) : null;
		var command = this.create_command(target, parameter, params);
		this.run_recorded(command, () => {
			this.command = command;
			try {
				return object[method](parameter);
			}
			finally {
				this.command = null;
			}
		});
	}

	create_command(target, parameter, params) {
		return {
			recording: this.recording,
			target: target,
			parameter: parameter,
			params: params,
			has_dialog: false,
			promise: null,
			step: null, //recorded step
		};
	}

	/**
	 * records change that is not made by menu command
	 *
	 * @param {string} target command that repeats it, one of OTHER_STEPS
	 * @param {object} params
	 * @param {function} callback makes the change, returns result of State.do_action()
	 * @returns {*} result of callback
	 */
	record_change(target, params, callback) {
		if (!this.is_recording()) {
			return callback();
		}
		return this.run_recorded(this.create_command(target, null, this.clean_params(params)), callback);
	}

	/**
	 * adds step to recorded action, if command changed something
	 *
	 * @param {object} command
	 * @param {function} callback returns result of State.do_action()
	 */
	run_recorded(command, callback) {
		var end = () => {
			this.running.delete(command);
			this.check_unclaimed();
		};
		this.running.add(command);
		try {
			var result = callback();
		}
		catch (error) {
			end();
			throw error;
		}
		//errors are not caught, they are errors of command
		command.promise = Promise.resolve(result).then((result) => {
			if (result?.status == 'completed') {
				this.add_step(command, result.action);
			}
		}).finally(end);
		return result;
	}

	/**
	 * @param {object} command
	 * @param {Base_action} [action] history action, not all commands have it
	 */
	add_step(command, action = null) {
		if (this.recording == null || this.recording !== command.recording) {
			return;
		}
		if (command.step != null) {
			//dialog of command that already has a step, see keep_command(). If its change was not merged into that step,
			//something else was done before it, so it stays not recorded.
			if (contains_action(action, command.step.action)) {
				command.step.params = command.params;
				command.step.action = action;
				this.update_recorded();
			}
			return;
		}
		command.step = {
			target: command.target,
			parameter: command.parameter,
			params: command.params,
			action: action,
			done: true,
		};
		this.recording.steps.push(command.step);
		this.update_recorded();
	}

	/**
	 * Selected layers, as params of step. Layers have other ids and names in other documents, so their places are used:
	 * 0 is the lowest layer, layers of groups are counted too.
	 *
	 * @returns {{position: int, selected: string}} selected: places of other selected layers, separated by comma
	 */
	get_selected_params() {
		var layers = app.Layers.get_sorted_layers().reverse();
		var [position, ...selected] = app.Layers.get_selected_layers().map((layer) => layers.indexOf(layer));
		return { position: position, selected: selected.join(',') };
	}

	/**
	 * other layers were selected together with active one, it is not in history
	 */
	on_extra_selection() {
		if (!this.is_recording() || this.running.size > 0 || app.Layers.get_selected_layers().length == 0) {
			return;
		}
		var target = 'layer/select.select';
		var last = this.recording.steps.filter((step) => step.done).pop();
		if (last?.target == target && last.action == null) {
			//only the last selection matters
			last.params = this.get_selected_params();
			this.update_recorded();
			return;
		}
		this.add_step(this.create_command(target, null, this.get_selected_params()));
	}

	/**
	 * recorded action has only steps that are not undone
	 */
	update_recorded() {
		this.recording.action.steps = this.recording.steps.filter((step) => step.done)
			.map(({ target, parameter, params }) => ({ target, parameter, params }));
		this.save();
		this.update_gui();
	}

	/**
	 * new history step was added
	 *
	 * @param {Base_action} action
	 */
	on_action(action) {
		if (this.is_recording() && !SILENT_ACTIONS.includes(action.action_id)) {
			//layers can change until running commands are finished
			var params = action.action_id == 'select_layer' ? this.get_selected_params() : null;
			this.unclaimed.push({ action, params });
			this.check_unclaimed();
		}
	}

	/**
	 * warns about changes that were not made by recorded commands. Selecting of layer is recorded.
	 */
	check_unclaimed() {
		if (this.running.size > 0 || !this.is_recording()) {
			return;
		}
		var claimed = this.recording.steps.map((step) => step.action);
		var unclaimed = this.unclaimed.filter(({ action }) => !claimed.includes(action));
		this.unclaimed = [];
		for (var { action, params } of unclaimed.filter((item) => item.params != null)) {
			this.add_step(this.create_command('layer/select.select', null, params), action);
		}
		var is_lost = unclaimed.some((item) => item.params == null);
		if (is_lost) {
			this.warn_not_recorded();
		}
	}

	/**
	 * call it when user changes something that is not in history, but next commands depend on it
	 */
	warn_not_recorded() {
		if (!this.is_recording()) {
			return;
		}
		if (this.notice != null) {
			this.notice.dismiss();
		}
		this.notice = alertify.warning('This change is not recorded.');
	}

	/**
	 * undo removes step of undone history action, redo returns it
	 */
	on_history_change() {
		if (!this.is_recording()) {
			return;
		}
		var { action_history, action_history_index } = app.State;
		var changed = false;
		this.recording.steps = this.recording.steps.filter((step) => {
			if (step.action == null) {
				return true;
			}
			//next change can be merged into last history step
			var index = action_history.findIndex((parent) => contains_action(parent, step.action));
			if (index == -1) {
				//too old for history, or it was undone and can not be returned anymore
				return step.done;
			}
			var done = index < action_history_index;
			changed = changed || done != step.done;
			step.done = done;
			return true;
		});
		if (changed) {
			this.update_recorded();
		}
	}

	//playing

	/**
	 * asks before AI models that action needs are downloaded first time. Steps do not ask while action is playing.
	 *
	 * @param {object} action
	 * @returns {Promise<boolean>} false if user does not want it
	 */
	async confirm_models(action) {
		var models = new Set(action.steps.map((step) => COMMAND_MODELS[step.target]).filter(Boolean));
		for (var name of models) {
			if (!await ask_download(name)) {
				return false;
			}
		}
		return true;
	}

	/**
	 * plays action on current document, one undo step
	 *
	 * @param {object} action
	 * @param {object} [options]
	 * @param {boolean} [options.is_confirmed] confirm_models() was already called
	 * @returns {Promise<boolean>} false if it was not played, or stopped at failed step
	 */
	async play(action, { is_confirmed = false } = {}) {
		if (this.playing || this.is_recording() || action.steps.length == 0
			|| document.querySelector('#popups .popup') != null) {
			return false;
		}
		this.playing = true;
		this.step_errors = [];
		var unblock = null;
		this.update_gui();
		try {
			if (!is_confirmed && action.steps.some((step) => COMMAND_MODELS[step.target] != undefined)
				&& !await this.confirm_models(action)) {
				return false;
			}
			unblock = this.block_user();
			await app.GUI.finish_tool_changes();
			await app.State.queue;
			return await app.State.run_as_one_step('play_action', action.name, () => this.play_steps(action.steps));
		}
		finally {
			this.playing = false;
			unblock?.();
			this.update_gui();
		}
	}

	/**
	 * @param {object[]} steps
	 * @returns {Promise<boolean>}
	 */
	async play_steps(steps) {
		var is_changed = false;
		for (var i = 0; i < steps.length; i++) {
			var status = await this.play_step(steps[i]);
			if (status == 'failed' || this.last_error != null) {
				this.step_errors.push({ index: i, message: this.last_error });
			}
			if (status == 'failed') {
				alertify.error(this.Tools_translate.get_text('Action was stopped, step failed') + ': '
					+ this.Helper.escapeHtml(this.get_step_title(steps, i)));
				return false;
			}
			is_changed = is_changed || status == 'completed';
		}
		if (!is_changed) {
			alertify.message('Action did not change anything.');
		}
		return true;
	}

	/**
	 * @param {object} step
	 * @returns {Promise<string>} completed, unchanged (there was nothing to change) or failed
	 */
	async play_step(step) {
		var [module, method] = step.target.split('.');
		var replay = { step: step, has_dialog: false, result: undefined };
		this.last_error = null;
		try {
			var args = MODULES_WITH_PARAMS.includes(module) && step.params != null ? [step.params] : [];
			this.replay = replay;
			try {
				var result = app.GUI.modules[module][method](step.parameter, ...args);
			}
			finally {
				this.replay = null;
			}
			result = await (replay.has_dialog ? replay.result : result);
		}
		catch (error) {
			console.warn(error);
			return 'failed';
		}
		if (result?.status == 'completed') {
			return 'completed';
		}
		//no-translate BEGIN
		//history actions throw "Aborted" if there is nothing to do, e.g. top layer is moved up
		var is_broken = result?.status == 'aborted' && !String(result.reason?.message).startsWith('Aborted');
		//no-translate END
		if (is_broken) {
			console.warn(result.reason);
		}
		return is_broken || this.last_error != null ? 'failed' : 'unchanged';
	}

	/**
	 * @returns {function} call it to unblock
	 */
	block_user() {
		var blocker = document.createElement('div');
		blocker.className = 'actions_blocker';
		document.body.appendChild(blocker);
		var stop = (event) => {
			event.preventDefault();
			event.stopImmediatePropagation();
		};
		BLOCKED_EVENTS.forEach((type) => window.addEventListener(type, stop, true));
		return () => {
			BLOCKED_EVENTS.forEach((type) => window.removeEventListener(type, stop, true));
			blocker.remove();
		};
	}

	//values of dialogs

	/**
	 * @param {object} params
	 * @returns {object} copy that can be saved to JSON
	 */
	clean_params(params) {
		var result = {};
		for (var name in params) {
			//empty number field
			result[name] = Number.isNaN(params[name]) ? null : params[name];
		}
		return result;
	}

	restore_params(params) {
		var result = {};
		for (var name in params) {
			result[name] = params[name] === null ? NaN : params[name];
		}
		return result;
	}

	/**
	 * returns values like dialog would return them. File with actions can have any values, so they are checked here.
	 *
	 * @param {object[]} fields params of dialog
	 * @param {object} saved
	 * @returns {object}
	 */
	get_dialog_params(fields, saved) {
		var result = { ...saved };
		for (var field of fields) {
			if (field.name == undefined || (field.value == undefined && field.values == undefined)) {
				continue;
			}
			var value = saved[field.name] ?? field.value;
			if (field.values != undefined) {
				value = String(value ?? field.values[0]);
				if (!field.values.some((item) => String(item) === value)) {
					throw new Error(this.get_value_error(field, value));
				}
			}
			else if (field.range != undefined) {
				value = Math.min(field.range[1], Math.max(field.range[0], parseFloat(value)));
				if (Number.isNaN(value)) {
					throw new Error(this.get_value_error(field, value));
				}
			}
			else if (field.type == 'color') {
				if (!/^#[0-9a-f]{6}$/i.test(value)) {
					throw new Error(this.get_value_error(field, value));
				}
			}
			else if (typeof field.value == 'boolean') {
				value = value === true;
			}
			else if (typeof field.value == 'number' || (field.placeholder != undefined && field.placeholder !== ''
				&& !isNaN(field.placeholder))) {
				value = parseFloat(value);
			}
			else {
				value = String(value);
			}
			result[field.name] = value;
		}
		return result;
	}

	get_value_error(field, value) {
		//no-translate BEGIN
		return 'Wrong value of ' + field.name + ': ' + value;
		//no-translate END
	}

	//list of actions

	get_new_name() {
		var prefix = this.Tools_translate.get_text('Action') + ' ';
		var number = 1;
		while (this.actions.some((action) => action.name == prefix + number)) {
			number++;
		}
		return prefix + number;
	}

	/**
	 * @param {object} step
	 * @returns {string[]} names of submenus and menu item, in English
	 */
	get_step_names(step) {
		if (Object.hasOwn(OTHER_STEPS, step.target)) {
			return [OTHER_STEPS[step.target]];
		}
		return app.Shortcuts.commands.get(app.Shortcuts.get_menu_command(step.target, step.parameter)).path;
	}

	/**
	 * @param {object[]} steps
	 * @param {int} index
	 * @returns {string} number and translated name of step
	 */
	get_step_title(steps, index) {
		return (index + 1) + '. ' + this.get_step_names(steps[index]).map((text) => this.Tools_translate.get_text(text)).join(': ');
	}

	rename(action, name) {
		name = name.trim().substring(0, MAX_NAME);
		if (name != '') {
			action.name = name;
			this.save();
			this.update_gui();
		}
	}

	delete(action) {
		this.actions = this.actions.filter((item) => item !== action);
		this.save();
		this.update_gui();
	}

	/**
	 * @param {object} action
	 * @param {int} index
	 */
	remove_step(action, index) {
		if (this.recording?.action === action) {
			var step = this.recording.steps.filter((item) => item.done)[index];
			this.recording.steps = this.recording.steps.filter((item) => item !== step);
			this.update_recorded();
			return;
		}
		action.steps.splice(index, 1);
		this.save();
		this.update_gui();
	}

	/**
	 * checks action from file or storage, it can be made by anyone
	 *
	 * @param {*} data
	 * @returns {object|null} copy with only known properties, null if it is not valid
	 */
	check_action(data) {
		if (typeof data?.name != 'string' || data.name.trim() == '' || !Array.isArray(data.steps)
			|| data.steps.length == 0 || data.steps.length > MAX_STEPS) {
			return null;
		}
		var steps = data.steps.map((step) => this.check_step(step));
		if (steps.includes(null)) {
			return null;
		}
		return { name: data.name.trim().substring(0, MAX_NAME), steps: steps };
	}

	check_step(step) {
		if (typeof step?.target != 'string' || !this.is_recordable(step.target)) {
			return null;
		}
		var parameter = step.parameter ?? null;
		if (Object.hasOwn(OTHER_STEPS, step.target)) {
			if (parameter !== null) {
				return null;
			}
		}
		else if ((parameter !== null && typeof parameter != 'string')
			|| !app.Shortcuts.commands.has(app.Shortcuts.get_menu_command(step.target, parameter))) {
			return null;
		}
		if (step.params == null) {
			return { target: step.target, parameter: parameter, params: null };
		}
		if (typeof step.params != 'object' || Array.isArray(step.params)) {
			return null;
		}
		var [module, method] = step.target.split('.');
		var { data, ...values } = step.params;
		if (data !== undefined) {
			data = MODULES_WITH_DATA.includes(module) ? get_valid_data(data) : null;
			if (data == null || (method != 'edit' && data.kind != method)) {
				return null;
			}
			values.data = data;
		}
		var entries = Object.entries(values);
		var is_valid = entries.length <= MAX_PARAMS && entries.every(([name, value]) => /^[a-z]\w*$/i.test(name)
			&& (value === data || value === null || typeof value == 'boolean' || Number.isFinite(value)
				|| (typeof value == 'string' && value.length <= MAX_TEXT)));
		return is_valid ? { target: step.target, parameter: parameter, params: Object.fromEntries(entries) } : null;
	}

	/**
	 * @param {object[]} actions
	 * @returns {string} content of file
	 */
	export_actions(actions) {
		return JSON.stringify({ type: FILE_TYPE, version: 1, actions: actions }, null, '\t');
	}

	/**
	 * adds actions from file, all or nothing
	 *
	 * @param {string} text content of file
	 * @returns {object[]|null} added actions, null if file is not valid
	 */
	import_actions(text) {
		try {
			var data = JSON.parse(text);
		}
		catch (error) {
			data = null;
		}
		var actions = data?.type === FILE_TYPE && Array.isArray(data.actions)
			? data.actions.map((action) => this.check_action(action)) : [];
		if (actions.length == 0 || actions.includes(null)) {
			alertify.error('File has no valid actions.');
			return null;
		}
		this.actions.push(...actions);
		this.save();
		this.update_gui();
		return actions;
	}

	load() {
		try {
			var saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
		}
		catch (error) {
			saved = null;
		}
		this.actions = Array.isArray(saved) ? saved.map((action) => this.check_action(action)).filter(Boolean) : [];
	}

	save() {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(this.actions));
		}
		catch (error) {
			//storage is disabled or full, actions work until page is closed
			console.warn(error);
			if (error.name == 'QuotaExceededError') {
				alertify.error('Actions are not saved: browser storage is full. Export them to a file.');
			}
		}
	}

	update_gui() {
		app.GUI.GUI_actions.update();
	}

}

export default Base_actions_class;
