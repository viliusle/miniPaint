#!/usr/bin/env node
/**
 * Licenses of third party code that is part of the app.
 *
 *   npm run licenses              fails if a package has license that is not allowed (GPL...), or the file is outdated
 *   npm run licenses -- --write   updates THIRD-PARTY-LICENSES.txt
 *
 * Checks "dependencies" of package.json with everything they need, and packages of BUNDLED. Other development tools are
 * not part of the app. Code copied into src/ is listed in COPIED by hand, text of its license is in this folder.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUTPUT = path.join(ROOT, 'THIRD-PARTY-LICENSES.txt');

//app is MIT: only licenses that let everyone use it that way
const ALLOWED = ['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Zlib'];

//development packages that add their own code to the bundle
const BUNDLED = ['webpack', 'css-loader', 'style-loader'];

//packages without file of license: text is in this folder, or null if author does not provide it
const MISSING_TEXTS = {
	'gif.js.optimized': 'gif.js.txt',
	'onnxruntime-web': 'onnxruntime.txt',
	'onnxruntime-common': 'onnxruntime.txt',
	'guid-typescript': null,
};

const COPIED = [
	{ name: 'gif.js (src/js/libs/gifjs)', license: 'MIT', url: 'https://github.com/jnordberg/gif.js', file: 'gif.js.txt' },
	{ name: 'ImageFilters.js', license: 'MIT', url: 'https://github.com/arahaya/ImageFilters.js', file: 'imagefilters.txt' },
	{ name: 'glfx.js', license: 'MIT', url: 'https://github.com/evanw/glfx.js', file: 'glfx.txt' },
	{ name: 'translate.js', license: 'MIT', url: 'https://github.com/jorgejeferson/translate.js', file: 'jquery.translate.txt' },
	{ name: 'Intersection.js', license: 'MIT', url: 'https://github.com/rawify/Intersection.js', file: 'intersection.txt' },
	{ name: 'CSSgram (values of photo filters)', license: 'MIT', url: 'https://github.com/una/CSSgram', file: 'cssgram.txt' },
	{ name: 'Bootstrap Icons (some icons)', license: 'MIT', url: 'https://github.com/twbs/icons', file: 'bootstrap-icons.txt' },
	{ name: 'libavif (in @jsquash/avif)', license: 'BSD-2-Clause', url: 'https://github.com/AOMediaCodec/libavif', file: 'libavif.txt' },
	{ name: 'libaom (in @jsquash/avif)', license: 'BSD-2-Clause', url: 'https://aomedia.googlesource.com/aom/', file: 'libaom.txt' },
	{ name: 'Real-ESRGAN (AI model)', license: 'BSD-3-Clause', url: 'https://github.com/xinntao/Real-ESRGAN',
		file: '../../src/js/libs/ai/models/LICENSE-realesr.txt' },
];

/** place of package in node_modules, as Node.js would find it from other package */
function resolve_package(packages, name, from) {
	var parts = from.split(/\/?node_modules\//).slice(1);
	for (var i = parts.length; i >= 0; i--) {
		var key = [...parts.slice(0, i), name].map((part) => 'node_modules/' + part).join('/');
		if (packages[key] != null) {
			return key;
		}
	}
	return null;
}

/** @returns {string[]} places of packages that are part of the app */
function get_packages() {
	var packages = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages;
	var found = new Set();
	var queue = Object.keys(packages[''].dependencies).map((name) => [name, '']);
	while (queue.length > 0) {
		var [name, from] = queue.shift();
		var key = resolve_package(packages, name, from);
		if (key == null || found.has(key)) {
			continue; //optional package that is not installed, or already checked
		}
		found.add(key);
		queue.push(...Object.keys({ ...packages[key].dependencies, ...packages[key].optionalDependencies }).map((item) => [item, key]));
	}
	//only their own code gets to the bundle, not their dependencies
	BUNDLED.forEach((name) => found.add('node_modules/' + name));
	return [...found].sort();
}

/** "(MIT AND Zlib)": all must be allowed, "(MIT OR GPL-3.0)": one is enough */
function is_allowed(license) {
	return license.replace(/[()]/g, '').split(' OR ')
		.some((option) => option.split(' AND ').every((item) => ALLOWED.includes(item.trim())));
}

function read_text(file) {
	return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
}

function get_package(key, errors) {
	var folder = path.join(ROOT, key);
	var data = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
	var license = typeof data.license == 'string' ? data.license : data.license?.type;
	if (!license) {
		errors.push(data.name + ': package.json has no license, check it by hand');
	}
	else if (!is_allowed(license)) {
		errors.push(data.name + ': license is not allowed: ' + license);
	}
	var texts = fs.readdirSync(folder).filter((file) => /^(licen[sc]e|notice)/i.test(file))
		.map((file) => read_text(path.join(folder, file)));
	if (texts.length == 0) {
		var file = MISSING_TEXTS[data.name];
		if (file === undefined) {
			errors.push(data.name + ': package has no file of license, add it to MISSING_TEXTS');
		}
		texts = [file ? read_text(path.join(HERE, file)) : 'Package has no text of license.'];
	}
	return { name: data.name + ' ' + data.version, license: license, url: 'https://www.npmjs.com/package/' + data.name,
		text: texts.join('\n\n') };
}

function get_output(items) {
	var line = '='.repeat(80);
	return 'miniPaint is released under the MIT license (MIT-LICENSE.txt). It includes third party code listed below.\n'
		+ 'This file is made by: npm run licenses -- --write\n\n'
		+ items.map((item) => [line, item.name, 'License: ' + item.license, item.url, line, '', item.text, '', ''].join('\n')).join('\n');
}

var errors = [];
var items = get_packages().map((key) => get_package(key, errors));
for (var item of COPIED) {
	if (!is_allowed(item.license)) {
		errors.push(item.name + ': license is not allowed: ' + item.license);
	}
	items.push({ ...item, text: read_text(path.join(HERE, item.file)) });
}
if (errors.length == 0) {
	var output = get_output(items);
	if (process.argv.includes('--write')) {
		fs.writeFileSync(OUTPUT, output);
	}
	else if (!fs.existsSync(OUTPUT) || fs.readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n') != output.replace(/\r\n/g, '\n')) {
		errors.push('THIRD-PARTY-LICENSES.txt is outdated, run: npm run licenses -- --write');
	}
}
if (errors.length > 0) {
	console.error(errors.join('\n'));
	process.exitCode = 1;
}
else {
	console.log(items.length + ' items, all licenses are allowed.');
}
