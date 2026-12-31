/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 *
 * Creates ZIP files. Files are stored without compression: images are already compressed.
 */

//limits of format without ZIP64
const MAX_FILES = 65535;
const MAX_SIZE = 0xFFFFFFFF;

const VERSION_NEEDED = 20;
const FLAG_UTF8 = 0x0800;

var crc_table = null;

/**
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function get_crc32(bytes) {
	if (crc_table == null) {
		crc_table = new Uint32Array(256);
		for (var n = 0; n < 256; n++) {
			var value = n;
			for (var k = 0; k < 8; k++) {
				value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
			}
			crc_table[n] = value;
		}
	}
	var crc = 0xFFFFFFFF;
	for (var i = 0; i < bytes.length; i++) {
		crc = crc_table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
	}
	return (crc ^ 0xFFFFFFFF) >>> 0;
}

/**
 * @param {Array<[number, number]>} fields [size in bytes: 2 or 4, value]
 * @returns {Uint8Array} little endian
 */
function get_bytes(fields) {
	var bytes = new Uint8Array(fields.reduce((sum, field) => sum + field[0], 0));
	var view = new DataView(bytes.buffer);
	var position = 0;
	for (var [size, value] of fields) {
		if (size == 2) {
			view.setUint16(position, value, true);
		}
		else {
			view.setUint32(position, value, true);
		}
		position += size;
	}
	return bytes;
}

/**
 * Files are added one by one, only their blobs are kept: browser can store them on disk.
 */
export class Zip_writer {

	constructor() {
		this.parts = [];
		this.entries = [];
		this.size = 0;
		this.date = new Date();
	}

	/**
	 * @param {string} name must be unique
	 * @param {Blob} blob
	 */
	async add(name, blob) {
		var name_bytes = new TextEncoder().encode(name);
		//header of file, and its record at the end
		var added = blob.size + 2 * name_bytes.length + 100;
		if (this.entries.length >= MAX_FILES || this.size + this.get_directory_size() + added > MAX_SIZE) {
			throw new Error('ZIP file is too big.');
		}
		var crc = get_crc32(new Uint8Array(await blob.arrayBuffer()));
		var date = this.date;
		var fields = [
			[2, VERSION_NEEDED],
			[2, FLAG_UTF8],
			[2, 0], //not compressed
			[2, date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1],
			[2, (date.getFullYear() - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate()],
			[4, crc],
			[4, blob.size],
			[4, blob.size],
			[2, name_bytes.length],
			[2, 0], //extra field
		];
		var header = get_bytes([[4, 0x04034B50], ...fields]);
		this.entries.push({ fields, name_bytes, offset: this.size });
		this.parts.push(header, name_bytes, blob);
		this.size += header.length + name_bytes.length + blob.size;
	}

	get_directory_size() {
		return this.entries.reduce((sum, entry) => sum + 46 + entry.name_bytes.length, 22);
	}

	/**
	 * @returns {Blob}
	 */
	finish() {
		var directory = this.entries.flatMap(({ fields, name_bytes, offset }) => [
			get_bytes([
				[4, 0x02014B50],
				[2, VERSION_NEEDED],
				...fields,
				[2, 0], //comment
				[2, 0], //disk
				[2, 0], //internal attributes
				[4, 0], //external attributes
				[4, offset],
			]),
			name_bytes,
		]);
		var end = get_bytes([
			[4, 0x06054B50],
			[2, 0],
			[2, 0],
			[2, this.entries.length],
			[2, this.entries.length],
			[4, directory.reduce((sum, part) => sum + part.length, 0)],
			[4, this.size],
			[2, 0],
		]);
		return new Blob([...this.parts, ...directory, end], { type: 'application/zip' });
	}

}
