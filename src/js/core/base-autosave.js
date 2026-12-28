/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../app.js';
import config from './../config.js';
import Tools_settings_class from './../modules/tools/settings.js';
import GUI_recovery_class from './gui/gui-recovery.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';
import { Document_writer, create_id, delete_document, list_documents } from './../libs/document-store.js';

var instance = null;

const TYPE = 'autosave';
const LOCK_PREFIX = 'minipaint_autosave_';
//ms
const IDLE_DELAY = 3000; //after last change
const MAX_DELAY = 30000; //if user works without breaks
const BUSY_DELAY = 200;
const MAX_AGE = 14 * 24 * 3600 * 1000;
//localStorage: ids of copies that are not offered on start, only in menu
const KNOWN_KEY = 'autosave_known';
//browsers without Web Locks (page without https): opened tabs write time here
const TABS_KEY = 'autosave_tabs';
const TABS_INTERVAL = 10000;
const TABS_TIMEOUT = 150000; //timers of background tabs run once per minute

/**
 * Autosave and crash recovery (app.Autosave). Document with unsaved changes is saved in browser, see
 * libs/document-store.js. Copy is deleted when document is saved to file. Copies of closed tabs can be restored with
 * File > Recover Unsaved Work. On start they are offered only after crash, and only once: if page was closed normally,
 * user already answered the question on exit.
 *
 * Each tab has its own copy and holds a lock with its id. Disabled in iframe: there page decides what is opened.
 */
class Base_autosave_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Tools_settings = new Tools_settings_class();
		this.GUI_recovery = new GUI_recovery_class();
		this.active = window.parent === window;
		this.writer = new Document_writer(create_id(), TYPE);
		this.release_lock = null; //function, null if lock of this.writer is not taken yet
		this.timer = null;
		this.first_change = null; //time of first change that is not saved yet
		this.running = null; //promise
		this.restoring = false;
		this.error_shown = false;
		this.tabs = new Set(); //ids of this tab, without Web Locks
	}

	init() {
		if (!this.active) {
			return;
		}
		document.addEventListener('visibilitychange', () => {
			//tab can be closed by system without any other event
			if (document.visibilityState == 'hidden') {
				this.run();
			}
		});
		window.addEventListener('pagehide', () => {
			//does not happen on crash
			if (this.release_lock != null) {
				this.set_known([this.writer.id], true);
			}
			this.save_tabs([...this.tabs]);
		});
		window.addEventListener('pageshow', (event) => {
			if (event.persisted) {
				//returned with "Back" button, page continues to work
				this.set_known([this.writer.id], false);
			}
		});
		this.check_documents();
	}

	/**
	 * document was changed, or saved to file
	 *
	 * @param {int} delay ms
	 */
	schedule(delay = IDLE_DELAY) {
		if (!this.active) {
			return;
		}
		var now = Date.now();
		if (this.first_change == null) {
			this.first_change = now;
		}
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.run(), Math.max(0, Math.min(delay, this.first_change + MAX_DELAY - now)));
	}

	/**
	 * @returns {boolean} true if document is in the middle of some change
	 */
	is_busy() {
		return this.restoring || config.mouse.is_drag === true || config.background_tasks > 0
			|| app.DocumentFile.saving || app.State.running_actions > 0 || app.State.queue != null;
	}

	run() {
		if (this.first_change == null || this.running != null) {
			//when running is finished, it checks for new changes
			return;
		}
		clearTimeout(this.timer);
		if (this.is_busy()) {
			this.timer = setTimeout(() => this.run(), BUSY_DELAY);
			return;
		}
		this.first_change = null;
		this.running = this.update().then(() => {
			this.running = null;
			if (this.first_change != null) {
				this.schedule();
			}
		});
	}

	/**
	 * saves or deletes copy of document, never throws
	 */
	async update() {
		try {
			if (!this.Tools_settings.get_setting('autosave') || !app.DocumentFile.has_unsaved_work()) {
				await this.writer.clear();
				return;
			}
			//state of document is taken before anything is awaited
			var data = app.FileSave.get_document_data();
			var name = app.DocumentFile.file?.name || null;
			var preview_canvas = app.Layers.create_thumbnail(240);
			if (this.release_lock == null) {
				this.release_lock = await this.take_lock(this.writer.id);
			}
			var preview = await new Promise((resolve) => preview_canvas.toBlob(resolve));
			await this.writer.write(data, { name, preview });
			this.error_shown = false;
		}
		catch (error) {
			console.warn(error);
			if (!this.error_shown) {
				this.error_shown = true;
				if (error?.name == 'QuotaExceededError') {
					alertify.warning('Autosave failed, there is not enough space in browser storage. Save your work to file.', 15);
				}
				else {
					alertify.warning('Autosave does not work in this browser. Save your work to file.', 15);
				}
			}
		}
	}

	//recovery

	/**
	 * on start
	 */
	async check_documents() {
		try {
			if (!await this.find_documents(true) && navigator.locks == undefined && this.read_tabs().length > 0) {
				//tab that crashed just now still looks opened
				setTimeout(() => this.check_documents(), TABS_TIMEOUT);
			}
		}
		catch (error) {
			//storage is not available, user is informed when there is something to save
			console.warn(error);
		}
	}

	/**
	 * File > Recover Unsaved Work: same list as on start
	 */
	async show_documents() {
		try {
			if (!await this.find_documents()) {
				alertify.warning('There is no unsaved work to recover.');
			}
		}
		catch (error) {
			console.warn(error);
			alertify.error('Browser storage is not available.');
		}
	}

	/**
	 * looks for copies of closed tabs, deletes old ones and shows others to user
	 *
	 * @param {boolean} only_new skip copies that user already knows about
	 * @returns {Promise<boolean>} true if something was found
	 */
	async find_documents(only_new = false) {
		var records = await list_documents(TYPE);
		if (records.length == 0) {
			return false;
		}
		var opened = await this.get_opened_tabs();
		var closed = records.filter((record) => !opened.includes(record.id));
		var is_old = (record) => record.time < Date.now() - MAX_AGE;
		for (var record of closed.filter(is_old)) {
			await delete_document(record.id);
		}
		closed = closed.filter((record) => !is_old(record));
		if (only_new) {
			var known = this.read_known();
			//ids of deleted copies are not needed
			this.set_known(known.filter((id) => !records.some((record) => record.id == id)), false);
			closed = closed.filter((record) => !known.includes(record.id));
		}
		if (closed.length == 0) {
			return false;
		}
		this.GUI_recovery.show(closed, {
			on_restore: (record) => this.restore(record),
			on_discard: (record) => this.discard(record),
		});
		this.set_known(closed.map((record) => record.id), true);
		return true;
	}

	/**
	 * @returns {string[]} ids of copies that are not offered on start
	 */
	read_known() {
		try {
			var ids = JSON.parse(localStorage.getItem(KNOWN_KEY));
			return Array.isArray(ids) ? ids : [];
		}
		catch (error) {
			return [];
		}
	}

	/**
	 * @param {string[]} ids
	 * @param {boolean} is_known
	 */
	set_known(ids, is_known) {
		if (ids.length == 0) {
			return;
		}
		var known = this.read_known().filter((id) => !ids.includes(id));
		try {
			localStorage.setItem(KNOWN_KEY, JSON.stringify(is_known ? known.concat(ids) : known));
		}
		catch (error) {
			//no storage
		}
	}

	/**
	 * replaces current document, and continues to use the same copy
	 *
	 * @param {object} record
	 */
	async restore(record) {
		if (this.restoring) {
			return;
		}
		this.restoring = true;
		var release = null;
		try {
			await this.running;
			release = await this.take_lock(record.id);
			if (release == null) {
				alertify.error('This document is already opened in other tab.');
				return;
			}
			await app.GUI.finish_tool_changes();
			//without access to the file: it is not overwritten with recovered version by accident
			var file = record.name == null ? null : app.DocumentFile.create_file(record.name);
			var saved_record = await app.FileOpen.load_stored_document(record.id, file, 'restore_document', 'Restore Document');
			if (saved_record == null) {
				alertify.error('Saved document was not found.');
				return;
			}
			//nothing is in the file yet
			app.DocumentFile.mark_saved(file, null);

			var old_writer = this.writer;
			var old_release = this.release_lock;
			this.writer = new Document_writer(record.id, TYPE);
			this.writer.adopt(saved_record, app.FileSave.get_document_data().images);
			this.release_lock = release;
			release = null;
			//work continues here, crash must be noticed again
			this.set_known([record.id], false);
			await old_writer.clear();
			if (old_release != null) {
				old_release();
			}
		}
		catch (error) {
			console.warn(error);
			alertify.error('Document could not be restored.');
		}
		finally {
			if (release != null) {
				release();
			}
			this.restoring = false;
		}
	}

	async discard(record) {
		try {
			var opened = await this.get_opened_tabs();
			if (!opened.includes(record.id)) {
				await delete_document(record.id);
			}
		}
		catch (error) {
			console.warn(error);
		}
	}

	//opened tabs

	/**
	 * marks document as opened in this tab, until tab is closed
	 *
	 * @param {string} id
	 * @returns {Promise<function|null>} function that releases it, null if it is opened in other tab
	 */
	async take_lock(id) {
		if (navigator.locks == undefined) {
			if (this.read_tabs().includes(id)) {
				return null;
			}
			this.tabs.add(id);
			this.save_tabs();
			if (this.tabs_timer == undefined) {
				this.tabs_timer = setInterval(() => this.save_tabs(), TABS_INTERVAL);
			}
			return () => {
				this.tabs.delete(id);
				this.save_tabs([id]);
			};
		}
		return new Promise((resolve, reject) => {
			navigator.locks.request(LOCK_PREFIX + id, { ifAvailable: true }, (lock) => {
				if (lock == null) {
					resolve(null);
					return;
				}
				return new Promise((release) => resolve(release));
			}).catch(reject);
		});
	}

	/**
	 * @returns {Promise<string[]>} ids of documents
	 */
	async get_opened_tabs() {
		if (navigator.locks == undefined) {
			return this.read_tabs();
		}
		var { held } = await navigator.locks.query();
		return held.filter((lock) => lock.name.startsWith(LOCK_PREFIX)).map((lock) => lock.name.substring(LOCK_PREFIX.length));
	}

	read_tabs_data() {
		try {
			var data = JSON.parse(localStorage.getItem(TABS_KEY)) || {};
			return Object.fromEntries(Object.entries(data).filter(([, time]) => time > Date.now() - TABS_TIMEOUT));
		}
		catch (error) {
			return {};
		}
	}

	read_tabs() {
		return Object.keys(this.read_tabs_data());
	}

	/**
	 * @param {string[]} closed ids that are not opened anymore
	 */
	save_tabs(closed = []) {
		if (navigator.locks != undefined) {
			return;
		}
		var data = this.read_tabs_data();
		for (var id of this.tabs) {
			data[id] = Date.now();
		}
		closed.forEach((id) => delete data[id]);
		try {
			localStorage.setItem(TABS_KEY, JSON.stringify(data));
		}
		catch (error) {
			//no storage
		}
	}

}

export default Base_autosave_class;
