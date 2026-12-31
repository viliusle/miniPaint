/**
 * Short messages in the corner of the page.
 *
 * notify.error(content, wait), also warning(), success() and message() (neutral).
 *   content - HTML string or DOM element. It is not escaped: use Helper.escapeHtml() for names of files, text of errors...
 *   wait - seconds until message is closed, 0 - stays open until it is clicked or dismiss() is called.
 *
 * Returns Notification_class object.
 */

const DEFAULT_WAIT = 5;
const FADE_TIME = 200; //ms, same as transition of .notification in layout.css

class Notification_class {

	constructor(type, content, wait) {
		//can be replaced by function that returns false: message is not closed then
		this.ondismiss = null;
		this.is_closed = false;

		this.element = document.createElement('div');
		this.element.className = 'notification notification_' + type;
		if (wait > 0) {
			this.element.setAttribute('role', type == 'error' ? 'alert' : 'status');
			this.timer = setTimeout(() => this.dismiss(), wait * 1000);
		}
		//else it shows progress: screen reader would read each change of it
		this.element.addEventListener('click', () => this.dismiss());
		this.setContent(content);
		get_container().append(this.element);
	}

	/**
	 * @param {string|Element} content HTML or element
	 */
	setContent(content) {
		if (content instanceof Element) {
			this.element.replaceChildren(content);
		}
		else {
			this.element.innerHTML = content;
		}
		return this;
	}

	dismiss() {
		if (this.is_closed || (this.ondismiss != null && this.ondismiss() === false)) {
			return;
		}
		this.is_closed = true;
		clearTimeout(this.timer);
		this.element.classList.add('notification_closing');
		setTimeout(() => this.element.remove(), FADE_TIME);
	}
}

var container = null;

function get_container() {
	if (container == null) {
		container = document.createElement('div');
		container.className = 'notifications';
		document.body.append(container);
	}
	return container;
}

var error_listeners = [];

export default {
	error(content, wait = DEFAULT_WAIT) {
		error_listeners.forEach((listener) => listener(content));
		return new Notification_class('error', content, wait);
	},

	warning(content, wait = DEFAULT_WAIT) {
		return new Notification_class('warning', content, wait);
	},

	success(content, wait = DEFAULT_WAIT) {
		return new Notification_class('success', content, wait);
	},

	message(content, wait = DEFAULT_WAIT) {
		return new Notification_class('message', content, wait);
	},

	/**
	 * @param {function} listener function(content), called for each error that is shown
	 */
	on_error(listener) {
		error_listeners.push(listener);
	},
};
