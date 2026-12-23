/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Helper_class from './../../libs/helpers.js';
import Tools_translate_class from './../../modules/tools/translate.js';

/**
 * GUI class responsible for rendering list of undo history on right sidebar. Click on item returns document to that step.
 */
class GUI_history_class {

	constructor(GUI_class) {
		this.GUI = GUI_class;
		this.Helper = new Helper_class();
		this.Tools_translate = new Tools_translate_class();
		this.render_request = null;
	}

	render_main_history() {
		this.element = document.getElementById('history_base');
		this.element.innerHTML = '<div class="history_list scroll" id="history_list"></div>';
		this.list = document.getElementById('history_list');

		this.list.addEventListener('click', (event) => {
			var item = event.target.closest('.item');
			if (item != null) {
				this.go_to(parseInt(item.dataset.index));
			}
		});
		this.GUI.GUI_panels.on_change(() => this.update());
		this.render_history();
		this.update_buttons();
	}

	/**
	 * history was changed, list is rendered once per frame
	 */
	update() {
		if (this.render_request == null && this.list != undefined) {
			this.render_request = requestAnimationFrame(() => {
				this.render_request = null;
				this.render_history();
				this.update_buttons();
			});
		}
	}

	/**
	 * undo and redo buttons of small screens
	 */
	update_buttons() {
		document.getElementById('undo_button').setAttribute('aria-disabled', !app.State.can_undo());
		document.getElementById('redo_button').setAttribute('aria-disabled', !app.State.can_redo());
	}

	render_history() {
		if (!this.GUI.GUI_panels.is_content_visible('history')) {
			return;
		}
		var State = app.State;
		var current = State.action_history_index;
		var fragment = document.createDocumentFragment();

		for (var i = 0; i <= State.action_history.length; i++) {
			var item = document.createElement('button');
			item.type = 'button';
			item.className = 'item';
			item.dataset.index = i;
			if (i == current) {
				item.classList.add('active');
				item.setAttribute('aria-current', 'step');
			}
			else if (i > current) {
				//can be redone
				item.classList.add('undone');
			}

			//first item is document before all steps that are still in history
			var texts = i == 0 ? ['Initial State'] : this.get_texts(State.action_history[i - 1]);
			texts.forEach((text, index) => {
				if (index > 0) {
					item.append(': ');
				}
				var span = document.createElement('span');
				span.className = 'trn';
				span.textContent = text;
				item.appendChild(span);
			});
			fragment.appendChild(item);
		}
		this.list.replaceChildren(fragment);

		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, this.list);
		}

		//scroll only this list, not whole sidebar
		var active = this.list.children[current];
		if (active.offsetTop < this.list.scrollTop) {
			this.list.scrollTop = active.offsetTop;
		}
		else if (active.offsetTop + active.offsetHeight > this.list.scrollTop + this.list.clientHeight) {
			this.list.scrollTop = active.offsetTop + active.offsetHeight - this.list.clientHeight;
		}
	}

	/**
	 * @param {Base_action} action
	 * @returns {string[]}
	 */
	get_texts(action) {
		if (action.action_id == 'activate_tool') {
			var tool = config.TOOLS.find((item) => item.name == action.key);
			if (tool != undefined) {
				return ['Tool', app.Shortcuts.get_tool_title(tool)];
			}
		}
		return [action.action_description];
	}

	async go_to(index) {
		if (document.querySelector('#popups .popup') != null) {
			//dialog can be changing the document
			return;
		}
		//active tool can have changes that are not applied yet, they become new step
		await this.GUI.finish_tool_changes();
		await app.State.go_to(index);
	}

}

export default GUI_history_class;
