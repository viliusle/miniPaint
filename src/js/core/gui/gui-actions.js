/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import Tools_translate_class from './../../modules/tools/translate.js';
import filesaver from './../../../../node_modules/file-saver/dist/FileSaver.min.js';

//longer data of step is not shown whole
const MAX_VALUE = 300;

var template = `
	<div class="layers_toolbar actions_toolbar" role="toolbar">
		<button type="button" class="action_record trn" id="action_record" title="Record / Stop" aria-pressed="false"></button>
		<button type="button" class="action_play trn" id="action_play" title="Play action"></button>
		<span class="separator"></span>
		<button type="button" class="action_rename trn" id="action_rename" title="Rename action"></button>
		<button type="button" class="action_import trn" id="action_import" title="Import actions"></button>
		<button type="button" class="action_export trn" id="action_export" title="Export action"></button>
		<span class="separator"></span>
		<button type="button" class="action_delete trn" id="action_delete" title="Delete action"></button>
		<input type="file" id="action_file" accept=".json,application/json" hidden />
	</div>
	<div class="actions_list scroll" id="actions_list"></div>
`;

/**
 * GUI class responsible for rendering recorded actions (app.Recorder) on right sidebar. Steps of selected action are shown.
 */
class GUI_actions_class {

	constructor(GUI_class) {
		this.GUI = GUI_class;
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.Tools_translate = new Tools_translate_class();
		this.selected = null; //action
	}

	render_main_actions() {
		this.element = document.getElementById('actions_base');
		this.element.innerHTML = template;
		this.list = document.getElementById('actions_list');
		app.Recorder.load();
		this.set_events();
		this.update();
	}

	set_events() {
		var on_click = (id, callback) => document.getElementById(id).addEventListener('click', callback);
		on_click('action_record', () => this.toggle_recording());
		on_click('action_play', () => app.Recorder.play(this.selected));
		on_click('action_rename', () => this.rename());
		on_click('action_export', () => this.export());
		on_click('action_delete', () => this.delete());

		var input = document.getElementById('action_file');
		on_click('action_import', () => input.click());
		input.addEventListener('change', async () => {
			var file = input.files[0];
			if (file == undefined) {
				return;
			}
			var text = await file.text();
			//same file can be selected again
			input.value = '';
			var actions = app.Recorder.import_actions(text);
			if (actions != null) {
				this.select(actions[0]);
			}
		});

		this.list.addEventListener('click', (event) => {
			var step = event.target.closest('.remove_step');
			if (step != null) {
				app.Recorder.remove_step(this.selected, parseInt(step.dataset.index));
				return;
			}
			var item = event.target.closest('.item');
			if (item != null && !app.Recorder.is_recording()) {
				this.select(app.Recorder.actions[item.dataset.index]);
			}
		});
	}

	toggle_recording() {
		return app.Recorder.is_recording() ? app.Recorder.stop() : app.Recorder.record();
	}

	select(action) {
		this.selected = action;
		this.update();
	}

	update() {
		if (this.list == undefined) {
			return;
		}
		var { actions } = app.Recorder;
		if (!actions.includes(this.selected)) {
			this.selected = actions[actions.length - 1] ?? null;
		}
		var is_recording = app.Recorder.is_recording();
		var is_busy = is_recording || app.Recorder.is_playing();

		document.getElementById('action_record').setAttribute('aria-pressed', is_recording);
		document.getElementById('action_record').disabled = app.Recorder.is_playing();
		document.getElementById('action_import').disabled = is_busy;
		document.getElementById('action_play').disabled = is_busy || !(this.selected?.steps.length > 0);
		for (var id of ['action_rename', 'action_export', 'action_delete']) {
			document.getElementById(id).disabled = is_busy || this.selected == null;
		}

		var scroll = this.list.scrollTop;
		this.list.replaceChildren(...actions.flatMap((action, index) => {
			var item = document.createElement('button');
			item.type = 'button';
			item.className = 'item';
			item.dataset.index = index;
			item.textContent = action.name;
			item.title = action.name;
			item.setAttribute('aria-expanded', action === this.selected);
			if (action !== this.selected) {
				return [item];
			}
			item.classList.add('active');
			return [item, this.create_steps(action)];
		}));
		if (actions.length == 0) {
			var empty = document.createElement('div');
			empty.className = 'text_muted trn';
			empty.textContent = 'No recorded actions.';
			this.list.appendChild(empty);
		}
		this.list.scrollTop = is_recording ? this.list.scrollHeight : scroll;
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, this.list);
		}
	}

	create_steps(action) {
		var list = document.createElement('ol');
		action.steps.forEach((step, index) => {
			var row = document.createElement('li');
			var name = document.createElement('span');
			name.className = 'step_name';
			name.title = Object.entries(step.params || {}).map(([key, value]) => key + ': '
				+ (value != null && typeof value == 'object' ? JSON.stringify(value).slice(0, MAX_VALUE) : value ?? '')).join('\n');
			app.Recorder.get_step_names(step).forEach((text, i) => {
				if (i > 0) {
					name.append(': ');
				}
				var part = document.createElement('span');
				part.className = 'trn';
				part.textContent = text;
				name.appendChild(part);
			});
			var remove = document.createElement('button');
			remove.type = 'button';
			remove.className = 'remove_step trn';
			remove.title = 'Remove step';
			remove.dataset.index = index;
			remove.disabled = app.Recorder.is_playing();
			row.append(name, remove);
			list.appendChild(row);
		});
		return list;
	}

	rename() {
		var action = this.selected;
		this.POP.show({
			title: 'Rename',
			params: [
				{ name: 'name', title: 'Name:', value: this.Helper.escapeHtml(action.name) },
			],
			on_load: (params, popup) => popup.el.querySelector('#pop_data_name').select(),
			on_finish: (params) => app.Recorder.rename(action, params.name),
		});
	}

	delete() {
		var action = this.selected;
		this.POP.show({
			title: 'Delete action',
			params: [
				{ title: 'Name:', html: this.Helper.escapeHtml(action.name) },
			],
			on_finish: () => app.Recorder.delete(action),
		});
	}

	export() {
		var blob = new Blob([app.Recorder.export_actions([this.selected])], { type: 'application/json' });
		filesaver.saveAs(blob, this.selected.name.replace(/[\\/:*?"<>|]/g, '_') + '.json');
	}

}

export default GUI_actions_class;
