/*
 * Letters of text, and their order in lines with right to left text (Hebrew, Arabic).
 *
 * Text tool draws letters one by one, so it needs to know place of each letter, and form of Arabic letters: they look
 * different when they are joined. Order follows Unicode Bidirectional Algorithm (https://unicode.org/reports/tr9/), without
 * embedding and isolate characters.
 */

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const ARABIC = /[\u0600-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/;
const ARABIC_DIGIT = /[\u0660-\u0669]/;
const DIGIT = /[0-9\u06f0-\u06f9]/;
const LETTER = /\p{L}/u;
const BRACKETS = { '(': ')', '[': ']', '{': '}', '\u00ab': '\u00bb', '<': '>' };

//Arabic letters that are joined, these of them that are not joined with the next letter, and letters that are never joined
const JOINS = /[\u0620-\u064a\u066e-\u06d3\u06d5\u06ee\u06ef\u06fa-\u06fc\u06ff\u0750-\u077f]/;
const JOINS_PREVIOUS = /[\u0622-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5\u06ee\u06ef\u0759-\u075b\u076b\u076c\u0771\u0773\u0774\u0778\u0779]/;
const JOINS_NONE = /\u0621|\u0670|\u0674/;
const LAM = '\u0644';
const ALEF = /[\u0622\u0623\u0625\u0627]/;
const JOINER = '\u200d';

const segmenter = typeof Intl.Segmenter == 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const letters_cache = new Map();

/**
 * Splits text into letters that user sees: emoji and letter with combining marks have several characters.
 *
 * @param {string} text
 * @returns {string[]} cached, do not change it
 */
export function split_letters(text) {
	if (!/[^\x20-\u02ff]/.test(text)) {
		return text.split('');
	}
	var letters = letters_cache.get(text);
	if (letters == undefined) {
		letters = segmenter ? Array.from(segmenter.segment(text), (item) => item.segment) : Array.from(text);
		if (letters_cache.size > 500) {
			letters_cache.clear();
		}
		letters_cache.set(text, letters);
	}
	return letters;
}

/**
 * @param {string} text
 * @returns {boolean} true if text has right to left letters
 */
export function has_rtl(text) {
	return RTL.test(text);
}

export function is_arabic(letter) {
	return letter != undefined && ARABIC.test(letter[0]);
}

function joins_previous(letter) {
	return letter != undefined && JOINS.test(letter[0]) && !JOINS_NONE.test(letter[0]);
}

function joins_next(letter) {
	return joins_previous(letter) && !JOINS_PREVIOUS.test(letter[0]);
}

/**
 * Splits part of line into pieces that are drawn at once: letter, or lam and alef, which have common shape.
 *
 * @param {string} text
 * @param {string} before text of line before this part, letters are joined with it
 * @param {string} after
 * @returns {{text: string, shape: string}[]} shape - text to draw
 */
export function get_glyphs(text, before = '', after = '') {
	var letters = split_letters(text);
	if (!ARABIC.test(text)) {
		return letters.map((letter) => ({ text: letter, shape: letter }));
	}
	var result = [];
	for (var i = 0; i < letters.length; i++) {
		var letter = letters[i];
		var previous = i > 0 ? letters[i - 1] : split_letters(before).at(-1);
		var shape = letter;
		var last = letter;
		if (letter[0] == LAM && letters[i + 1] != undefined && ALEF.test(letters[i + 1][0])) {
			i++;
			last = letters[i];
			shape += last;
		}
		var next = i + 1 < letters.length ? letters[i + 1] : split_letters(after)[0];
		var glyph = { text: shape, shape };
		if (joins_next(previous) && joins_previous(letter)) {
			glyph.shape = JOINER + glyph.shape;
		}
		if (joins_next(last) && joins_previous(next)) {
			glyph.shape += JOINER;
		}
		result.push(glyph);
	}
	return result;
}

/**
 * type of letter: R, L, EN (number), AN (number in Arabic text), ES, CS (separators in numbers), ET (currency, percent),
 * N (other)
 */
function get_type(letter) {
	if (letter == '\u200e') return 'L';
	if (letter == '\u200f') return 'R';
	if (ARABIC_DIGIT.test(letter[0])) return 'AN';
	if (DIGIT.test(letter[0])) return 'EN';
	if (letter == '+' || letter == '-') return 'ES';
	if (/^[,.:/\u00a0\u060c]$/.test(letter)) return 'CS';
	if (/^[#$%\u00a2-\u00a5\u00b0\u20a0-\u20cf\u066a]$/.test(letter)) return 'ET';
	if (/^[\u061b\u061f]/.test(letter) || RTL.test(letter[0])) return 'R';
	return LETTER.test(letter) ? 'L' : 'N';
}

/**
 * @param {string[]} letters line of text
 * @param {boolean} is_rtl direction of text
 * @returns {number[]} level of each letter, odd - right to left
 */
export function get_levels(letters, is_rtl) {
	var base = is_rtl ? 'R' : 'L';
	var types = letters.map(get_type);
	var count = types.length;

	//numbers
	var strong = base;
	var is_after_arabic = false;
	for (let i = 0; i < count; i++) {
		if (types[i] == 'L' || types[i] == 'R') {
			is_after_arabic = types[i] == 'R' && is_arabic(letters[i]);
		}
		else if (types[i] == 'EN' && is_after_arabic) {
			types[i] = 'AN';
		}
	}
	for (let i = 1; i < count - 1; i++) {
		if (types[i - 1] == types[i + 1] && (types[i] == 'CS' && ['EN', 'AN'].includes(types[i - 1])
			|| types[i] == 'ES' && types[i - 1] == 'EN')) {
			types[i] = types[i - 1];
		}
	}
	for (let i = 0; i < count; i++) {
		if (types[i] == 'ET') {
			let end = i;
			while (types[end] == 'ET') end++;
			types.fill(types[i - 1] == 'EN' || types[end] == 'EN' ? 'EN' : 'N', i, end);
		}
	}
	for (let i = 0; i < count; i++) {
		if (types[i] == 'ES' || types[i] == 'CS') {
			types[i] = 'N';
		}
		else if (types[i] == 'L' || types[i] == 'R') {
			strong = types[i];
		}
		else if (types[i] == 'EN' && strong == 'L') {
			types[i] = 'L';
		}
	}

	//brackets have the same direction as text in them
	var get_direction = (type) => type == 'L' || type == 'N' ? type : 'R';
	var pairs = [];
	var opened = [];
	letters.forEach((letter, i) => {
		if (types[i] != 'N') {
			return;
		}
		if (BRACKETS[letter] != undefined) {
			opened.push(i);
			return;
		}
		for (let j = opened.length - 1; j >= 0; j--) {
			if (BRACKETS[letters[opened[j]]] == letter) {
				pairs.push([opened[j], i]);
				opened.length = j;
				break;
			}
		}
	});
	pairs.sort((a, b) => a[0] - b[0]);
	for (const [start, end] of pairs) {
		const inside = types.slice(start + 1, end).map(get_direction).filter((type) => type != 'N');
		if (inside.length == 0) {
			continue;
		}
		let direction = base;
		if (!inside.includes(base)) {
			const before = types.slice(0, start).map(get_direction).filter((type) => type != 'N').pop() || base;
			direction = before != base ? before : base;
		}
		types[start] = types[end] = direction;
	}

	//spaces and punctuation: same as text around them
	for (let i = 0; i < count; i++) {
		if (types[i] == 'N') {
			let end = i;
			while (types[end] == 'N') end++;
			const before = i > 0 ? get_direction(types[i - 1]) : base;
			const after = end < count ? get_direction(types[end]) : base;
			types.fill(before == after ? before : base, i, end);
			i = end;
		}
	}

	return types.map((type) => {
		if (type == 'R') return 1;
		return type == 'L' && !is_rtl ? 0 : 2;
	});
}

/**
 * @param {string[]} letters visible line, part of text line if it is wrapped
 * @param {number[]} levels of these letters
 * @param {boolean} is_rtl
 * @returns {number[]} indexes of letters, from left to right
 */
export function get_visual_order(letters, levels, is_rtl) {
	levels = levels.slice();
	for (let i = levels.length - 1; i >= 0 && /^\s$/.test(letters[i]); i--) {
		//spaces at the end of line
		levels[i] = is_rtl ? 1 : 0;
	}
	var order = levels.map((level, i) => i);
	for (let level = Math.max(0, ...levels); level > 0; level--) {
		for (let i = 0; i < order.length; i++) {
			let end = i;
			while (end < order.length && levels[order[end]] >= level) end++;
			if (end > i) {
				order.splice(i, end - i, ...order.slice(i, end).reverse());
				i = end;
			}
		}
	}
	return order;
}
