/*
 * Files on disk: File System Access API (Chrome, Edge, Opera) and names of file types. No app state here.
 *
 * Browsers without this API (Firefox, Safari) and pages inside of other websites (iframe) can not write to files, then
 * files are opened with <input type="file"> and saved as downloads.
 */

/**
 * types that can be saved back to the same file. GIF is not here: only its first frame is opened.
 */
const FILE_TYPES = {
	JSON: { extensions: ['.json'], mime: 'application/json', layers: true },
	PSD: { extensions: ['.psd'], mime: 'image/vnd.adobe.photoshop', layers: true },
	PNG: { extensions: ['.png'], mime: 'image/png', alpha: true },
	JPG: { extensions: ['.jpg', '.jpeg', '.jfif'], mime: 'image/jpeg', lossy: true },
	WEBP: { extensions: ['.webp'], mime: 'image/webp', alpha: true, lossy: true },
	AVIF: { extensions: ['.avif'], mime: 'image/avif', alpha: true, lossy: true },
	TIFF: { extensions: ['.tif', '.tiff'], mime: 'image/tiff', alpha: true },
};

/**
 * @param {string} name PNG, JSON, ...
 * @returns {object} see FILE_TYPES
 */
export function get_type_info(name) {
	return FILE_TYPES[name];
}

/**
 * @param {string} file_name
 * @returns {string|null} PNG, JSON, ... null if file of this type can not be saved back
 */
export function get_file_type(file_name) {
	var name = file_name.toLowerCase();
	for (var type in FILE_TYPES) {
		if (FILE_TYPES[type].extensions.some((extension) => name.endsWith(extension))) {
			return type;
		}
	}
	return null;
}

/**
 * @param {string} mime
 * @returns {string|null} PNG, JSON, ...
 */
export function get_type_by_mime(mime) {
	return Object.keys(FILE_TYPES).find((type) => FILE_TYPES[type].mime == mime) || null;
}

/**
 * @param {string} file_name
 * @returns {string} name without last extension
 */
export function remove_extension(file_name) {
	return file_name.replace(/(.)\.[^.]*$/, '$1');
}

/**
 * @returns {boolean} if files can be opened and saved with browser dialogs that give access to the file
 */
export function can_pick_files() {
	if (typeof window.showOpenFilePicker != 'function' || typeof window.showSaveFilePicker != 'function') {
		return false;
	}
	try {
		//not allowed in iframe of other website
		return window.top.location.origin === window.location.origin;
	}
	catch (error) {
		return false;
	}
}

/**
 * @returns {Promise<FileSystemFileHandle[]|null>} empty if user canceled, null if browser does not allow it
 */
export async function pick_open_files() {
	try {
		return await window.showOpenFilePicker({ multiple: true });
	}
	catch (error) {
		return error.name == 'AbortError' ? [] : null;
	}
}

/**
 * asks where to save file. Must be called right after user action (click, key).
 *
 * @param {string} file_name
 * @param {string[]} types allowed types, first one is selected
 * @returns {Promise<FileSystemFileHandle|false|null>} false if user canceled, null if browser does not allow it
 */
export async function pick_save_file(file_name, types) {
	try {
		return await window.showSaveFilePicker({
			suggestedName: file_name.replace(/[\\/:*?"<>|]/g, '_'),
			types: types.map((type) => ({
				description: type,
				accept: { [FILE_TYPES[type].mime]: FILE_TYPES[type].extensions },
			})),
		});
	}
	catch (error) {
		return error.name == 'AbortError' ? false : null;
	}
}

/**
 * @returns {boolean} if files can be saved to folder that user selects
 */
export function can_pick_folder() {
	return typeof window.showDirectoryPicker == 'function' && can_pick_files();
}

/**
 * asks for folder where files will be saved. Must be called right after user action (click, key).
 *
 * @returns {Promise<FileSystemDirectoryHandle|false|null>} false if user canceled, null if browser does not allow it
 */
export async function pick_folder() {
	try {
		return await window.showDirectoryPicker({ id: 'batch', mode: 'readwrite' });
	}
	catch (error) {
		return error.name == 'AbortError' ? false : null;
	}
}

/**
 * @param {FileSystemDirectoryHandle} folder
 * @param {string} name
 * @returns {Promise<boolean>} if folder has file (or folder) with this name
 */
export async function has_file(folder, name) {
	try {
		await folder.getFileHandle(name);
		return true;
	}
	catch (error) {
		if (error.name == 'NotFoundError') {
			return false;
		}
		if (error.name == 'TypeMismatchError') {
			//it is a folder
			return true;
		}
		throw error;
	}
}

/**
 * saves new file. If it fails, nothing is left in folder.
 *
 * @param {FileSystemDirectoryHandle} folder
 * @param {string} name must be free, see has_file()
 * @param {Blob} blob
 */
export async function write_new_file(folder, name, blob) {
	var handle = await folder.getFileHandle(name, { create: true });
	try {
		await write_file(handle, blob);
	}
	catch (error) {
		await folder.removeEntry(name).catch(() => {});
		throw error;
	}
}

/**
 * @param {FileSystemFileHandle} handle
 * @returns {Promise<boolean>} if file can be changed, browser asks user if needed
 */
export async function ask_write_permission(handle) {
	if (handle.queryPermission == undefined) {
		return true;
	}
	var mode = { mode: 'readwrite' };
	return await handle.queryPermission(mode) == 'granted' || await handle.requestPermission(mode) == 'granted';
}

/**
 * replaces content of file. If it fails, old content stays: browser writes to temporary file first.
 *
 * @param {FileSystemFileHandle} handle
 * @param {Blob} blob
 */
export async function write_file(handle, blob) {
	var writable = await handle.createWritable();
	try {
		await writable.write(blob);
		await writable.close();
	}
	catch (error) {
		await writable.abort().catch(() => {});
		throw error;
	}
}
