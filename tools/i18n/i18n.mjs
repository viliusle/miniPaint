#!/usr/bin/env node
/**
 * Translation strings of miniPaint.
 *
 *   node tools/i18n/i18n.mjs extract [--prune]   find UI strings in the source, write empty.json,
 *                                                add missing strings to every language as ""
 *   node tools/i18n/i18n.mjs status              strings missing in each language
 *
 * Strings are string literals of JavaScript (comments skipped), and in HTML (index.html and HTML in strings) text
 * between tags and title / alt / placeholder attributes, then filtered with the rules of tools/translator/ (PHP).
 * Strings built at runtime are added from config.TOOLS (tool titles, labels of tool attributes), names of
 * layer filters, and extra-strings.json.
 *
 * Empty values are safe: the app shows English when a translation is "".
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const LANG_DIR = path.join(ROOT, 'src/js/languages');
const EMPTY_FILE = path.join(LANG_DIR, 'empty.json');
const EXTRA_FILE = path.join(HERE, 'extra-strings.json');

const SOURCES = [
	'index.html',
	'src/js/core/',
	'src/js/modules/',
	'src/js/tools/',
	'src/js/config.js',
	'src/js/config-menu.js',
	'src/js/main.js',
	'src/js/libs/popup.js',
	'src/js/libs/ai/ai.js',
];

// ---------------------------------------------------------------- files

function list_files(entry) {
	var full = path.join(ROOT, entry);
	var stat = fs.statSync(full);
	if (stat.isFile()) {
		return [full];
	}
	var files = [];
	for (var item of fs.readdirSync(full, { withFileTypes: true })) {
		var child = path.join(full, item.name);
		if (item.isDirectory()) {
			files.push(...list_files(path.relative(ROOT, child)));
		}
		else if (item.isFile()) {
			files.push(child);
		}
	}
	return files;
}

function read_json(file) {
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function write_json(file, data) {
	fs.writeFileSync(file, JSON.stringify(data, null, 4));
}

function get_languages() {
	return fs.readdirSync(LANG_DIR)
		.filter((name) => /^[a-z]+(-[a-z]+)?\.json$/.test(name) && name != 'empty.json')
		.map((name) => name.replace('.json', ''))
		.sort();
}

function lang_file(lang) {
	return path.join(LANG_DIR, lang + '.json');
}

function compare(a, b) {
	return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------- extraction

const JS_IGNORE = [
	'\\.addEventListener',
	'\\.style\\.',
	'aria-label',
	'\\.font',
	'Path2D\\(',
	'_key = ', //API keys in config.js
	'getResponseHeader\\(',
];
//names of keys in keyboard events
const IGNORE_STRINGS = new Set(['Control', 'Meta', 'OS', 'Dead', 'Unidentified', 'Fn', 'Process']);
const HTML_IGNORE_ATTRIBUTES = [
	'dir', 'lang', 'http-equiv', 'content', 'name', 'rel', 'style', 'onclick', 'type', 'class', 'id',
	'href', 'onchange', 'onKeyUp', 'oninput', 'src', 'aria-label',
];

//endings that are not part of the key: "Opacity:" and "Saving file..." use the key "Opacity" and "Saving file",
//the app adds the ending to the translation (get_translation() in src/js/modules/tools/translate.js)
const KEY_SUFFIX = /(:|\.\.\.|…)$/;

function get_key(string) {
	return string.replace(KEY_SUFFIX, '').trim();
}

const EXPRESSION = '\u0000'; //${...} in a template literal: text around it is built at runtime

const JS_ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

function unescape_js(text) {
	return text.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/g, (all, code) => {
		if (code[0] == 'u' || code[0] == 'x') {
			if (code.length > 1) {
				return String.fromCodePoint(parseInt(code.replace(/[ux{}]/g, ''), 16));
			}
		}
		if (code == '\n' || code == '\r\n') {
			return ''; //line continuation
		}
		return JS_ESCAPES[code] ?? code;
	});
}

/**
 * string literals of JavaScript code, also template literals (${...} becomes EXPRESSION in the text, strings in
 * its code are found too). Comments and regex literals are skipped.
 *
 * @returns {Array<{text: string, line_start: string}>} line_start is the code on the same line before the string
 */
function get_js_strings(content) {
	var result = [];
	var n = content.length;

	//reads code from i, until end, or until "}" that closes the code (when in_expression), returns index after it
	var read_code = (i, in_expression) => {
		var braces = 0;
		var last = ''; //last significant char of code, to tell regex from division
		while (i < n) {
			var c = content[i];
			var next = content[i + 1];
			if (c == '/' && next == '/') {
				while (i < n && content[i] != '\n') i++;
				continue;
			}
			if (c == '/' && next == '*') {
				var end = content.indexOf('*/', i + 2);
				i = end == -1 ? n : end + 2;
				continue;
			}
			if (c == "'" || c == '"' || c == '`') {
				i = read_string(i);
				last = c;
				continue;
			}
			if (c == '/' && (last == '' || '(,=:[!&|?{};+-*%<>~^'.includes(last) || /\breturn\s*$/.test(content.slice(Math.max(0, i - 10), i)))) {
				//regex literal
				i++;
				var in_class = false;
				while (i < n && content[i] != '\n') {
					if (content[i] == '\\') {
						i += 2;
						continue;
					}
					if (content[i] == '[') in_class = true;
					else if (content[i] == ']') in_class = false;
					else if (content[i] == '/' && !in_class) break;
					i++;
				}
				i++;
				last = 'a';
				continue;
			}
			if (c == '{') {
				braces++;
			}
			else if (c == '}') {
				if (in_expression && braces == 0) {
					return i + 1;
				}
				braces--;
			}
			if (/\S/.test(c)) {
				last = c;
			}
			i++;
		}
		return i;
	};

	//reads string literal that starts at i, returns index after it
	var read_string = (i) => {
		var quote = content[i];
		var start = i;
		var text = '';
		i++;
		while (i < n) {
			var c = content[i];
			if (c == '\\') {
				text += content.slice(i, i + 2);
				i += 2;
				continue;
			}
			if (quote == '`' && c == '$' && content[i + 1] == '{') {
				text += EXPRESSION;
				i = read_code(i + 2, true);
				continue;
			}
			if (c == quote) {
				i++;
				break;
			}
			if (quote != '`' && c == '\n') {
				break; //broken string, stop at line end
			}
			text += c;
			i++;
		}
		var line_begin = content.lastIndexOf('\n', start) + 1;
		result.push({
			text: unescape_js(text),
			line_start: content.slice(line_begin, start),
		});
		return i;
	};

	read_code(0, false);
	return result;
}

/**
 * texts of HTML: between tags, and attributes that jquery.translate translates
 */
function get_html_strings(html) {
	var strings = [];
	html = html.replace(/<path.*?\/>/gi, '');
	for (var match of html.matchAll(/\b(title|alt|placeholder)="([^"]*)"/g)) {
		strings.push(match[2]);
	}
	for (var match of html.matchAll(/\b(title|alt|placeholder)='([^']*)'/g)) {
		strings.push(match[2]);
	}
	for (var attribute of HTML_IGNORE_ATTRIBUTES) {
		html = html.replace(new RegExp('\\b' + attribute + '="[^"]*"', 'g'), '');
	}
	for (var match of html.matchAll(/>([^<]{1,200})<[^ ]/g)) {
		strings.push(match[1]);
	}
	return strings;
}

function extract_file(file) {
	var content = fs.readFileSync(file, 'utf8');
	var strings = [];

	content = content.replace(/\/\/no-translate BEGIN[\s\S]+?\/\/no-translate END/gi, '');

	if (/\.m?js$/i.test(file)) {
		var ignore = new RegExp(JS_IGNORE.join('|'));
		for (var item of get_js_strings(content)) {
			if (ignore.test(item.line_start)) {
				continue;
			}
			if (/<[a-z\/][^>]*>/i.test(item.text) == false) {
				strings.push(item.text);
			}
			if (/[<>]|="/.test(item.text)) {
				strings.push(...get_html_strings(item.text));
			}
		}
	}
	else if (/\.html?$/i.test(file)) {
		strings.push(...get_html_strings(content));
	}

	var result = [];
	for (var string of strings) {
		if (string.trim() == '' || string.startsWith('./')) {
			continue;
		}
		string = string.replace(/<[^>]*>/g, ' ').trim();
		result.push(string);
	}
	return result;
}

function is_numeric(string) {
	return /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(string);
}

function is_translatable(string) {
	var bytes = Buffer.byteLength(string);
	if (is_numeric(string)) {
		return false;
	}
	if (bytes < 2) {
		return false; //too short
	}
	if (/[A-Z0-9]/.test(string[0]) == false) {
		return false; //must start with uppercase letter or number
	}
	if (/[0-9]/.test(string[0]) && string.includes(' ') == false) {
		return false;
	}
	if (string.includes('(') && string.includes(')') && string.includes('.')) {
		return false; //function, not text
	}
	if (/[\r\n]/.test(string)) {
		return false; //multi-line
	}
	if (string.includes(EXPRESSION) || /['"] \+ |\+ ['"]/.test(string)) {
		return false; //built at runtime
	}
	if (/^[A-Z][a-z0-9]*[A-Z]\w*$/.test(string) || /^(Ctrl|Alt|Shift)\+\S*$/.test(string) || IGNORE_STRINGS.has(string)) {
		return false; //identifiers, key names and shortcuts
	}
	if (/[a-z]/.test(string) == false) {
		return false; //all caps
	}
	if (string.endsWith(' #')) {
		return false; //prefix of a name with number, like "Group #3"
	}
	if (bytes > 30 && string.includes(' ') == false) {
		return false; //long word without spaces
	}
	return true;
}

/**
 * strings that the app builds at runtime from names in config.TOOLS
 */
async function get_runtime_strings() {
	var module = await import(pathToFileURL(path.join(ROOT, 'src/js/config.js')).href);
	var config = module.default;
	var strings = [];
	var ucfirst = (text) => text.charAt(0).toUpperCase() + text.slice(1);
	for (var tool of config.TOOLS) {
		//Base_shortcuts_class.get_tool_title()
		strings.push(tool.title || ucfirst(tool.name).replace(/_/, ' '));
		for (var key in tool.attributes || {}) {
			//attribute-fields.js: toggle buttons and labels in tool settings
			strings.push(ucfirst(key).replace(/_/g, ' '));
		}
	}
	//GUI_object: labels of object properties, attribute-fields.js adds the colon
	strings.push('Width', 'Height', 'Length', 'Angle', 'Color', 'Opacity', 'Bounds', 'H. Align', 'Auto Kerning', 'Wrap At');
	//titles of layer filters: Effects_common_class, name of file is the type
	for (var file of fs.readdirSync(path.join(ROOT, 'src/js/modules/effects/common'))) {
		strings.push(ucfirst(file.replace(/\.js$/, '')).replace(/-/g, ' '));
	}
	return strings;
}

async function extract_strings() {
	var found = [];
	for (var source of SOURCES) {
		for (var file of list_files(source)) {
			found.push(...extract_file(file));
		}
	}
	found.push(...await get_runtime_strings());
	if (fs.existsSync(EXTRA_FILE)) {
		found.push(...read_json(EXTRA_FILE));
	}

	var strings = new Set();
	for (var string of found) {
		string = string.trim();
		var key = get_key(string);
		if (is_translatable(string) && is_translatable(key)) {
			strings.add(key);
		}
	}
	return [...strings].sort(compare);
}

// ---------------------------------------------------------------- commands

async function command_extract(options) {
	var strings = await extract_strings();
	var old_empty = fs.existsSync(EMPTY_FILE) ? Object.keys(read_json(EMPTY_FILE)) : [];
	var added = strings.filter((s) => old_empty.includes(s) == false);

	var empty = {};
	for (var string of strings) {
		empty[string] = '';
	}
	write_json(EMPTY_FILE, empty);

	var obsolete = new Set();
	for (var lang of get_languages()) {
		var old = read_json(lang_file(lang));
		var data = {};
		for (var string of strings) {
			data[string] = typeof old[string] == 'string' ? old[string] : '';
		}
		//keys that are not in the source any more
		var unused = Object.keys(old).filter((key) => data[key] === undefined).sort(compare);
		for (var key of unused) {
			obsolete.add(key);
			if (!options.prune) {
				data[key] = old[key];
			}
		}
		write_json(lang_file(lang), data);
	}

	console.log(`empty.json: ${strings.length} strings, ${added.length} new.`);
	if (added.length > 0) {
		console.log('\nNew strings:');
		added.forEach((s) => console.log('  + ' + JSON.stringify(s)));
	}
	if (obsolete.size > 0) {
		console.log(`\n${obsolete.size} strings are not found in the source`
			+ (options.prune ? ' and were removed:' : ' (kept, use --prune to remove them):'));
		[...obsolete].sort(compare).forEach((s) => console.log('  - ' + JSON.stringify(s)));
		console.log('\nStrings that are used but built at runtime can be added to tools/i18n/extra-strings.json.');
	}
	console.log('');
	command_status();
}

function command_status() {
	var strings = Object.keys(read_json(EMPTY_FILE));
	var rows = [];
	for (var lang of get_languages()) {
		var data = read_json(lang_file(lang));
		var missing = strings.filter((s) => !data[s]).length;
		var done = strings.length - missing;
		rows.push(`  ${lang.padEnd(4)} ${String(done).padStart(5)} / ${strings.length}   missing ${missing}`);
	}
	console.log('Translated strings:');
	console.log(rows.join('\n'));
}

// ---------------------------------------------------------------- main

async function main() {
	var { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			prune: { type: 'boolean', default: false },
		},
	});
	var options = values;

	var command = positionals[0];
	if (command == 'extract') {
		await command_extract(options);
	}
	else if (command == 'status') {
		command_status();
	}
	else {
		console.log('Usage: node tools/i18n/i18n.mjs <extract [--prune] | status>');
		process.exitCode = 1;
	}
}

main().catch((error) => {
	console.error(error.message || error);
	process.exitCode = 1;
});
