/*
 * Reads what was dropped or pasted: files, or address of image (from other web page). Functions without app state.
 * DataTransfer is readable only during its event, so everything that needs it is called before any "await".
 */

const IMAGE_URL = /^(https?:\/\/[^\s]+\.(png|jpe?g|webp|gif|avif|svg|bmp|ico)([?#][^\s]*)?|data:image\/[^\s]+)$/i;

/**
 * @param {DataTransfer} data
 * @returns {{items: Array<{file: File, handle: Promise<FileSystemFileHandle|null>}>, directories: FileSystemEntry[]}}
 */
export function get_files(data) {
	var items = [];
	var directories = [];
	for (var item of data.items || []) {
		if (item.kind != 'file') {
			continue;
		}
		var entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
		if (entry && entry.isDirectory) {
			directories.push(entry);
			continue;
		}
		var file = item.getAsFile();
		if (file) {
			//handle allows to save to the same file later
			var handle = item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : null;
			items.push({ file: file, handle: handle });
		}
	}
	if (items.length == 0 && directories.length == 0) {
		items = [...data.files].map((file) => ({ file: file, handle: null }));
	}
	return { items, directories };
}

/**
 * @param {string} html
 * @returns {string|null} address of image, if HTML is only 1 image
 */
export function get_html_image(html) {
	//scripts and images of this document are not loaded
	var body = new DOMParser().parseFromString(html || '', 'text/html').body;
	var images = body.querySelectorAll('img');
	if (images.length != 1 || body.textContent.trim() != '') {
		return null;
	}
	var url = images[0].getAttribute('src') || '';
	return /^(https?:|data:image\/)/i.test(url) ? url : null;
}

/**
 * @param {string} text
 * @returns {string|null} address, if text is only address of image
 */
export function get_text_image(text) {
	text = (text || '').trim();
	return IMAGE_URL.test(text) ? text : null;
}

/**
 * @param {string} text
 * @returns {File|null} file, if text is SVG image
 */
export function get_text_svg(text) {
	if (!/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i.test(text || '')) {
		return null;
	}
	return new File([text], 'Paste.svg', { type: 'image/svg+xml' });
}

/**
 * reads all files from dropped directories and their subdirectories
 *
 * @param {FileSystemEntry[]} entries
 * @returns {Promise<File[]>}
 */
export async function read_directories(entries) {
	var files = [];
	for (var entry of entries) {
		if (entry.isFile) {
			var file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
			if (file) {
				files.push(file);
			}
			continue;
		}
		var reader = entry.createReader();
		var children = [];
		while (true) {
			//only part of list is returned each time
			var part = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
			if (part.length == 0) {
				break;
			}
			children.push(...part);
		}
		files.push(...await read_directories(children));
	}
	return files;
}
