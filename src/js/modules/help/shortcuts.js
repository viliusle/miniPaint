import app from './../../app.js';
import Dialog_class from './../../libs/popup.js';
import Helper_class from './../../libs/helpers.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import { fixedShortcuts } from './../../config-shortcuts.js';

//keys that can not be changed, only for information
const OTHER_KEYS = {
	'Mouse wheel': 'Zoom',
	'Space + drag': 'Move visible area',
	'Ctrl + drag': 'Select layers with a box (Select object tool)',
	'Del': 'Delete selection or layer',
	'Ctrl+V': 'Paste',
};

/**
 * Help > Keyboard Shortcuts: list of all commands, their keys can be changed. See core/base-shortcuts.js.
 */
class Help_shortcuts_class {

	constructor() {
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.keys = null; //command => keys, changes are saved only with "Ok"
		this.recording = null; //{id, index, button}
	}

	shortcuts() {
		this.keys = {};
		for (var id in app.Shortcuts.keys) {
			this.keys[id] = [...app.Shortcuts.keys[id]];
		}

		this.POP.show({
			title: 'Keyboard Shortcuts',
			className: 'shortcuts',
			params: [],
			on_load: (params, popup) => {
				this.render(popup.el.querySelector('.dialog_content'));
			},
			on_finish: () => {
				app.Shortcuts.save(this.keys);
			},
			on_close: () => {
				this.stop_recording();
				this.content = null;
			},
		});
	}

	render(content) {
		content.innerHTML = `
			<div class="shortcuts_header">
				<input type="text" id="shortcuts_filter" data-prevent-submission class="trn" placeholder="Search" aria-label="Search" />
				<button type="button" class="trn" id="shortcuts_reset">Reset All</button>
			</div>
			<p class="text_muted trn">Click on a key to change it, then press new keys. Backspace removes it.</p>
			<p class="text_muted trn">Ctrl+N, Ctrl+T and Ctrl+W work only in full screen, otherwise browser uses them.</p>
			<div id="shortcuts_list"></div>
		`;
		this.content = content;
		this.render_list();

		content.querySelector('#shortcuts_filter').addEventListener('input', () => this.filter());
		content.querySelector('#shortcuts_reset').addEventListener('click', () => {
			this.stop_recording();
			this.keys = app.Shortcuts.get_default_keys();
			this.render_list();
		});
		content.querySelector('#shortcuts_list').addEventListener('click', (event) => {
			var button = event.target.closest('button');
			if (button != null) {
				this.start_recording(button.closest('tr').dataset.command, parseInt(button.dataset.index));
			}
		});
	}

	render_list() {
		var categories = {};
		for (var command of app.Shortcuts.commands.values()) {
			(categories[command.category] = categories[command.category] || []).push(command);
		}

		var html = '';
		for (var category in categories) {
			html += '<table><caption class="trn">' + category + '</caption>';
			for (var { id, path } of categories[category]) {
				html += '<tr data-command="' + this.Helper.escapeHtml(id) + '">';
				html += '<th>' + path.map((name) => '<span class="trn">' + name + '</span>').join(' &gt; ') + '</th>';
				html += '<td></td></tr>';
			}
			html += '</table>';
		}
		html += '<table><caption class="trn">Other</caption>';
		for (var key in OTHER_KEYS) {
			html += '<tr><th class="trn">' + OTHER_KEYS[key] + '</th><td><span class="trn">' + app.Shortcuts.format_key(key)
				+ '</span></td></tr>';
		}
		html += '</table>';

		this.content.querySelector('#shortcuts_list').innerHTML = html;
		for (var id in this.keys) {
			this.render_keys(id);
		}
		this.filter();
	}

	get_row(id) {
		return [...this.content.querySelectorAll('tr[data-command]')].find((row) => row.dataset.command == id);
	}

	render_keys(id) {
		var cell = this.get_row(id).querySelector('td');
		cell.innerHTML = '';
		if (fixedShortcuts[id] != undefined) {
			cell.textContent = app.Shortcuts.format_key(fixedShortcuts[id]);
			return;
		}
		[...this.keys[id], null].forEach((key, index) => {
			var button = document.createElement('button');
			button.type = 'button';
			button.dataset.index = index;
			button.textContent = key != null ? app.Shortcuts.format_key(key) : '+';
			button.className = key != null ? 'key' : 'key add';
			if (key == null) {
				button.title = 'Add shortcut';
			}
			cell.appendChild(button);
		});
	}

	/**
	 * shows only commands where name or key has this text
	 */
	filter() {
		var query = this.content.querySelector('#shortcuts_filter').value.trim().toLowerCase();
		for (var table of this.content.querySelectorAll('#shortcuts_list table')) {
			var count = 0;
			for (var row of table.rows) {
				var keys = [...row.querySelectorAll('.key:not(.add)')].map((button) => button.textContent);
				var text = row.querySelector('th').textContent + ' ' + keys.join(' ');
				row.hidden = !text.toLowerCase().includes(query);
				count += row.hidden ? 0 : 1;
			}
			table.hidden = count == 0;
		}
	}

	//recording of new key

	start_recording(id, index) {
		this.stop_recording();
		var button = this.get_row(id).querySelector('button[data-index="' + index + '"]');
		button.classList.add('recording');
		button.textContent = '...';

		//window, capture: keys must not reach dialog, tools and shortcuts
		var on_key = (event) => this.on_key(event);
		var on_pointer = (event) => {
			if (event.target != button) {
				this.stop_recording();
			}
		};
		window.addEventListener('keydown', on_key, true);
		window.addEventListener('pointerdown', on_pointer, true);
		this.recording = { id, index, on_key, on_pointer };
	}

	stop_recording() {
		if (this.recording == null) {
			return;
		}
		var { id, on_key, on_pointer } = this.recording;
		this.recording = null;
		window.removeEventListener('keydown', on_key, true);
		window.removeEventListener('pointerdown', on_pointer, true);
		if (this.content != null) {
			this.render_keys(id);
		}
	}

	on_key(event) {
		event.preventDefault();
		event.stopImmediatePropagation();
		var key = app.Shortcuts.get_event_key(event);
		if (key == null) {
			//only modifier yet
			return;
		}
		var { id, index } = this.recording;

		if (key == 'Escape') {
			this.stop_recording();
			return;
		}
		if (key == 'Backspace') {
			this.keys[id].splice(index, 1);
			this.stop_recording();
			return;
		}
		if (app.Shortcuts.is_system_key(key)) {
			alertify.error('This key can not be used.');
			return;
		}

		//same key can not have two commands
		for (var other in this.keys) {
			if (!this.keys[other].includes(key)) {
				continue;
			}
			if (other == id) {
				//nothing to change
				this.stop_recording();
				return;
			}
			this.keys[other] = this.keys[other].filter((item) => item != key);
			this.render_keys(other);
			var name = app.Shortcuts.commands.get(other).path.join(' > ');
			alertify.warning('Shortcut was removed from: ' + this.Helper.escapeHtml(name));
		}
		this.keys[id][index] = key;
		this.stop_recording();

		if (app.Shortcuts.is_browser_key(key)) {
			alertify.warning('Browser uses this shortcut, it will work only in full screen.');
		}
	}

}

export default Help_shortcuts_class;
