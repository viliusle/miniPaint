/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 *
 * Second miniPaint in hidden iframe, for File > Batch Process: recorded actions, PSD and JSON files need a document, and
 * there is only one in each window. It starts with the same settings, but nothing that it changes is saved.
 */

const FRAME_ID = 'batch_window';
//app is already in cache of browser, so it takes about a second
const LOAD_TIMEOUT = 60 * 1000;

/**
 * @returns {boolean} true if this window is the hidden iframe
 */
export function is_batch_window() {
	try {
		return window.frameElement != null && window.frameElement.id == FRAME_ID;
	}
	catch (error) {
		//iframe of other website
		return false;
	}
}

/**
 * replaces cookies and localStorage of this window with copies in memory. Must be called before anything uses them.
 */
export function isolate_storage() {
	var cookies = new Map();
	var add_cookie = (text) => {
		var pair = text.split(';')[0].trim();
		var position = pair.indexOf('=');
		if (position > 0) {
			cookies.set(pair.slice(0, position), pair.slice(position + 1));
		}
	};
	document.cookie.split(';').forEach(add_cookie);
	Object.defineProperty(document, 'cookie', {
		get: () => [...cookies].map(([name, value]) => name + '=' + value).join('; '),
		set: (text) => {
			add_cookie(String(text));
		},
	});

	var items = new Map();
	try {
		for (var i = 0; i < window.localStorage.length; i++) {
			var key = window.localStorage.key(i);
			items.set(key, window.localStorage.getItem(key));
		}
	}
	catch (error) {
		//storage is disabled
	}
	Object.defineProperty(window, 'localStorage', {
		value: {
			get length() {
				return items.size;
			},
			key: (index) => [...items.keys()][index] ?? null,
			getItem: (key) => items.get(String(key)) ?? null,
			setItem: (key, value) => {
				items.set(String(key), String(value));
			},
			removeItem: (key) => {
				items.delete(String(key));
			},
			clear: () => items.clear(),
		},
	});
}

/**
 * Hidden iframe, it is loaded when it is needed first time.
 */
export class Batch_window {

	constructor() {
		this.element = null;
		this.loading = null;
	}

	/**
	 * @returns {Promise<Window|null>} null if it can not be loaded
	 */
	load() {
		if (this.loading == null) {
			this.loading = this.create();
		}
		return this.loading;
	}

	async create() {
		//iframe has normal size, because app reads it, but container hides it
		this.element = document.createElement('div');
		this.element.className = 'batch_window';
		this.element.inert = true;
		var frame = document.createElement('iframe');
		frame.id = FRAME_ID;
		frame.setAttribute('aria-hidden', 'true');
		//without parameters, they can open an image
		frame.src = window.location.href.replace(/[?#].*$/, '');
		this.element.append(frame);

		var timer = null;
		var timeout = new Promise((resolve) => {
			timer = setTimeout(() => resolve(false), LOAD_TIMEOUT);
		});
		try {
			var loaded = new Promise((resolve) => {
				frame.addEventListener('load', () => resolve(true), { once: true });
			});
			document.body.append(this.element);
			if (await Promise.race([loaded, timeout])) {
				//not available if server does not allow frames
				var api = frame.contentWindow.miniPaint;
				if (api != undefined && await Promise.race([api.ready.then(() => true), timeout])) {
					//nobody sees it, and in background tab it would not be rendered anyway
					frame.contentWindow.Layers.pause_render();
					return frame.contentWindow;
				}
			}
		}
		catch (error) {
			console.warn(error);
		}
		finally {
			clearTimeout(timer);
		}
		return null;
	}

	/**
	 * stops everything that is running there and frees memory
	 */
	close() {
		if (this.element != null) {
			this.element.remove();
			this.element = null;
		}
	}

}
