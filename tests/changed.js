/*
 * Runs only smoke tests related to changed files: npm run test:changed [-- options] [-- playwright args]
 *
 * Options:
 *   --base <ref>   compare with this git ref (default: HEAD, i.e. uncommitted changes and new files)
 *   --no-full      never fall back to the full suite, run only tests that were found
 *   --dry          print selected tests and reason, do not run
 * Other arguments go to Playwright, e.g. --workers=1, --list, --headed.
 *
 * Mapping (see get_selection()):
 *   tests/smoke/X.spec.js            whole spec
 *   src/js/modules/D/N.js            menu tests "[D/N.", specs using 'D/N.x' or 'D/N', N.spec.js
 *   src/js/tools/[D/]N.js            "tool: N", specs with activate_tool('N'), N.spec.js, D.spec.js
 *   src/js/config-menu.js            menu tests of targets on changed lines
 *   src/js/config-shortcuts.js       layout.spec.js
 *   src/js/languages/*               language.spec.js
 *   src/js/libs/*, src/js/core/*     specs that mention the file, LIB_SPECS, then modules and tools that import it;
 *                                    nothing found, or imported by core - full suite (unless --no-full)
 *   test setup, webpack, config.js   full suite
 * It is a guess: run the full suite (npm test) before a release.
 */
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = 'src/js/';
const SPEC_DIR = path.join(__dirname, 'smoke');

//files that change everything
const FULL = [
	/^tests\/smoke\/helpers\.js$/, /^playwright\.config\.js$/, /^package(-lock)?\.json$/, /^webpack\.config\.js$/,
	/^src\/js\/(app|main|config)\.js$/, /^src\/index\.html$/,
];

//libs and core files with known specs, used together with specs that mention the file
const LIB_SPECS = {
	'libs/selection-mask': ['selection', 'selection-apply'],
	'core/base-selection-mask': ['selection', 'selection-apply'],
	'core/layers/layer-masks': ['mask', 'layer-masks-select'],
	'core/layers/layer-renderer': ['render', 'clipping', 'group', 'adjustment', 'mask', 'blend-modes'],
	'core/layers/layer-filter-renderer': ['filter-cache', 'filters', 'render'],
	'core/layers/layer-style-renderer': ['style'],
	'libs/layer-mask': ['mask', 'layer-masks-select'],
	'libs/layer-groups': ['group'],
	'libs/layer-styles': ['style'],
	'libs/gradient': ['gradient', 'style', 'psd', 'adjustment'],
	'libs/distance-field': ['style'],
	'libs/psd/': ['psd'],
	'libs/ai/': ['ai'],
	'libs/adjustments': ['adjustment', 'blend-modes'],
	'libs/cube-lut': ['adjustment', 'psd'],
	'libs/live-histogram': ['adjustment'],
	'libs/filters/': ['filters', 'effect-area', 'filter-cache'],
	'libs/filter-cache': ['filter-cache', 'render'],
	'libs/transform-': ['transform'],
	'libs/path': ['pen'],
	'libs/brush-engine': ['brush'],
	'libs/text-direction': ['text'],
	'libs/retouch': ['retouch'],
	'libs/liquify': ['retouch'],
	'libs/file-access': ['file'],
	'libs/data-transfer': ['file'],
	'libs/compare-preview': ['file'],
	'core/base-embed': ['embed'],
	'core/base-document-file': ['file', 'embed', 'autosave'],
	'core/base-autosave': ['autosave'],
	'core/gui/gui-recovery': ['autosave'],
	'libs/document-store': ['autosave'],
	'core/shape-attributes': ['shapes', 'pen'],
	'core/gui/gui-colors': ['colors'],
	'core/components/swatches': ['colors'],
	'core/components/color-': ['colors'],
	'core/gui/gui-history': ['history'],
	'core/gui/gui-actions': ['actions'],
	'core/base-actions': ['actions', 'batch'],
	'libs/batch-window': ['batch', 'embed'],
	'core/gui/gui-layers': ['layers-panel', 'group', 'lock', 'mask', 'layer-masks-select', 'selected-layers', 'style', 'adjustment', 'layout'],
	'core/gui/gui-panels': ['layout'],
	'core/gui/gui-status-bar': ['layout'],
	'core/gui/gui-menu': ['layout', 'touch', 'menu has targets'],
	'core/base-touch': ['touch', 'brush'],
};

function parse_args(argv) {
	var options = { base: 'HEAD', full: true, dry: false, playwright: [] };
	for (var i = 0; i < argv.length; i++) {
		var arg = argv[i];
		if (arg == '--base') options.base = argv[++i];
		else if (arg.startsWith('--base=')) options.base = arg.substring(7);
		else if (arg == '--no-full') options.full = false;
		else if (arg == '--dry') options.dry = true;
		else if (arg != '--') options.playwright.push(arg);
	}
	return options;
}

function git(args) {
	return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
}

function get_changed_files(base) {
	var files = git(['diff', '--name-only', base]).split('\n')
		.concat(git(['ls-files', '--others', '--exclude-standard']).split('\n'));
	return [...new Set(files.map((file) => file.trim()).filter(Boolean))];
}

function escape_regex(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function read(file) {
	return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

var spec_names = fs.readdirSync(SPEC_DIR).filter((file) => file.endsWith('.spec.js'))
	.map((file) => file.replace(/\.spec\.js$/, ''));
var spec_texts = Object.fromEntries(spec_names.map((name) => [name, read(path.join(SPEC_DIR, name + '.spec.js'))]));

function specs_containing(text) {
	return spec_names.filter((name) => spec_texts[name].includes(text));
}

/**
 * reverse imports of src/js: file (without extension, relative to src/js) => files that import it
 */
function get_importers() {
	var result = {};
	var walk = (dir) => {
		for (var entry of fs.readdirSync(path.join(ROOT, SRC, dir), { withFileTypes: true })) {
			var relative = dir + entry.name;
			if (entry.isDirectory()) {
				walk(relative + '/');
				continue;
			}
			if (!entry.name.endsWith('.js')) continue;
			var code = read(path.join(ROOT, SRC, relative));
			var re = /(?:from|import\(|require\()\s*['"](\.{1,2}\/[^'"]+)['"]/g;
			var match;
			while ((match = re.exec(code)) !== null) {
				var target = path.posix.normalize(path.posix.join(dir, match[1])).replace(/\.js$/, '');
				(result[target] = result[target] || new Set()).add(relative.replace(/\.js$/, ''));
			}
		}
	};
	walk('');
	return result;
}

/**
 * @returns {{specs: Set<string>, patterns: Set<string>, full: string[], reasons: string[]}}
 *   specs - whole spec files, patterns - grep patterns of single tests, full - reasons for full suite
 */
function get_selection(files, base) {
	var selection = { specs: new Set(), patterns: new Set(), full: [], reasons: [] };
	var importers = null;

	var add_spec = (name, reason) => {
		if (spec_names.includes(name) && !selection.specs.has(name)) {
			selection.specs.add(name);
			selection.reasons.push(name + '.spec.js: ' + reason);
		}
	};
	var add_pattern = (spec, title_regex, reason) => {
		var pattern = '(?:^|[\\\\/\\s])' + escape_regex(spec + '.spec.js') + '\\s.*' + title_regex;
		if (!selection.patterns.has(pattern)) {
			selection.patterns.add(pattern);
			selection.reasons.push(spec + '.spec.js /' + title_regex + '/: ' + reason);
		}
	};
	var add_module = (module, reason) => {
		//module: "view/grid"
		add_pattern('menu', escape_regex('[' + module + '.'), reason);
		//specs using target 'view/grid.grid' or module 'view/grid'.
		//Menu spec has targets in SKIP list, its tests are selected by pattern above.
		var users = specs_containing("'" + module + '.').concat(specs_containing("'" + module + "'"));
		for (var spec of users) if (spec != 'menu') add_spec(spec, reason);
		add_spec(path.posix.basename(module), reason);
	};
	var add_tool = (tool, reason) => {
		//tool: "transform" or "shapes/rectangle"
		var name = path.posix.basename(tool);
		if (!tool.includes('/')) {
			//files in subfolders are not tools themselves
			add_pattern('tools', escape_regex('tool: ' + name) + '$', reason);
		}
		for (var spec of specs_containing("activate_tool('" + name + "')")) add_spec(spec, reason);
		add_spec(name, reason);
		if (tool.includes('/')) add_spec(tool.split('/')[0], reason);
	};

	for (var file of files) {
		if (FULL.some((re) => re.test(file))) {
			selection.full.push(file);
			continue;
		}
		var spec_match = file.match(/^tests\/smoke\/(.+)\.spec\.js$/);
		if (spec_match) {
			if (fs.existsSync(path.join(ROOT, file))) add_spec(spec_match[1], 'changed');
			continue;
		}
		if (file.startsWith('src/css/')) {
			add_spec('layout', file);
			continue;
		}
		if (!file.startsWith(SRC)) {
			continue; //docs, dist, other tools
		}
		var src = file.substring(SRC.length);
		var reason = src;

		if (src == 'config-menu.js') {
			var diff = git(['diff', '-U0', base, '--', file]);
			var targets = [...new Set([...diff.matchAll(/^[+-].*target:\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]))];
			for (var target of targets) add_pattern('menu', escape_regex('[' + target), reason);
			add_pattern('menu', 'menu has targets', reason);
		}
		else if (src == 'config-shortcuts.js') {
			add_spec('layout', reason);
		}
		else if (src.startsWith('languages/')) {
			add_spec('language', reason);
		}
		else if (/^modules\/.+\.js$/.test(src)) {
			add_module(src.replace(/^modules\//, '').replace(/\.js$/, ''), reason);
		}
		else if (/^tools\/.+\.js$/.test(src)) {
			add_tool(src.replace(/^tools\//, '').replace(/\.js$/, ''), reason);
		}
		else if (/^(libs|core|actions)\//.test(src)) {
			var key = src.replace(/\.js$/, '');
			var found = selection.reasons.length;
			for (var prefix in LIB_SPECS) {
				if (!key.startsWith(prefix)) continue;
				for (var name of LIB_SPECS[prefix]) {
					if (spec_names.includes(name)) add_spec(name, reason);
					else add_pattern('menu', escape_regex(name), reason);
				}
			}
			for (var spec of specs_containing(key)) add_spec(spec, reason + ' (mentioned)');

			//users of the file: modules and tools, through libs; core user means everything.
			//Not for core: almost everything uses it.
			importers = importers || get_importers();
			var is_core = key.startsWith('core/') || key.startsWith('actions/');
			var queue = is_core ? [] : [key], seen = new Set(queue), used_by_core = null;
			while (queue.length > 0) {
				var current = queue.shift();
				for (var user of importers[current] || []) {
					if (seen.has(user)) continue;
					seen.add(user);
					if (user.startsWith('modules/')) add_module(user.substring(8), reason + ' (used by ' + user + ')');
					else if (user.startsWith('tools/')) add_tool(user.substring(6), reason + ' (used by ' + user + ')');
					else if (user.startsWith('core/') || /^(app|main|config)$/.test(user)) used_by_core = used_by_core || user;
					else queue.push(user);
				}
			}
			if (is_core) {
				selection.full.push(file + ' (core)');
			}
			else if (used_by_core) {
				selection.full.push(file + ' (used by ' + used_by_core + ')');
			}
			else if (selection.reasons.length == found) {
				selection.full.push(file + ' (no related tests found)');
			}
		}
		else {
			selection.full.push(file + ' (unknown)');
		}
	}
	return selection;
}

function main() {
	var options = parse_args(process.argv.slice(2));
	var files = get_changed_files(options.base);
	if (files.length == 0) {
		console.log('No changes against ' + options.base + '.');
		return;
	}
	var selection = get_selection(files, options.base);
	var args = ['test'];

	console.log('Changed files (' + options.base + '): ' + files.length);
	if (selection.full.length > 0 && options.full) {
		console.log('Full suite, because of:\n  ' + selection.full.join('\n  '));
	}
	else {
		if (selection.full.length > 0) {
			console.log('Not running full suite (--no-full), these may affect any test:\n  ' + selection.full.join('\n  '));
		}
		if (selection.reasons.length == 0) {
			console.log('No related tests.');
			return;
		}
		console.log('Tests:\n  ' + selection.reasons.join('\n  '));
		var patterns = [...selection.specs].map((name) => '(?:^|[\\\\/\\s])' + escape_regex(name + '.spec.js') + '\\s')
			.concat([...selection.patterns]);
		args.push('--grep', patterns.join('|'));
	}
	if (options.dry) {
		return;
	}
	args = args.concat(options.playwright);
	var cli = require.resolve('@playwright/test/cli', { paths: [ROOT] });
	var child = spawn(process.execPath, [cli].concat(args), { cwd: ROOT, stdio: 'inherit' });
	child.on('exit', (code) => process.exit(code == null ? 1 : code));
}

if (require.main === module) {
	main();
}
module.exports = { get_selection };
