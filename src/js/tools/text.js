import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_selection_class from './../core/base-selection.js';
import Base_layers_class from './../core/base-layers.js';
import GUI_tools_class from './../core/gui/gui-tools.js';
import Helper_class from './../libs/helpers.js';
import Dialog_class from './../libs/popup.js';
import { split_letters, get_glyphs, get_levels, get_visual_order, has_rtl, is_arabic } from './../libs/text-direction.js';
import WebFont from 'webfontloader';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * TODO
 * - Add leading, superscript, subscript
 * - Implement vertical text direction; currently partial implementation
 * - Allow search & add google fonts
 */

// Default text styling
// WARNING - changing this could break backwards compatibility!
// Defaults aren't saved in text layer in order to reduce data size and increase meta comparison performance.
export const metaDefaults = {
	size: 40,
	family: 'Arial',
	kerning: 0,
	leading: 0,
	bold: false,
	italic: false,
	underline: false,
	strikethrough: false,
	fill_color: '#008800',
	stroke_size: 0,
	stroke_color: '#000000'
};

// Global map of font name to font metrics information.
const fontMetricsMap = new Map();
const layerEditors = new WeakMap();
const fontLoadPromiseMap = new Map();
const fontLoadMap = new Map();
fontLoadMap.set('Arial', true);
fontLoadMap.set('Courier', true);
fontLoadMap.set('Impact', true);
fontLoadMap.set('Helvetica', true);
fontLoadMap.set('Monospace', true);
fontLoadMap.set('Tahoma', true);
fontLoadMap.set('Times New Roman', true);
fontLoadMap.set('Verdana', true);

//names that are keywords in css, they work only without quotes
const GENERIC_FONTS = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui'];

/**
 * @param {string} family
 * @param {number} size
 * @param {object} style bold, italic
 * @returns {string} css font. Name is quoted: without it names with digits, like "Press Start 2P", are not valid.
 */
function get_css_font(family, size, style = {}) {
	if (!GENERIC_FONTS.includes(family.toLowerCase()) && !/[",]/.test(family)) {
		family = '"' + family + '"';
	}
	return (style.italic ? 'italic ' : '') + (style.bold ? 'bold ' : '') + size + 'px ' + family;
}

function load_font_family({ family, variants }, successCallback) {
	if (fontLoadMap.get(family) == null) {
		fontLoadMap.set(family, false);
		const loadPromise = new Promise((resolve, reject) => {
			WebFont.load({
				google: {
					families: [family + (variants ? ':' + variants.join(',') : '')]
				},
				fontactive: (family) => {
					fontLoadMap.set(family, true);
					fontLoadPromiseMap.delete(family);
					resolve();
				},
				fontinactive: (family) => {
					alertify.error('Font ' + family + ' could not be loaded.');
					fontLoadPromiseMap.delete(family);
					reject();
				}
			});
		});
		fontLoadPromiseMap.set(family, loadPromise);
	}
	if (successCallback) {
		const loadPromise = fontLoadPromiseMap.get(family);
		if (loadPromise) {
			loadPromise.then(successCallback);
		} else if (fontLoadMap.get(family) == true) {
			requestAnimationFrame(() => {
				successCallback();
			});
		}
	}
}

/**
 * loads font, if it is not loaded yet
 *
 * @param {string} family
 * @param {int} timeout ms
 * @returns {Promise<boolean>} true if font can be used
 */
export function wait_font(family, timeout) {
	if (fontLoadMap.get(family) === true) {
		return Promise.resolve(true);
	}
	const variants = config.user_fonts[family] ? config.user_fonts[family].variants : undefined;
	load_font_family({ family, variants });
	const loadPromise = fontLoadPromiseMap.get(family);
	if (!loadPromise) {
		// Failed before
		return Promise.resolve(false);
	}
	return Promise.race([
		loadPromise.then(() => true, () => false),
		new Promise((resolve) => setTimeout(() => resolve(false), timeout)),
	]);
}

/**
 * The canvas's native font metrics implementation doesn't really give us enough information...
 */
const kerningTestCanvas = document.createElement('canvas');
kerningTestCanvas.width = 10;
kerningTestCanvas.height = 10;
kerningTestCanvas.style = 'font-kerning: normal; text-rendering: optimizeLegibility;';
const kerningTestCtx = kerningTestCanvas.getContext('2d');
class Font_metrics_class {
	constructor(family, size) {
		this.family = family || (family = "Arial");
		this.size = parseInt(size) || (size = 12);
		this.kerningMap = new Map();

		// Preparing container
		const line = document.createElement('div');
		const body = document.body;
		line.style.position = 'absolute';
		line.style.whiteSpace = 'nowrap';
		line.style.font = get_css_font(family, size);
		body.appendChild(line);

		// Now we can measure width and height of the letter
		const text = '——————————'; // 10 symbols to be more accurate with width
		line.innerHTML = text;
		this.width = line.offsetWidth / text.length;
		this.height = line.offsetHeight;

		// Now creating 1px sized item that will be aligned to baseline
		// to calculate baseline shift
		const baseline = document.createElement('span');
		baseline.style.display = 'inline-block';
		baseline.style.overflow = 'hidden';
		baseline.style.width = '1px';
		baseline.style.height = '1px';
		line.appendChild(baseline);

		// Baseline is important for positioning text on canvas
		this.baseline = baseline.offsetTop + baseline.offsetHeight;

		document.body.removeChild(line);
	}

	/**
	 * Attempts to determine the height of a letter via pixel comparison
	 * @param {string} letter - The letter to check
	 * @param {string} [baseline] - Baseline position override
	 */
	calculate_letter_bounds(letter, baseline) {
		baseline = baseline || 'alphabetic'
		kerningTestCanvas.width = this.width;
		kerningTestCanvas.height = this.height;
		kerningTestCtx.clearRect(0, 0, this.width, this.height);
		kerningTestCtx.font = get_css_font(this.family, this.size);
		kerningTestCtx.textAlign = 'left';
		kerningTestCtx.textBaseline = baseline;
		kerningTestCtx.fillStyle = '#000000';
		kerningTestCtx.fillText(letter, 0, baseline === 'alphabetic' ? this.baseline : 0);
		const pixels = kerningTestCtx.getImageData(0, 0, this.width, this.height).data;
		const pixelLength = pixels.length;
		let start = 0;
		let end = this.height;
		for (let i = 0; i < pixelLength; i += 4) {
			if (pixels[i + 3] !== 0) {
				start = Math.floor(i / 4 / this.width);
				break;
			}
		}
		for (let i = pixelLength - 4; i >= 0; i -= 4) {
			if (pixels[i + 3] !== 0) {
				end = Math.floor(i / 4 / this.width);
				break;
			}
		}
		kerningTestCanvas.width = 10;
		kerningTestCanvas.height = 10;
		return {
			top: start,
			bottom: end,
			height: end - start
		}
	}

	/**
	 * Calculate the kerning offset between two letters.
	 * @param {string} letter1
	 * @param {string} letter2
	 * @param {object} style - bold, italic
	 * @returns {number} offset that should be used to draw the 2nd letter
	 */
	get_kerning_offset(letter1, letter2, style = {}) {
		const font = get_css_font(this.family, this.size, style);
		const key = font + '|' + letter1 + '|' + letter2;
		let offset = this.kerningMap.get(key);
		if (offset == null) {
			kerningTestCtx.font = font;
			offset = kerningTestCtx.measureText(letter1 + letter2).width - (kerningTestCtx.measureText(letter1).width + kerningTestCtx.measureText(letter2).width);
			this.kerningMap.set(key, offset);
		}
		return offset;
	}
}

/**
 * This class's job is to store and modify the internal JSON format of a text layer.
 */
class Text_document_class {
	constructor() {
		this.lines = [];
		this.on_change = null;

		// If user edits params while no selection, queue meta insertion for next type.
		this.queuedMetaChanges = null;
	}

	/**
	 * Returns the number of lines in the document.
	 */
	get_line_count() {
		return this.lines.length;
	}

	/**
	 * Returns the length of a given line
	 * @param {number} lineNumber - The number of the line to get the length of
	 */
	get_line_character_count(lineNumber) {
		return this.get_line_text(lineNumber).length;
	}
	
	/**
	 * Returns the text string at a given line (ignores formatting).
	 * @param {number} lineNumber - The number of the line to get the text from
	 */
	get_line_text(lineNumber) {
		let lineText = '';
		for (let i = 0; i < this.lines[lineNumber].length; i++) {
			lineText += this.lines[lineNumber][i].text;
		}
		return lineText;
	}
	
	/**
	 * Returns position of the nearest letter edge, position can not be inside of emoji.
	 * @param {number} line
	 * @param {number} character
	 * @param {number} direction - -1 previous letter, 1 next letter, 0 only fixes position that is inside of letter
	 */
	get_letter_edge(line, character, direction) {
		let start = 0;
		for (const letter of split_letters(this.get_line_text(line))) {
			const end = start + letter.length;
			if (direction === 0 && character === start) {
				return start;
			}
			if (direction > 0 ? end > character : end >= character) {
				return direction < 0 ? start : end;
			}
			start = end;
		}
		return start;
	}

	/**
	 * Returns the position of the end of the the word at the line/character provided
	 * @param {number} line - The reference line number (0 indexed) 
	 * @param {number} character - The reference character position (0 indexed)
	 * @param {boolean} noJump - Dont jump to the next word if at the end of current one
	 */
	get_word_end_position(line, character, noJump) {
		let newLine = line;
		let newCharacter = character;
		let fullText = this.get_line_text(newLine);
		if (character === fullText.length && newLine < this.lines.length - 1) {
			if (noJump) {
				return { line, character };
			}
			newLine += 1;
			character = 0;
			fullText = this.get_line_text(newLine);
		}
		const text = fullText.slice(character);
		if (noJump && text[0] === ' ') {
			return { line, character };
		}
		for (let i = 1; i < text.length; i++) {
			if (text[i] === ' ') {
				newCharacter = character + i;
				break;
			}
		}
		if (newCharacter === character) {
			newCharacter = fullText.length + 1;
		}
		return {
			line: newLine,
			character: newCharacter
		}
	}

	/**
	 * Returns the position of the start of the the word at the line/character provided
	 * @param {number} line - The reference line number (0 indexed) 
	 * @param {number} character - The reference character position (0 indexed)
	 * @param {boolean} noJump - Dont jump to the next word if at the end of current one
	 */
	get_word_start_position(line, character, noJump) {
		let newLine = line;
		let newCharacter = character;
		let isWrap = false;
		if (character === 0 && newLine > 0) {
			if (noJump) {
				return { line, character };
			}
			isWrap = true;
			newLine -= 1;
		}
		const fullText = this.get_line_text(newLine);
		if (isWrap) {
			character = fullText.length;
		}
		const text = fullText.slice(0, character);
		if (noJump && text[text.length - 1] === ' ') {
			return { line, character };
		}
		for (let i = -1; i >= -text.length; i--) {
			if (text[i + text.length - 1] === ' ') {
				newCharacter = character + i;
				break;
			}
		}
		if (newCharacter === character) {
			newCharacter = 0;
		}
		return {
			line: newLine,
			character: newCharacter
		}
	}
	
	/**
	 * Determine if the metadata (formatting) of two text spans is the same, usually used to determine if the spans can be merged together.
	 */
	is_same_span_meta(meta1, meta2) {
		const meta1Keys = Object.keys(meta1).sort();
		const meta2Keys = Object.keys(meta2).sort();
		if (meta1Keys.length !== meta2Keys.length) {
			return false;
		}
		for (let i = 0; i < meta1Keys.length; i++) {
			if (meta1Keys[i] !== meta2Keys[i]) {
				return false;
			}
			const meta1Value = meta1[meta1Keys[i]];
			const meta2Value = meta2[meta2Keys[i]];
			if (JSON.stringify(meta1Value) !== JSON.stringify(meta2Value)) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Inserts a span with empty text in the document at the specified line and character position
	 * @param {number} line - The line number to insert at (0 indexed) 
	 * @param {number} character - The character position to insert at (0 indexed)
	 * @param {object} meta - Metadata to associate with span
	 */
	insert_empty_span(line, character, meta) {
		let insertedSpan = null;
		const lineDef = this.lines[line];
		let newLine = [];
		let spanStartCharacter = 0;
		let wasInserted = false;
		for (let span of lineDef) {
			if (!wasInserted && character >= spanStartCharacter && character <= spanStartCharacter + span.text.length) {
				let textBefore = span.text.slice(0, character - spanStartCharacter);
				let textAfter = span.text.slice(character - spanStartCharacter);
				if (textBefore.length > 0) {
					newLine.push({
						text: textBefore,
						meta: JSON.parse(JSON.stringify(span.meta))
					});
				}
				const newMeta = JSON.parse(JSON.stringify(span.meta));
				for (let metaKey in meta) {
					newMeta[metaKey] = meta[metaKey];
				}
				insertedSpan = {
					text: '',
					meta: newMeta
				};
				newLine.push(insertedSpan);
				if (textAfter.length > 0) {
					newLine.push({
						text: textAfter,
						meta: JSON.parse(JSON.stringify(span.meta))
					});
				}
				wasInserted = true;
			} else {
				newLine.push(span);
			}
			spanStartCharacter += span.text.length;
		}
		this.lines[line] = newLine;
		return insertedSpan;
	}
	
	/**
	 * Inserts a text string in the document at the specified line and character position
	 * @param {string} text - The text string to insert
	 * @param {number} line - The line number to insert at (0 indexed) 
	 * @param {number} character - The character position to insert at (0 indexed)
	 */
	insert_text(text, line, character) {

		let insertedSpan;
		if (this.queuedMetaChanges) {
			insertedSpan = this.insert_empty_span(line, character, this.queuedMetaChanges);
			this.queuedMetaChanges = null;
		}

		const insertLine = this.lines[line];
		const textHasNewline = text.includes('\n');
		let characterCount = 0;
		let modifyingSpan = null;
		let previousSpans = [];
		let nextSpans = [];
		let newLine = line;
		let newCharacter = character;

		// Insert text into span at specified line/character
		for (let i = 0; i < insertLine.length; i++) {
			const span = insertLine[i];
			const spanLength = span.text.length;
			if (!modifyingSpan && (character > characterCount || character === 0) && character <= characterCount + spanLength) {
				if (character === characterCount + spanLength && insertLine[i + 1] && insertLine[i + 1].text === '') {
					// Empty span has style for this text, current one stays before it
					previousSpans.push(span);
					characterCount += spanLength;
					i++;
					modifyingSpan = insertLine[i];
				} else {
					modifyingSpan = span;
				}
				const textIdx = character - characterCount;
				modifyingSpan.text = modifyingSpan.text.slice(0, textIdx) + text + modifyingSpan.text.slice(textIdx);
				if (!textHasNewline) {
					newCharacter = characterCount + textIdx + text.length;
					break;
				}
			} else if (textHasNewline) {
				if (modifyingSpan) {
					nextSpans.push(span);
				} else {
					previousSpans.push(span);
				}
			}
			characterCount += insertLine[i].text.length;
		}

		// Create new lines if newline character was used
		if (textHasNewline && modifyingSpan) {
			const modifiedSpans = [];
			const textLines = modifyingSpan.text.split('\n');
			for (let i = 0; i < textLines.length; i++) {
				modifiedSpans.push({
					meta: JSON.parse(JSON.stringify(modifyingSpan.meta)),
					text: textLines[i]
				});
			}
			this.lines[line] = [...previousSpans, modifiedSpans.shift()];
			for (let i = 0; i < modifiedSpans.length; i++) {
				if (i === modifiedSpans.length - 1) {
					if (!modifiedSpans[i].text && nextSpans.length > 0) {
						this.lines.splice(line + i + 1, 0, nextSpans);
					} else {
						this.lines.splice(line + i + 1, 0, [modifiedSpans[i], ...nextSpans]);
					}
					newLine = line + i + 1;
					newCharacter = text.length - 1 - text.lastIndexOf('\n');
				} else {
					this.lines.splice(line + i + 1, 0, [modifiedSpans[i]]);
				}
			}
		}

		// Notify change
		if (this.on_change) {
			this.on_change(this.lines);
		}

		// Return end position
		return {
			line: newLine,
			character: newCharacter
		};
	}
	
	/**
	 * Deletes text withing the specified range
	 * @param {number} startLine - The starting line of the text range
	 * @param {number} startCharacter - The character position at the starting line of the text range
	 * @param {number} endLine - The ending line of the text range
	 * @param {number} endCharacter - The character position at the ending line of the text range
	 */
	delete_range(startLine, startCharacter, endLine, endCharacter) {
		// Check bounds
		startLine >= 0 || (startLine = 0);
		startCharacter >= 0 || (startCharacter = 0);
		endLine < this.lines.length || (endLine = this.lines.length - 1);
		const endLineCharacterCount = this.get_line_character_count(endLine);
		endCharacter <= endLineCharacterCount || (
			endCharacter = endLineCharacterCount
		);

		// Early return if there's nothing to delete
		if (startLine === endLine && startCharacter === endCharacter) {
			return {
				line: startLine,
				character: startCharacter
			};
		}

		// Get spans in start line before range
		const beforeSpans = [];
		const afterSpans = [];
		let characterCount = 0;
		let startSpan = null;
		let startSpanDeleteIndex = 0;
		for (let i = 0; i < this.lines[startLine].length; i++) {
			const span = this.lines[startLine][i];
			const spanLength = span.text.length;
			if (!startSpan && (startCharacter > characterCount || startCharacter === 0) && startCharacter <= characterCount + spanLength) {
				startSpan = span;
				startSpanDeleteIndex = Math.max(0, startCharacter - characterCount);
				break;
			}
			if (!startSpan) {
				beforeSpans.push(span);
			}
			characterCount += spanLength;
		}

		// Get spans in end line after range
		characterCount = 0;
		let endSpan = null;    
		let endSpanDeleteIndex = 0;
		for (let i = 0; i < this.lines[endLine].length; i++) {
			const span = this.lines[endLine][i];
			const spanLength = span.text.length;
			if (!endSpan && (endCharacter > characterCount || endCharacter === 0) && endCharacter <= characterCount + spanLength) {
				endSpan = span;
				endSpanDeleteIndex = Math.max(0, endCharacter - characterCount);
			}
			else if (endSpan) {
				afterSpans.push(span);
			}
			characterCount += spanLength;
		}

		// Merge start and end lines
		this.lines[startLine] = [...beforeSpans];
		if (startSpan === endSpan || this.is_same_span_meta(startSpan.meta, endSpan.meta)) {
			const combinedSpans = {
				meta: startSpan.meta,
				text: startSpan.text.slice(0, startSpanDeleteIndex) + endSpan.text.slice(endSpanDeleteIndex)
			};
			if (combinedSpans.text || (beforeSpans.length === 0 && afterSpans.length === 0)) {
				this.lines[startLine].push(combinedSpans);
			}
		} else {
			const middleSpans = [];
			let isAddedStartSpan = false;
			let isAddedEndSpan = false;
			if (startSpan) {
				startSpan.text = startSpan.text.slice(0, startSpanDeleteIndex);
				if (startSpan.text) {
					middleSpans.push(startSpan);
					isAddedStartSpan = true;
				}
			}
			if (endSpan) {
				endSpan.text = endSpan.text.slice(endSpanDeleteIndex)
				if (endSpan.text || middleSpans.length === 0) {
					middleSpans.push(endSpan);
					isAddedEndSpan = true;
				}
			}
			if (isAddedStartSpan && !isAddedEndSpan) {
				const afterSpan = afterSpans[0];
				if (afterSpan && this.is_same_span_meta(startSpan.meta, afterSpan.meta)) {
					afterSpans.shift();
					startSpan.text += afterSpan.text;
				}
			}
			else if (isAddedEndSpan && !isAddedStartSpan) {
				const beforeSpan = beforeSpans[beforeSpans.length - 1];
				if (beforeSpan && this.is_same_span_meta(beforeSpan.meta, endSpan.meta)) {
					beforeSpans.pop();
					beforeSpan.text += endSpan.text;
				}
			}
			else if (middleSpans.length === 0) {
				const beforeSpan = beforeSpans[beforeSpans.length - 1];
				const afterSpan = afterSpans[0];
				if (beforeSpan && afterSpan && this.is_same_span_meta(beforeSpan.meta, afterSpan.meta)) {
					afterSpans.shift();
					beforeSpan.text += afterSpan.text;
				}
			}
			this.lines[startLine] = this.lines[startLine].concat(middleSpans);
		}
		this.lines[startLine] = this.lines[startLine].concat(afterSpans);

		// Delete lines in-between range
		this.lines.splice(startLine + 1, endLine - startLine);

		// Notify change
		if (this.on_change) {
			this.on_change(this.lines);
		}

		// Return new position
		return {
			line: startLine,
			character: startCharacter
		};
	}
	
	/**
	 * Deletes a single character in front or behind the specified character position, handling deleting new lines, etc.
	 * @param {boolean} forward - True if deleting the next character, otherwise deletes the previous character
	 * @param {number} startLine - The line number to delete from
	 * @param {number} startCharacter - The character position to delete from
	 */
	delete_character(forward, startLine, startCharacter) {
		let endLine = startLine;
		let endCharacter = startCharacter;
		
		// Delete forwards
		if (forward) {
			// If there are characters after cursor on this line we remove one
			if (startCharacter < this.get_line_character_count(startLine)) {
				endCharacter = this.get_letter_edge(startLine, startCharacter, 1);
			}
			// if there are Lines after this one we append it
			else if (startLine < this.lines.length - 1) {
				++endLine;
				endCharacter = 0;
			}
		}
		// Delete backwards
		else {
			// If there are characters before the cursor on this line we remove one
			if (startCharacter > 0) {
				startCharacter = this.get_letter_edge(startLine, startCharacter, -1);
			}
			// if there are rows before we append current to previous one
			else if (startLine > 0) {
				--startLine;
				startCharacter = this.get_line_character_count(startLine);
			}
		}

		return this.delete_range(startLine, startCharacter, endLine, endCharacter);
	}
	
	/**
	 * Retrieves a metadata summary object for the specified range of text. 
	 * @param {number} startLine - The starting line of the text range
	 * @param {number} startCharacter - The character position at the starting line of the text range
	 * @param {number} endLine - The ending line of the text range
	 * @param {number} endCharacter - The character position at the ending line of the text range
	 */
	get_meta_range(startLine, startCharacter, endLine, endCharacter) {
		// Check bounds
		startLine >= 0 || (startLine = 0);
		startCharacter >= 0 || (startCharacter = 0);
		endLine < this.lines.length || (endLine = this.lines.length - 1);
		const endLineCharacterCount = this.get_line_character_count(endLine);
		endCharacter <= endLineCharacterCount || (
			endCharacter = endLineCharacterCount
		);
		const isEmpty = startLine === endLine && startCharacter === endCharacter;

		// Loop through all spans in range and collect meta values
		const metaCollection = {};
		for (const metaKey in metaDefaults) {
			metaCollection[metaKey] = [];
		}
		let isInsideRange = false;
		for (let lineIndex = startLine; lineIndex <= endLine; lineIndex++) {
			const line = this.lines[lineIndex];
			let spanStartCharacter = 0;
			let startSpan = null;
			let endSpan = null;
			if (lineIndex > startLine) {
				// Range can start at the end of line, there are no letters
				isInsideRange = true;
			}
			for (let spanIndex = 0; spanIndex < line.length; spanIndex++) {
				const span = line[spanIndex];
				if (lineIndex === startLine) {
					if (
						(!isEmpty && startCharacter >= spanStartCharacter && startCharacter < spanStartCharacter + span.text.length) ||
						(isEmpty && startCharacter > spanStartCharacter && startCharacter <= spanStartCharacter + span.text.length) ||
						(startCharacter === 0 && spanStartCharacter === 0)
					) {
						isInsideRange = true;
						startSpan = span;
					}
				}
				if (lineIndex === endLine && isInsideRange) {
					if (
						(!isEmpty && endCharacter <= spanStartCharacter + span.text.length) ||
						(isEmpty && endCharacter < spanStartCharacter + span.text.length)
					) {
						endSpan = span;
						isInsideRange = false;
					}
				}
				if (isInsideRange || startSpan === span || (!isEmpty && endSpan === span)) {
					for (const metaKey in metaCollection) {
						let metaValue = span.meta[metaKey];
						if (metaValue == null) {
							metaValue = metaDefaults[metaKey];
						}
						if (!metaCollection[metaKey].includes(metaValue)) {
							metaCollection[metaKey].push(metaValue);
						}
					}
				}
				spanStartCharacter += span.text.length;
			}
		}

		// Fill in default values for undefined meta keys
		for (const metaKey in metaDefaults) {
			if (metaCollection[metaKey].length === 0) {
				metaCollection[metaKey] = [metaDefaults[metaKey]];
			}
		}
		return metaCollection;
	}

	/**
	 * Sets styling metadata for the specified range of text. 
	 * @param {number} startLine - The starting line of the text range
	 * @param {number} startCharacter - The character position at the starting line of the text range
	 * @param {number} endLine - The ending line of the text range
	 * @param {number} endCharacter - The character position at the ending line of the text range
	 * @param {object} meta - The meta to set
	 */
	set_meta_range(startLine, startCharacter, endLine, endCharacter, meta) {
		// Check bounds
		startLine >= 0 || (startLine = 0);
		startCharacter >= 0 || (startCharacter = 0);
		endLine < this.lines.length || (endLine = this.lines.length - 1);
		const endLineCharacterCount = this.get_line_character_count(endLine);
		endCharacter <= endLineCharacterCount || (
			endCharacter = endLineCharacterCount
		);

		// Set meta of spans in selection, span that is only partly selected is split
		for (let lineIndex = startLine; lineIndex <= endLine; lineIndex++) {
			const newLine = [];
			let spanStart = 0;
			for (const span of this.lines[lineIndex]) {
				const length = span.text.length;
				const from = lineIndex === startLine ? Math.min(length, Math.max(0, startCharacter - spanStart)) : 0;
				const to = lineIndex === endLine ? Math.min(length, Math.max(0, endCharacter - spanStart)) : length;
				if (from < to || length === 0) {
					const parts = [
						{ text: span.text.slice(0, from), meta: { ...span.meta } },
						{ text: span.text.slice(from, to), meta: { ...span.meta, ...meta } },
						{ text: span.text.slice(to), meta: { ...span.meta } }
					];
					// Empty line keeps its span, with new style
					newLine.push(...(length === 0 ? [parts[1]] : parts.filter((part) => part.text !== '')));
				} else {
					newLine.push(span);
				}
				spanStart += length;
			}
			this.lines[lineIndex] = newLine;
		}

		this.normalize(startLine, endLine);

		// Notify change
		if (this.on_change) {
			this.on_change(this.lines);
		}
	}

	/**
	 * Merges sibling spans that have the same metadata, and removes empty spans. 
	 * @param {number} startLine - The starting line of the text range
	 * @param {number} endLine - The ending line of the text range
	 */
	normalize(startLine, endLine) {
		for (let lineIndex = startLine; lineIndex <= endLine; lineIndex++) {
			const line = this.lines[lineIndex];
			let spanIndex = 0;
			for (spanIndex = 0; spanIndex < line.length; spanIndex++) {
				const span1 = line[spanIndex];
				const span2 = line[spanIndex + 1];
				if (span1 && span2 && this.is_same_span_meta(span1.meta, span2.meta)) {
					line[spanIndex] = {
						text: span1.text + span2.text,
						meta: span1.meta
					};
					line.splice(spanIndex + 1, 1);
					spanIndex--;
					continue;
				}
				if (span1.text === '' && line.length > 1) {
					line.splice(spanIndex, 1);
					spanIndex--;
					continue;
				}
			}
		}
	}

}


/**
 * This class represents a single selection range in a text editor's document.
 */
class Text_selection_class {
	constructor(/* Text_editor_class */ editor) {
		this.editor = editor;
		this.isVisible = false;
		this.isCursorVisible = false;
		this.isActiveSideEnd = true;
		this.isBlinkVisible = true;
		this.blinkInterval = 500;

		this.start = {
			line: 0,
			character: 0
		};
		
		this.end = {
			line: 0,
			character: 0
		};

		this.set_position(0, 0);
	}
	
	/**
	 * Returns if the current text selection contains no characters
	 * @returns {boolean}
	 */
	is_empty() {
		return this.compare_position(this.start.line, this.start.character, this.end.line, this.end.character) === 0;
	}
	
	/**
	 * Determines the relative position of two line/character sets.
	 * @param {number} line1
	 * @param {number} character1 
	 * @param {number} line2 
	 * @param {number} character2
	 * @returns {number} -1 if line1/character1 is less than line2/character2, 1 if greater, and 0 if equal
	 */
	compare_position(line1, character1, line2, character2) {
		if (line1 < line2) {
			return -1;
		} else if (line1 > line2) {
			return 1;
		} else {
			if (character1 < character2) {
				return -1;
			} else if (character1 > character2) {
				return 1;
			} else {
				return 0;
			}
		}
	}
	
	/**
	 * Sets the head position of the selection to the specified line/character, optionally extends to selection to that position.
	 * @param {number} line - The line number to set the selection to 
	 * @param {number} character - The character index to set the selection to
	 * @param {boolean} [keepSelection] - If true, extends the current selection to the specified position. If false or undefined, sets an empty selection at that position. 
	 */
	set_position(line, character, keepSelection) {
		if (line == null) {
			line = this.end.line;
		}
		if (character == null) {
			character = this.end.character;
		}

		// Check lower bounds
		line >= 0 || (line = 0);
		character >= 0 || (character = 0);

		// Check upper bounds
		const lineCount = this.editor.document.get_line_count();
		line < lineCount || (line = lineCount - 1);
		const lineCharacterCount = this.editor.document.get_line_character_count(line);
		character <= lineCharacterCount || (character = lineCharacterCount);
		character = this.editor.document.get_letter_edge(line, character, 0);

		// Add to selection
		if (keepSelection) {
			const positionCompare = this.compare_position(
				line,
				character,
				this.start.line,
				this.start.character
			);

			// Determine whether we should make the start side of the range active, selection moving left or up.
			if (positionCompare === -1 && (this.is_empty() || line < this.start.line)) {
				this.isActiveSideEnd = false;
			}

			// Assign new value to the side that is active
			if (this.isActiveSideEnd) {
				this.end.line = line;
				this.end.character = character;
			} else {
				this.start.line = line;
				this.start.character = character;
			}

			// Making sure that end is greater than start and swap if necessary
			if (this.compare_position(this.start.line, this.start.character, this.end.line, this.end.character) > 0) {
				this.isActiveSideEnd = !this.isActiveSideEnd;
				const temp = {
					line: this.start.line,
					character: this.start.character
				}
				this.start.line = this.end.line;
				this.start.character = this.end.character;
				this.end.line = temp.line;
				this.end.character = temp.character;
			}
		}
		// Empty cursor move
		else {
			this.isActiveSideEnd = true;
			this.start.line = this.end.line = line;
			this.start.character = this.end.character = character;
		}

		// Reset cursor blink
		this.isBlinkVisible = true;
		if (this.isVisible) {
			this.start_blinking();
		}
	}
	
	/**
	 * Retrieves the position of the head of the selection (could be the start or end of the selection based on previous operations)
	 * @returns {object} - { line, character }
	 */
	get_position() {
		if (this.isActiveSideEnd) {
			return {
				character: this.end.character,
				line: this.end.line
			};
		} else {
			return {
				character: this.start.character,
				line: this.start.line
			};
		}
	}

	/**
	 * Gets the plain text value in the current selection range.
	 * @returns {string}
	 */
	get_text() {
		const positionCompare = this.compare_position(this.start.line, this.start.character, this.end.line, this.end.character);
		const firstLine = positionCompare === 1 ? this.end.line : this.start.line;
		const lastLine = positionCompare === 1 ? this.start.line : this.end.line;
		const firstCharacter = positionCompare === 1 ? this.end.character : this.start.character;
		const lastCharacter = positionCompare === 1 ? this.start.character : this.end.character;
		let textLines = [];
		for (let i = firstLine; i <= lastLine; i++) {
			if (i === firstLine && i === lastLine) {
				textLines.push(this.editor.document.get_line_text(i).slice(firstCharacter, lastCharacter));
			} else if (i === firstLine) {
				textLines.push(this.editor.document.get_line_text(i).slice(firstCharacter));
			} else if (i === lastLine) {
				textLines.push(this.editor.document.get_line_text(i).slice(0, lastCharacter));
			} else {
				textLines.push(this.editor.document.get_line_text(i));
			}
		}
		return textLines.join('\n');
	}
	
	/**
	 * Sets the visibility of the selection in the editor.
	 * @param {boolean} isVisible 
	 */
	set_visible(isVisible) {
		if (this.isVisible != isVisible) {
			this.isVisible = isVisible;
		}
	}

	/**
	 * Sets the visibility of the selection cursor in the editor.
	 * @param {boolean} isVisible 
	 */
	set_cursor_visible(isVisible) {
		if (this.isCursorVisible != isVisible) {
			this.isCursorVisible = isVisible;
			if (this.isCursorVisible) {
				this.isBlinkVisible = true;
				this.start_blinking();
			} else {
				this.stop_blinking();
			}
		}
	}
	
	/**
	 * Starts the selection cursor blinking.
	 */
	start_blinking() {
		clearInterval(this.blinkIntervalHandle);
		this.blinkIntervalHandle = setInterval(this.blink.bind(this), this.blinkInterval);
	}
	
	/**
	 * Stops the selection cursor blinking.
	 */
	stop_blinking() {
		clearInterval(this.blinkIntervalHandle);
	}
	
	/**
	 * Toggles the visibility of the selection cursor.
	 */
	blink() {
		this.isBlinkVisible = !this.isBlinkVisible;
		const firstLine = Math.min(this.start.line, this.end.line);
		const lastLine = Math.max(this.start.line, this.end.line);
		/*
		this.editor.render({
			lineStart: firstLine,
			lineEnd: lastLine
		});
		*/
		// this.Base_layers.render();
	}
	
	/**
	 * Moves the cursor to a previous line.
	 * @param {number} length - The number of lines to move 
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection
	 */
	move_line_previous(length, keepSelection) {
		length = length == null ? 1 : length;
		const position = this.get_position();
		this.set_position(position.line - length, null, keepSelection);
	}
	
	/**
	 * Moves the cursor to a next line.
	 * @param {number} length - The number of lines to move 
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection
	 */
	move_line_next(length, keepSelection) {
		length = length == null ? 1 : length;
		const position = this.get_position();
		this.set_position(position.line + length, null, keepSelection);
	}
		
	/**
	 * Moves to the start of the current line.
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection 
	 */
	move_line_start(keepSelection) {
		const position = this.get_position();
		this.set_position(position.line, 0, keepSelection);
	}

	/**
	 * Moves to the end of the current line.
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection 
	 */
	move_line_end(keepSelection) {
		const position = this.get_position();
		this.set_position(position.line, this.editor.document.get_line_character_count(position.line), keepSelection);
	}
	
	/**
	 * Moves the cursor to a character behind in the document, handles line wrapping.
	 * @param {number} length - 1, or 0 to stay at current position
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection 
	 */
	move_character_previous(length, keepSelection) {
		length = length == null ? 1 : length;
		const position = this.get_position();
		if (position.character - length < 0) {
			if (position.line > 0) {
				this.set_position(position.line - 1, this.editor.document.get_line_character_count(position.line - 1), keepSelection);
			}
		} else {
			const character = length > 0 ? this.editor.document.get_letter_edge(position.line, position.character, -1) : position.character;
			this.set_position(position.line, character, keepSelection);
		}
	}
	
	/**
	 * Moves the cursor to a character ahead in the document, handles line wrapping.
	 * @param {number} length - 1, or 0 to stay at current position
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection 
	 */
	move_character_next(length, keepSelection) {
		length = length == null ? 1 : length;
		const position = this.get_position();
		const characterCount = this.editor.document.get_line_character_count(position.line);
		if (position.character + length > characterCount) {
			if (position.line + 1 < this.editor.document.lines.length) {
				this.set_position(position.line + 1, 0, keepSelection);
			}
		} else {
			const character = length > 0 ? this.editor.document.get_letter_edge(position.line, position.character, 1) : position.character;
			this.set_position(position.line, character, keepSelection);
		}
	}

	/**
	 * Moves the cursor to the beginning of the current word or previous word, handles line wrapping.
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection 
	 */
	move_word_previous(keepSelection) {
		const position = this.get_position();
		const newPosition = this.editor.document.get_word_start_position(position.line, position.character);
		this.set_position(newPosition.line, newPosition.character, keepSelection);
	}

	/**
	 * Moves the cursor to the end of the current word or next word, handles line wrapping.
	 * @param {boolean} keepSelection - Whether to move to an empty selection or extend the current selection 
	 */
	move_word_next(keepSelection) {
		const position = this.get_position();
		const newPosition = this.editor.document.get_word_end_position(position.line, position.character);
		this.set_position(newPosition.line, newPosition.character, keepSelection);
	}
}


/**
 * This class handles rendering a text layer and editing it based on keyboard/mouse/touch controls
 */
class Text_editor_class {
	constructor(options) {
		options = options || {};

		this.editingCtx = document.getElementById('canvas_minipaint').getContext("2d");
		this.hasValueChanged = false;

		// Text boundary and offsets are precomputed before drawn
		this.lineRenderInfo = null;
		this.lastCalculatedZoom = 0;
		this.lastCalculatedLayerWidth = 0;
		this.lastCalculatedLayerHeight = 0;
		this.textBoundaryWidth = 0;
		this.textBoundaryHeight = 0;

		// Styling options during render
		this.selectionBackgroundColor = options.selectionBackgroundColor || '#1C79C4';
		this.selectionTextColor = options.selectionTextColor || '#FFFFFF';

		// Offset from top/left of layer for cursor visibility
		this.drawOffsetTop = options.paddingVertical != null ? options.paddingVertical : 6;
		this.drawOffsetLeft = options.paddingHorizontal != null ? options.paddingHorizontal : 10;

		// Tracking internal state for keyboard/mouse/touch control
		this.shiftPressed = false;
		this.ctrlPressed = false;
		this.isMouseSelectionActive = false;
		this.mouseSelectionStartX = 0;
		this.mouseSelectionStartY = 0;
		this.mouseSelectionStartLine = null;
		this.mouseSelectionStartCharacter = null;
		this.mouseSelectionMoveX = null;
		this.mouseSelectionMoveY = null;
		this.mouseSelectionEdgeScrollInterval = null;
		this.focused = false;
		
		// Text document for this editor
		this.document = new Text_document_class();
		this.document.lines = [[{ text: '', meta: {} }]];
		this.wrappedLines = [[]];

		// Text selection for this editor
		this.selection = new Text_selection_class(this);

		// The layer associated with this editor (so data can be updated)
		this.layer = null;
		this.document.on_change = () => {
			this.layer.data = this.document.lines;
		};
	}

	/**
	 * Sets the lines of the document (from layer data)
	 * @param {array} lines 
	 */
	set_lines(lines) {
		this.document.lines = lines || [[{ text: '', meta: {} }]];
	}

	/**
	 * Returns the text string at a given line wrap (ignores formatting).
	 * @param {object} wrap - The wrap definition 
	 */
	get_wrap_text(wrap) {
		let wrapText = '';
		for (let i = 0; i < wrap.spans.length; i++) {
			wrapText += wrap.spans[i].text;
		}
		return wrapText;
	}

	/**
	 * Calculates font metrics for the given span and returns it. Caches by default.
	 * @param {object} span - The span to calculate metrics for
	 * @param {boolean} noCache - Skip caching if the metrics is expected to change in the future (e.g. font family not loaded yet.) 
	 */
	get_span_font_metrics(span, noCache) {
		const fontSize = (span.meta.size || metaDefaults.size);
		const fontName = (span.meta.family || metaDefaults.family);
		let fontMetrics = fontMetricsMap.get(fontName + '_' + fontSize);
		if (!fontMetrics) {
			fontMetrics = new Font_metrics_class(fontName, fontSize);
			if (!noCache) {
				fontMetricsMap.set(fontName + '_' + fontSize, fontMetrics);
			}
		}
		return fontMetrics;
	}

	/**
	 * @returns {object} copy of text and cursor position, see set_snapshot()
	 */
	get_snapshot() {
		return {
			lines: JSON.stringify(this.document.lines),
			position: this.selection.get_position(),
			queuedMetaChanges: this.document.queuedMetaChanges,
		};
	}

	set_snapshot({ lines, position, queuedMetaChanges }) {
		this.set_lines(JSON.parse(lines));
		this.document.queuedMetaChanges = queuedMetaChanges;
		this.document.on_change();
		this.selection.set_position(position.line, position.character);
		this.hasValueChanged = true;
	}

	insert_text_at_current_position(text) {
		if (!this.selection.is_empty()) {
			this.delete_character_at_current_position();
		}
		const position = this.selection.get_position();
		const newPosition = this.document.insert_text(text, position.line, position.character);
		this.selection.set_position(newPosition.line, newPosition.character);
		this.hasValueChanged = true;
	}
	
	delete_character_at_current_position(forward) {
		let newPosition;
		if (this.selection.is_empty()) {
			const position = this.selection.get_position();
			newPosition = this.document.delete_character(forward, position.line, position.character);
		} else {
			newPosition = this.document.delete_range(
				this.selection.start.line,
				this.selection.start.character,
				this.selection.end.line,
				this.selection.end.character
			);
		}
		this.selection.set_position(newPosition.line, newPosition.character);
		this.hasValueChanged = true;
	}

	delete_selection() {
		let newPosition = this.document.delete_range(
			this.selection.start.line,
			this.selection.start.character,
			this.selection.end.line,
			this.selection.end.character
		);
		this.selection.set_position(newPosition.line, newPosition.character);
		this.hasValueChanged = true;
	}

	trigger_cursor_start(layer, layerX, layerY) {
		this.isMouseSelectionActive = true;
		this.mouseSelectionStartX = layerX;
		this.mouseSelectionStartY = layerY;
		const cursorStart = this.get_cursor_position_from_absolute_position(layer, layerX, layerY);
		this.mouseSelectionStartLine = cursorStart.line;
		this.mouseSelectionStartCharacter = cursorStart.character;
		this.selection.set_position(cursorStart.line, cursorStart.character, false);
	}
	
	trigger_cursor_move(layer, layerX, layerY) {
		const isInsideCanvas = true; // layerX > 0 && layerY > 0 && layerX < this.lastCalculatedLayerWidth && layerY < this.lastCalculatedLayerHeight;
		if (this.isMouseSelectionActive && isInsideCanvas) {
			this.mouseSelectionMoveX = layerX;
			this.mouseSelectionMoveY = layerY;
			const cursorEnd = this.get_cursor_position_from_absolute_position(layer, layerX, layerY);
			this.selection.set_position(this.mouseSelectionStartLine, this.mouseSelectionStartCharacter, false);
			this.selection.set_position(cursorEnd.line, cursorEnd.character, true);
		}
	}
	
	trigger_cursor_end() {
		this.isMouseSelectionActive = false;
		this.mouseSelectionMoveX = null;
		this.mouseSelectionMoveY = null;
	}
	
	get_cursor_position_from_absolute_position(layer, x, y) {
		let line = -1;
		let character = -1;

		if (this.lineRenderInfo) {
			const textDirection = layer.params.text_direction;
			const wrapDirection = layer.params.wrap_direction;
			const isHorizontalTextDirection = ['ltr', 'rtl'].includes(textDirection);
			const isNegativeTextDirection = ['rtl', 'btt'].includes(textDirection);

			let characterPosition = isHorizontalTextDirection ? x : y;
			let wrapPosition = isHorizontalTextDirection ? y : x;
			
			const wrapSizes = this.lineRenderInfo.wrapSizes;
			let wrapRelativeIndex = -1;
		
			let globalWrapIndex = 0;
			for (let [lineIndex, lineInfo] of this.lineRenderInfo.lines.entries()) {
				wrapRelativeIndex = 0;
				for (let wrap of lineInfo.wraps) {
					if (wrapPosition < wrapSizes[globalWrapIndex].offset + wrapSizes[globalWrapIndex].size) {
						line = lineIndex;
						break;
					}
					globalWrapIndex++;
					wrapRelativeIndex++;
				}
				if (line > -1) {
					break;
				}
			}
			if (line === -1) {
				line = this.lineRenderInfo.lines.length - 1;
				wrapRelativeIndex = -1;
			}
			const wraps = this.lineRenderInfo.lines[line].wraps;
			if (wrapRelativeIndex === -1) {
				wrapRelativeIndex = wraps.length - 1;
			}
			let previousWrapCharacterCount = 0;
			for (let w = 0; w < wrapRelativeIndex; w++) {
				previousWrapCharacterCount += this.get_wrap_text(wraps[w]).length;
			}
			const wrap = wraps[wrapRelativeIndex];
			let start = 0;
			let closest = Infinity;
			for (const letter of split_letters(this.get_wrap_text(wrap))) {
				const { left, right, is_rtl } = this.get_letter_box(wrap, start, letter.length);
				const distance = Math.max(left - characterPosition, characterPosition - right, 0);
				if (distance < closest) {
					closest = distance;
					const is_left_half = characterPosition <= (left + right) / 2;
					character = previousWrapCharacterCount + start + (is_left_half === is_rtl ? letter.length : 0);
				}
				start += letter.length;
			}
			if (character === -1) {
				character = this.document.get_line_character_count(line);
			}
		}
		return { line, character };
	}

	/**
	 * @param {object} wrap
	 * @param {number} index first character, from start of wrap
	 * @param {number} length count of characters
	 * @returns {{left: number, right: number, is_rtl: boolean}} place along the line
	 */
	get_letter_box(wrap, index, length) {
		if (!wrap.boxes) {
			return { left: wrap.characterOffsets[index], right: wrap.characterOffsets[index + length], is_rtl: false };
		}
		const boxes = wrap.boxes.slice(index, index + length);
		return {
			left: Math.min(...boxes.map((box) => box.left)),
			right: Math.max(...boxes.map((box) => box.right)),
			is_rtl: boxes[0].is_rtl,
		};
	}

	/**
	 * Finds places of letters in lines that have right to left text: wrap.boxes (place of each character) and
	 * wrap.visual (letters from left to right). Other lines need only characterOffsets.
	 *
	 * @param {object} lineRenderInfo
	 * @param {boolean} is_rtl direction of layer
	 */
	calculate_visual_order(lineRenderInfo, is_rtl) {
		for (const line of lineRenderInfo.lines) {
			if (!is_rtl && !has_rtl(line.text)) {
				continue;
			}
			const line_letters = split_letters(line.text);
			const line_levels = get_levels(line_letters, is_rtl);
			const levels = []; //of characters
			line_letters.forEach((letter, i) => levels.push(...new Array(letter.length).fill(line_levels[i])));

			for (const wrap of line.wraps) {
				const offsets = wrap.characterOffsets;
				const text = this.get_wrap_text(wrap);
				let end = 0;
				const items = split_letters(text).map((letter) => {
					const start = end;
					end += letter.length;
					return { start, end, level: levels[wrap.start + start], letter };
				});
				const order = get_visual_order(items.map((item) => item.letter), items.map((item) => item.level), is_rtl);
				let left = offsets[0];
				if (is_rtl && text.endsWith(' ')) {
					//last space does not move aligned text, same as in left to right text
					left -= offsets[text.length] - offsets[text.length - 1];
				}
				wrap.boxes = [];
				wrap.visual = order.map((index) => {
					const { start, end, level } = items[index];
					const right = left + offsets[end] - offsets[start];
					const box = { left, right, is_rtl: level % 2 === 1 };
					for (let i = start; i < end; i++) {
						wrap.boxes[i] = box;
					}
					left = right;
					return { start, end, is_rtl: box.is_rtl };
				});
			}
		}
	}

	/**
	 * Arrow keys in line with right to left text: cursor goes to the next place on screen, not in text.
	 *
	 * @param {boolean} is_right
	 * @param {boolean} keepSelection
	 * @returns {boolean} false if line has only left to right text
	 */
	move_cursor_visually(is_right, keepSelection) {
		if (this.hasValueChanged || !this.lineRenderInfo) {
			this.calculate_text_placement(this.editingCtx, this.layer);
		}
		const { line, character } = this.selection.get_position();
		const { wraps } = this.lineRenderInfo.lines[line];
		const wrap = wraps.filter((wrap) => wrap.start <= character).pop();
		if (!wrap || !wrap.visual) {
			return false;
		}
		const is_last = wrap === wraps[wraps.length - 1];
		const length = wrap.boxes.length;

		//place 0 is before the most left letter
		const places = wrap.visual.map(({ start, is_rtl }, i) => ({ character: start, place: is_rtl ? i + 1 : i }));
		const last = wrap.visual.findIndex(({ end }) => end === length);
		if (is_last && last !== -1) {
			places.push({ character: length, place: wrap.visual[last].is_rtl ? last : last + 1 });
		}
		const current = places.find((item) => item.character === character - wrap.start);
		if (current) {
			const step = is_right ? 1 : -1;
			for (let place = current.place + step; place >= 0 && place <= wrap.visual.length; place += step) {
				const found = places.filter((item) => item.place === place)
					.sort((a, b) => Math.abs(a.character - current.character) - Math.abs(b.character - current.character));
				if (found.length > 0) {
					this.selection.set_position(line, wrap.start + found[0].character, keepSelection);
					return true;
				}
			}
		}

		//end of visible line
		if (is_right !== (this.layer.params.text_direction === 'rtl')) {
			if (!is_last) {
				this.selection.set_position(line, wrap.start + length, keepSelection);
			} else if (line < this.document.lines.length - 1) {
				this.selection.set_position(line + 1, 0, keepSelection);
			}
		} else if (wrap.start > 0) {
			this.selection.set_position(line, this.document.get_letter_edge(line, wrap.start, -1), keepSelection);
		} else if (line > 0) {
			this.selection.set_position(line - 1, this.document.get_line_character_count(line - 1), keepSelection);
		}
		return true;
	}

	calculate_text_placement(ctx, layer) {
		const boundary = layer.params.boundary;
		const textDirection = layer.params.text_direction;
		const wrapDirection = layer.params.wrap_direction;
		const halign = layer.params.halign;
		const valign = layer.params.valign;
		const isHorizontalTextDirection = ['ltr', 'rtl'].includes(textDirection);
		const isNegativeTextDirection = ['rtl', 'btt'].includes(textDirection);

		const oldDirection = ctx.direction;
		let totalTextDirectionSize = 0;
		let totalWrapDirectionSize = 0;
		let textDirectionMaxSize = isHorizontalTextDirection ? layer.width : layer.height;

		// Determine new lines based on text wrapping, if applicable
		let lineRenderInfo = {
			wrapSizes: [],
			lines: []
		};
		for (let line of this.document.lines) {
			let wrapAccumulativeSize = 0;
			let wrapCharacterOffsets = [0];
			let lineWraps = [];
			let lineText = '';
			let currentWrapSpans = line.map((span) => {
				const start = lineText.length; //letters are joined with letters of other spans too
				lineText += span.text;
				return { text: span.text, meta: span.meta, start };
			});
			let s = 0;
			let fontMetrics = null;
			let character = null;
			let nextCharacter = null;
			let fontKerning = 0;
			for (s = 0; s < currentWrapSpans.length; s++) {
				const span = currentWrapSpans[s];
				const kerning = span.meta.kerning || metaDefaults.kerning;
				const family = span.meta.family || metaDefaults.family;
				const size = span.meta.size || metaDefaults.size;
				fontMetrics = this.get_span_font_metrics(span, !fontLoadMap.get(family));
				if (isHorizontalTextDirection) {
					ctx.font = get_css_font(family, size, span.meta);
				}
				const glyphs = get_glyphs(span.text, lineText.slice(0, span.start), lineText.slice(span.start + span.text.length));
				// Offset for each character: all characters of letter (e.g. emoji) end at the same place, letters with common
				// shape share its width
				const add_offset = () => {
					const start = wrapCharacterOffsets[wrapCharacterOffsets.length - 1];
					const parts = split_letters(character);
					parts.forEach((part, i) => {
						const offset = i === parts.length - 1 ? wrapAccumulativeSize : start + (wrapAccumulativeSize - start) * (i + 1) / parts.length;
						for (let j = 0; j < part.length; j++) {
							wrapCharacterOffsets.push(offset);
						}
					});
				};
				let c = 0;
				for (let letterIndex = 0; letterIndex < glyphs.length; letterIndex++) {
					character = glyphs[letterIndex].text;
					if (layer.params.kerning === 'metrics') {
						nextCharacter = glyphs[letterIndex + 1]?.text;
						if (!nextCharacter && currentWrapSpans[s + 1]) {
							const nextSpan = currentWrapSpans[s + 1];
							if (family === (nextSpan.meta.family || metaDefaults.family) && size === (nextSpan.meta.size || metaDefaults.size)) {
								nextCharacter = split_letters(nextSpan.text)[0];
							}
						}
						if (is_arabic(character) || is_arabic(nextCharacter)) {
							//pair of letters has other shapes
							nextCharacter = null;
						}
						fontKerning = isHorizontalTextDirection && nextCharacter ? fontMetrics.get_kerning_offset(character, nextCharacter, span.meta) : 0;
					}
					//arabic letters have joined shapes only with this direction
					ctx.direction = is_arabic(character) ? 'rtl' : 'ltr';
					const characterSize = isHorizontalTextDirection ? ctx.measureText(glyphs[letterIndex].shape).width : fontMetrics.height;
					wrapAccumulativeSize += characterSize + fontKerning + kerning;
					if (boundary !== 'dynamic' && wrapAccumulativeSize > textDirectionMaxSize && ![' ', '-'].includes(character)) {
						// Find last span with space
						let dividerPosition = -1;
						let bs = s;
						for (; bs >= 0; bs--) {
							const backwardsSpan = currentWrapSpans[bs];
							const backwardsSpanText = (bs === s) ? backwardsSpan.text.substring(0, c) : backwardsSpan.text;
							dividerPosition = backwardsSpanText.lastIndexOf(' ');
							const dashPosition = backwardsSpanText.lastIndexOf('-');
							if (dashPosition > dividerPosition) {
								dividerPosition = dashPosition;
							}
							if (dividerPosition > -1) {
								break;
							}
						}
						let beforeSpans = [];
						let afterSpans = [];
						// Found a previous span on the current line wrap that contains a space, split the line
						if (dividerPosition > -1) {
							beforeSpans = currentWrapSpans.slice(0, bs);
							afterSpans = currentWrapSpans.slice(bs + 1);
							const beforeText = currentWrapSpans[bs].text.substring(0, dividerPosition + 1);
							const afterText = currentWrapSpans[bs].text.substring(dividerPosition + 1);
							if (beforeText.length > 0) {
								beforeSpans.push({
									text: beforeText,
									meta: currentWrapSpans[bs].meta,
									start: currentWrapSpans[bs].start
								});
							}
							if (afterText.length > 0) {
								afterSpans.unshift({
									text: afterText,
									meta: currentWrapSpans[bs].meta,
									start: currentWrapSpans[bs].start + beforeText.length
								});
							}
						}
						// For word split only, long word continues outside of the box.
						else if (layer.params.wrap === 'word') {
							add_offset();
							c += character.length;
							continue;
						}
						// Otherwise, split the word
						else {
							if (s === 0 && c === 0) {
								c += character.length;
								add_offset();
							}
							beforeSpans = currentWrapSpans.slice(0, s);
							afterSpans = currentWrapSpans.slice(s + 1);
							const beforeText = currentWrapSpans[s].text.substring(0, c);
							const afterText = currentWrapSpans[s].text.substring(c);
							if (beforeText.length > 0) {
								beforeSpans.push({
									text: beforeText,
									meta: currentWrapSpans[s].meta,
									start: currentWrapSpans[s].start
								});
							}
							if (afterText.length > 0) {
								afterSpans.unshift({
									text: afterText,
									meta: currentWrapSpans[s].meta,
									start: currentWrapSpans[s].start + beforeText.length
								});
							}
						}
						let largestOffset = wrapCharacterOffsets[wrapCharacterOffsets.length-1];
						if (largestOffset > totalTextDirectionSize) {
							totalTextDirectionSize = largestOffset;
						}
						const newWrap = {
							characterOffsets: wrapCharacterOffsets,
							spans: beforeSpans
						};
						newWrap.characterOffsets = newWrap.characterOffsets.slice(0, this.get_wrap_text(newWrap).length + 1);
						lineWraps.push(newWrap);
						currentWrapSpans = afterSpans;
						wrapAccumulativeSize = 0;
						wrapCharacterOffsets = [0];
						s = -1;
						break;
					} else {
						add_offset();
						c += character.length;
					}
				}
				if (s === -1) {
					continue;
				}
			}
			if (currentWrapSpans.length > 0) {
				let largestOffset = wrapCharacterOffsets[wrapCharacterOffsets.length-1];
				if (largestOffset > totalTextDirectionSize) {
					totalTextDirectionSize = largestOffset;
				}
				lineWraps.push({
					characterOffsets: wrapCharacterOffsets,
					spans: currentWrapSpans
				});
			}
			let wrapStart = 0;
			for (const wrap of lineWraps) {
				wrap.start = wrapStart;
				wrapStart += this.get_wrap_text(wrap).length;
			}
			lineRenderInfo.lines.push({
				firstWrapIndex: 0,
				text: lineText,
				wraps: lineWraps
			});
		}

		ctx.direction = oldDirection;

		// Adjust offsets for alignment along the text direction
		if ((isHorizontalTextDirection && halign !== 'left') || (!isHorizontalTextDirection && valign !== 'top')) {
			const maxTextDirectionSize = boundary === 'dynamic' ? totalTextDirectionSize : (isHorizontalTextDirection ? layer.width : layer.height);
			for (let line of lineRenderInfo.lines) {
				for (let wrap of line.wraps) {
					const isCentered = (isHorizontalTextDirection && halign == 'center') || (!isHorizontalTextDirection && valign === 'middle');
					const lastSpan = wrap.spans[wrap.spans.length - 1];
					const wrapSize = wrap.characterOffsets[wrap.characterOffsets.length - 1 - (lastSpan.text[lastSpan.text.length - 1] === ' ' ? 1 : 0)];
					const startOffset = (isCentered ? maxTextDirectionSize / 2 : maxTextDirectionSize) - (isCentered ? wrapSize / 2 : wrapSize);
					if (startOffset > 0) {
						for (let oi = 0; oi < wrap.characterOffsets.length; oi++) {
							wrap.characterOffsets[oi] += startOffset;
						}
					}
				}
			}
		}

		if (isHorizontalTextDirection) {
			this.calculate_visual_order(lineRenderInfo, textDirection === 'rtl');
		}

		// Determine the size of each line (e.g. line height if horizontal typing direction)
		let wrapSizeAccumulator = 0;
		let wrapCounter = 0;
		for (let line of lineRenderInfo.lines) {
			line.firstWrapIndex = wrapCounter;
			for (let wrap of line.wraps) {
				let ascenderSize = 0;
				let descenderSize = 0;
				for (let span of wrap.spans) {
					let fontMetrics;
					let maxCharacterWidth = 0;
					const family = span.meta.family || metaDefaults.family;
					const leading = span.meta.leading != null ? span.meta.leading : metaDefaults.leading;
					if (isHorizontalTextDirection) {
						fontMetrics = this.get_span_font_metrics(span, !fontLoadMap.get(family));
					} else {
						ctx.font = get_css_font(family, span.meta.size || metaDefaults.size, span.meta);
						for (let character of split_letters(span.text)) {
							maxCharacterWidth = Math.max(maxCharacterWidth, ctx.measureText(character).width);
						}
					}
					let spanAscenderSize = isHorizontalTextDirection ? fontMetrics.baseline : maxCharacterWidth;
					let spanDescenderSize = isHorizontalTextDirection ? Math.abs(fontMetrics.baseline - fontMetrics.height) : maxCharacterWidth;
					if (leading) {
						spanAscenderSize += leading;
						if (spanAscenderSize < 0) {
							spanDescenderSize += spanAscenderSize;
							spanAscenderSize = 0;
							if (spanDescenderSize < 0) {
								spanDescenderSize = 0;
							}
						}
					}
					if (spanAscenderSize > ascenderSize) {
						ascenderSize = spanAscenderSize;
					}
					if (spanDescenderSize > descenderSize) {
						descenderSize = spanDescenderSize;
					}
				}
				let lineSize = ascenderSize + descenderSize;
				lineRenderInfo.wrapSizes.push({ size: lineSize, offset: wrapSizeAccumulator, baseline: ascenderSize });
				wrapSizeAccumulator += lineSize;
				wrapCounter++;
			}
		}
		totalWrapDirectionSize = wrapSizeAccumulator;

		this.lastCalculatedLayerWidth = layer.width;
		this.lastCalculatedLayerHeight = layer.height;
		this.textBoundaryWidth = Math.max(1, Math.round(isHorizontalTextDirection ? totalTextDirectionSize : totalWrapDirectionSize));
		this.textBoundaryHeight = Math.max(1, Math.round(isHorizontalTextDirection ? totalWrapDirectionSize : totalTextDirectionSize));
		this.lineRenderInfo = lineRenderInfo;
	}

	render(ctx, layer) {
		if (config.need_render_changed_params || this.hasValueChanged || layer.width != this.lastCalculatedLayerWidth || layer.height != this.lastCalculatedLayerHeight || !this.textBoundaryWidth || !this.textBoundaryHeight) {
			this.calculate_text_placement(ctx, layer);
		}

		if (!this.lineRenderInfo) return;

		try {

			let isSelectionEmpty = this.selection.is_empty();

			ctx.textAlign = 'left';
			ctx.textBaseline = 'alphabetic';
			const oldDirection = ctx.direction;

			const boundary = layer.params.boundary;
			let drawOffsetTop = layer.y + 1;
			let drawOffsetLeft = layer.x + 1;
			const textDirection = layer.params.text_direction;
			const wrapDirection = layer.params.wrap_direction;
			const isHorizontalTextDirection = ['ltr', 'rtl'].includes(textDirection);
			const isNegativeTextDirection = ['rtl', 'btt'].includes(textDirection);

			const wrapSizes = this.lineRenderInfo.wrapSizes;
			let lineIndex = 0;
			let wrapIndex = 0;
			const cursorLine = this.selection.isActiveSideEnd ? this.selection.end.line : this.selection.start.line;
			const cursorCharacter = this.selection.isActiveSideEnd ? this.selection.end.character : this.selection.start.character;
			if(layer.rotate){
				const alpha = (layer.rotate * Math.PI) / 180;
				ctx.save();
				// Move the canvas to the center before rotating
				ctx.translate(layer.x + layer.width / 2, layer.y + layer.height / 2);
				ctx.rotate(alpha);
				// Move it back after it
				ctx.translate(-layer.x - layer.width / 2, -layer.y - layer.height / 2);

			}
			for (let line of this.lineRenderInfo.lines) {
				let lineLetterCount = 0;
				for (let [localWrapIndex, wrap] of line.wraps.entries()) {
					let cursorStartX = null;
					let cursorStartY = null;
					let cursorSize = null;
					let characterIndex = 0;
					const characterOffsets = wrap.characterOffsets;
					for (let [spanIndex, span] of wrap.spans.entries()) {
						const kerning = span.meta.kerning != null ? span.meta.kerning : metaDefaults.kerning;
						const bold = span.meta.bold != null ? span.meta.bold : metaDefaults.bold;
						const italic = span.meta.italic != null ? span.meta.italic : metaDefaults.italic;
						const underline = span.meta.underline != null ? span.meta.underline : metaDefaults.underline;
						const strikethrough = span.meta.strikethrough != null ? span.meta.strikethrough : metaDefaults.strikethrough;
						const family = span.meta.family || metaDefaults.family;

						if (fontLoadMap.get(family) !== true) {
							const variants = config.user_fonts[family] ? config.user_fonts[family].variants : undefined;
							load_font_family({ family, variants }, () => {
								this.hasValueChanged = true;
								this.Base_layers.render();
							});
						}

						let fontMetrics;
						if (underline || strikethrough) {
							fontMetrics = this.get_span_font_metrics(span, !fontLoadMap.get(family));
						}

						// Set styles for drawing
						ctx.font = get_css_font(family, Math.round(span.meta.size || metaDefaults.size), { bold, italic });
						const fill_color = span.meta.fill_color || metaDefaults.fill_color;
						let fillStyle;
						if (fill_color.startsWith('#')) {
							fillStyle = fill_color;
						}
						const stroke_size = ((span.meta.stroke_size != null) ? span.meta.stroke_size : metaDefaults.stroke_size);
						let strokeStyle;
						if (stroke_size) {
							const stroke_color = span.meta.stroke_color || metaDefaults.stroke_color;
							if (stroke_color.startsWith('#')) {
								strokeStyle = stroke_color;
							}
							ctx.lineWidth = stroke_size;
						} else {
							ctx.lineWidth = 0;
						}

						
						
						// Loop through each letter in each span and draw it
						const glyphs = get_glyphs(span.text, line.text.slice(0, span.start), line.text.slice(span.start + span.text.length));
						for (const { text: letter, shape } of glyphs) {
							const box = this.get_letter_box(wrap, characterIndex, letter.length);
							const lineStart = Math.round(drawOffsetTop + wrapSizes[wrapIndex].offset);
							const letterWidth = box.right - box.left;
							const letterHeight = Math.round(wrapSizes[wrapIndex].size);
							const textDirectionOffset = drawOffsetLeft + box.left;
							const wrapDirectionOffset = Math.round(drawOffsetTop + wrapSizes[wrapIndex].offset + wrapSizes[wrapIndex].baseline);
							let letterDrawX = isHorizontalTextDirection ? textDirectionOffset + kerning : wrapDirectionOffset;
							//also mirrors brackets
							ctx.direction = box.is_rtl ? 'rtl' : 'ltr';
							if (box.is_rtl) {
								//letter starts at the right side, space after it is on the left
								letterDrawX = textDirectionOffset + letterWidth - kerning - ctx.measureText(shape).width;
							}
							const lineDrawX = isHorizontalTextDirection ? textDirectionOffset : letterDrawX - kerning;
							const letterDrawY = isHorizontalTextDirection ? wrapDirectionOffset : textDirectionOffset + kerning;
							let isLetterSelected = false;
							if (this.selection.isVisible) {
								if (!isSelectionEmpty) {
									isLetterSelected = (
										(
											this.selection.start.line === lineIndex &&
											this.selection.start.character <= lineLetterCount &&
											(this.selection.end.line > lineIndex || this.selection.end.character > lineLetterCount)
										) ||
										(
											this.selection.end.line === lineIndex &&
											this.selection.end.character > lineLetterCount &&
											(this.selection.start.line < lineIndex || this.selection.start.character <= lineLetterCount)
										) ||
										(
											this.selection.start.line < lineIndex &&
											this.selection.end.line > lineIndex
										)
									);
								}
							}
							if (isLetterSelected && this.editingCtx === ctx) {
								const letterStartX = isHorizontalTextDirection ? textDirectionOffset : lineStart;
								const letterStartY = isHorizontalTextDirection ? lineStart : textDirectionOffset;
								const letterSizeX = isHorizontalTextDirection ? letterWidth : letterHeight;
								const letterSizeY = isHorizontalTextDirection ? letterHeight : letterWidth;
								ctx.fillStyle = this.selectionBackgroundColor + '22';
								ctx.fillRect(letterStartX, letterStartY, letterSizeX, letterSizeY);
								ctx.strokeStyle = this.selectionBackgroundColor;
								ctx.lineWidth = 0.75;
								ctx.strokeRect(letterStartX, letterStartY, letterSizeX, letterSizeY);
								ctx.lineWidth = stroke_size;
							}
							ctx.fillStyle = fillStyle;
							ctx.strokeStyle = strokeStyle;
							ctx.fillText(shape, letterDrawX, letterDrawY);
							if (stroke_size) {
								ctx.lineWidth = stroke_size;
								ctx.strokeText(shape, letterDrawX, letterDrawY);
							}
							if (strikethrough) {
								ctx.fillStyle = fillStyle;
								ctx.lineWidth = Math.max(1, fontMetrics.height / 20);
								ctx.fillRect(lineDrawX - 0.25, letterDrawY - (fontMetrics.height * .28), letterWidth + 0.5, ctx.lineWidth);
							}
							if (underline) {
								ctx.fillStyle = fillStyle;
								ctx.lineWidth = Math.max(1, fontMetrics.height / 20);
								ctx.fillRect(lineDrawX - 0.25, letterDrawY + (ctx.lineWidth), letterWidth + 0.5, ctx.lineWidth);
							}
							characterIndex += letter.length;
							lineLetterCount += letter.length;
						}

						

						if (span.text.length === 0) {
							if (cursorLine === lineIndex && cursorCharacter === lineLetterCount) {
								const lineStart = Math.round(drawOffsetTop + wrapSizes[wrapIndex].offset);
								const textDirectionOffset = drawOffsetLeft + characterOffsets[0] + (lineIndex === 0 ? (boundary === 'dynamic' ? 5 : 2) : 0);
								const letterWidth = 3;
								const letterHeight = Math.round(wrapSizes[wrapIndex].size);
								cursorStartX = (isHorizontalTextDirection ? textDirectionOffset : lineStart) - 0.5;
								cursorStartY = (isHorizontalTextDirection ? lineStart : textDirectionOffset) - 0.5;
								cursorSize = isHorizontalTextDirection ? letterHeight : letterWidth;
							}
						}
					}

					// Cursor is before its letter, or after the last letter of line
					const cursorIndex = cursorCharacter - wrap.start;
					const isAtEnd = cursorIndex === characterIndex;
					if (this.selection.isVisible && cursorLine === lineIndex && characterIndex > 0 && cursorIndex >= 0
						&& (cursorIndex < characterIndex || (isAtEnd && localWrapIndex === line.wraps.length - 1))) {
						const box = this.get_letter_box(wrap, isAtEnd ? cursorIndex - 1 : cursorIndex, 1);
						const position = drawOffsetLeft + (box.is_rtl === isAtEnd ? box.left : box.right) - 0.5;
						const lineStart = Math.round(drawOffsetTop + wrapSizes[wrapIndex].offset) - 0.5;
						cursorStartX = isHorizontalTextDirection ? position : lineStart;
						cursorStartY = isHorizontalTextDirection ? lineStart : position;
						cursorSize = isHorizontalTextDirection ? Math.round(wrapSizes[wrapIndex].size) : box.right - box.left;
					}

					// Draw cursor
					if (this.selection.isCursorVisible /*&& this.selection.isBlinkVisible*/ && cursorStartX && this.editingCtx == ctx) {
						ctx.lineCap = 'butt';
						ctx.strokeStyle = '#55555577';
						ctx.lineWidth = 3;
						ctx.beginPath();
						ctx.moveTo(cursorStartX, cursorStartY + 1);
						ctx.lineTo(cursorStartX, cursorStartY + cursorSize - 1);
						if (cursorSize > 14) {
							ctx.moveTo(cursorStartX - 3, cursorStartY + 2);
							ctx.lineTo(cursorStartX + 3, cursorStartY + 2);
							ctx.moveTo(cursorStartX - 3, cursorStartY + cursorSize - 2);
							ctx.lineTo(cursorStartX + 3, cursorStartY + cursorSize - 2);
						}
						ctx.stroke();
						ctx.strokeStyle = '#ffffffff';
						ctx.lineWidth = 1;
						ctx.beginPath();
						ctx.moveTo(cursorStartX, cursorStartY + 2);
						ctx.lineTo(cursorStartX, cursorStartY + cursorSize - 2);
						if (cursorSize > 14) {
							ctx.moveTo(cursorStartX - 2, cursorStartY + 2);
							ctx.lineTo(cursorStartX + 2, cursorStartY + 2);
							ctx.moveTo(cursorStartX - 2, cursorStartY + cursorSize - 2);
							ctx.lineTo(cursorStartX + 2, cursorStartY + cursorSize - 2);
						}
						ctx.stroke();
					}
					wrapIndex++;
				}
				lineIndex++;
			}
			ctx.direction = oldDirection;
			if(layer.rotate){
				ctx.restore();
			}
		} catch (error) {
			console.warn(error);
		}

		this.hasValueChanged = false;
	}
}

class Google_fonts_search_class {
	constructor() {
		this.POP = new Dialog_class();
		this.GUI_tools = new GUI_tools_class();
		this.popup = null;
		this.fontsPerPage = 8;
		this.dialogContentNode = null;
		this.fontListNode = null;
		this.fontList = [];
		this.fontListFiltered = [];
		this.selectedFonts = {};
		this.searchTimeoutHandle = null;
	}

	render_font_list(page) {
		page = page || 1;
		const pageCount = Math.ceil(this.fontListFiltered.length / 8);
		const startIndex = (page - 1) * this.fontsPerPage;
		let html = '<div class="selection_card_list">';
		for (let i = startIndex; i < startIndex + this.fontsPerPage; i++) {
			const font = this.fontListFiltered[i];
			if (!font) break;
			const isSelected = !!this.selectedFonts[font.family];
			load_font_family({ family: font.family, variants: font.variants });
			html += `
				<div class="selection_card">
					<input type="checkbox" id="google_font_selection_${font.family}" value="${font.family}" ${isSelected ? 'checked="checked"' : ''}>
					<label for="google_font_selection_${font.family}"">
						<div class="font_preview" style="font-family: '${font.family}'">
							The quick brown fox jumps over the lazy dog.
						</div>
						<div class="text_muted">
							${font.family}
						</div>
					</label>
				</div>
			`;
		}
		html += `
				</div>
				<div class="pagination">
					${page > 1 ? '<button title="Previous Page" data-page="' + (page - 1) + '">&laquo;</button>' : ''}
					${page - 2 > 0 ? '<button title="Page ' + (page - 2) + '" data-page="' + (page - 2) + '">' + (page - 2) + '</button>' : ''}
					${page - 1 > 0 ? '<button title="Page ' + (page - 1) + '" data-page="' + (page - 1) + '">' + (page - 1) + '</button>' : ''}
					<button title="Page ${page}" aria-pressed="true" data-page="${page}">${page}</button>
					${page + 1 <= pageCount ? '<button title="Page ' + (page + 1) + '" data-page="' + (page + 1) + '">' + (page + 1) + '</button>' : ''}
					${page + 2 <= pageCount ? '<button title="Page ' + (page + 2) + '" data-page="' + (page + 2) + '">' + (page + 2) + '</button>' : ''}
					${page < pageCount ? '<button title="Next Page" data-page="' + (page + 1) + '">&raquo;</button>' : ''}
				</div>
			</div>
		`;
		this.fontListNode.innerHTML = html;

		// Attempt to remove vertical scroll by decreasing page size.
		if (this.fontsPerPage > 3 && this.dialogContentNode.scrollHeight > this.dialogContentNode.clientHeight) {
			this.fontsPerPage--;
			this.render_font_list(page);
			return;
		}

		// Handle checkbox
		this.fontListNode.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
			checkbox.addEventListener('change', (e) => {
				if (checkbox.checked) {
					this.selectedFonts[checkbox.value] = this.fontListFiltered
						.slice(startIndex, startIndex + this.fontsPerPage)
						.filter((font) => { return font.family === checkbox.value; })[0];
				} else {
					delete this.selectedFonts[checkbox.value];
				}
			});
		});

		// Handle pagination
		this.fontListNode.querySelector('.pagination').addEventListener('click', (e) => {
			const page = parseInt(e.target.getAttribute('data-page'), 10);
			this.render_font_list(page);
		});
	}

	show() {
		this.POP.show({
			title: 'Search for Font',
			params: [
				{ name: "query", title: "Search:", value: '', prevent_submission: true }
			],
			on_load: (params, popup) => {
				this.popup = popup;
				var node = document.createElement("div");
				this.dialogContentNode = popup.el.querySelector('.dialog_content');
				this.dialogContentNode.appendChild(node);
				this.fontListNode = node;				

				const queryInput = popup.el.querySelector('#pop_data_query');
				queryInput.addEventListener('input', (e) => {
					const query = (e.target.value || '').toLowerCase();
					if (!query) {
						this.fontListFiltered = this.fontList;
						this.render_font_list();
					} else {
					clearTimeout(this.searchTimeoutHandle);
						this.searchTimeoutHandle = setTimeout(() => {
							this.fontListFiltered = [];
							for (let i = 0; i < this.fontList.length; i++) {
								const fontFamily = this.fontList[i].family.toLowerCase();
								if (fontFamily.includes(query)) {
									this.fontListFiltered.push(this.fontList[i]);
								}
							}
							this.render_font_list();
						}, 350);
					}
				});

				const apiKey = config.google_webfonts_key;
				$.getJSON(`https://www.googleapis.com/webfonts/v1/webfonts?key=${apiKey}&sort=popularity`, (data) => {
					this.fontList = data.items;
					this.fontListFiltered = data.items;
					this.render_font_list();
				}).fail(function () {
					alertify.error('Error loading the list of fonts from Google.');
				});
			},
			on_finish: () => {
				this.popup = null;
				this.POP = null;
				if (Object.keys(this.selectedFonts).length > 0) {
					let firstFont = null;
					for (let font in this.selectedFonts) {
						if (!firstFont) {
							firstFont = font;
						}
						config.user_fonts[font] = this.selectedFonts[font];
					}
					app.GUI.GUI_tools.action_data().attributes.font.value = firstFont;
					app.GUI.GUI_tools.show_action_attributes();
					try {
						const changeEvent = new Event('change');
						document.querySelector('#action_attributes select#font').dispatchEvent(changeEvent);
					} catch (error) {
						console.warn('Application markup may have changed, ', error);
					}
				}
			}
		});
	}
}


class Text_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.GUI_tools = new GUI_tools_class();
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'text';
		this.layer = {};
		this.creating = false;
		this.selecting = false;
		this.resizing = false;
		this.focused = false;
		this.focused_layer = null; //layer that user is typing in
		this.focusedValue = null; //its text when typing started, or was saved to history
		this.typing_steps = { undo: [], redo: [], kind: null, time: 0 }; //undo inside of text that is not in history yet
		this.saving = null; //promise of the last save to history
		this.new_layer_id = null; //last created layer, it is removed if nothing is typed
		this.auto_size = 40; //size that was set by update_default_size()
		this.last_style = { id: null, time: 0 };
		this.pressed_target = null;
		this.mousedownX = 0;
		this.mousedownY = 0;
		this.mousedownBounds = {};
		this.is_fonts_loaded = false;
		if (ctx) {
			this.selection = {
				x: null,
				y: null,
				width: null,
				height: null,
			};
			var sel_config = {
				enable_background: false,
				enable_borders: true,
				enable_controls: true,
				enable_rotation: true,
				enable_move: false,
				data_function: () => {
					return this.selection;
				},
			};
			this.Base_selection = new Base_selection_class(ctx, sel_config, this.name);

			// Need a textarea in order to listen for keyboard inputs in an accessible, multi-platform independent way
			this.textarea = document.createElement('textarea');
			this.textarea.id = 'text_tool_keyboard_input';
			this.textarea.tabIndex = -1; //only this tool can focus it
			this.textarea.setAttribute('autocorrect', 'off');
			this.textarea.setAttribute('autocapitalize', 'off');
			this.textarea.setAttribute('autocomplete', 'off');
			this.textarea.setAttribute('spellcheck', 'false');
			this.textarea.style = `position: absolute; top: 0; left: 0; padding: 0; width: 1px; height: 1px; background: transparent; border: none; outline: none; color: transparent; opacity: 0.01; pointer-events: none;`;
			document.body.appendChild(this.textarea);

			this.textarea.addEventListener('focus', () => {
				this.focused = true;
				this.start_typing(this.layer);
			}, true);

			this.textarea.addEventListener('blur', () => {
				this.focused = false;
				this.commit_text();
				this.Base_layers.render();
				this.remove_empty_layer_after_click();
			}, true);

			//text before composition (IME), its result replaces the previous one on each change
			let composition = null;
			const update_composition = (value) => {
				const { layer, editor, snapshot } = composition;
				editor.set_snapshot(snapshot);
				if (value !== '') {
					editor.insert_text_at_current_position(value);
				}
				this.Base_layers.render();
				this.extend_fixed_bounds(layer, editor);
			};

			this.textarea.addEventListener('compositionstart', () => {
				const layer = this.get_typing_layer();
				if (layer == null) {
					return;
				}
				const editor = this.get_editor(layer);
				this.save_typing_step(editor, 'composition', true);
				if (!editor.selection.is_empty()) {
					editor.delete_selection();
				}
				composition = { layer, editor, snapshot: editor.get_snapshot() };
			});

			this.textarea.addEventListener('compositionend', (e) => {
				if (composition != null) {
					update_composition(e.target.value);
					composition = null;
				}
				e.target.value = '';
			});

			this.textarea.addEventListener('input', (e) => {
				if (composition != null) {
					update_composition(e.target.value);
					return;
				}
				const value = e.target.value;
				const layer = this.get_typing_layer();
				e.target.value = '';
				if (layer == null || value === '') {
					return;
				}
				const editor = this.get_editor(layer);
				this.save_typing_step(editor, 'type', /^\s/.test(value));
				editor.insert_text_at_current_position(value);
				this.Base_layers.render();
				this.extend_fixed_bounds(layer, editor);
			}, true);

			this.textarea.addEventListener('keydown', (e) => {
				if (e.isComposing || composition != null) {
					//keys are for IME
					return;
				}
				if (e.key === 'Escape') {
					e.preventDefault();
					this.textarea.blur();
					this.remove_empty_layer();
					return;
				}
				const layer = this.get_typing_layer();
				if (layer != null && this.on_key(e, layer, this.get_editor(layer))) {
					e.preventDefault();
				}
			}, true);
		}
	}

	/**
	 * @returns {object|null} text layer that gets typed text
	 */
	get_typing_layer() {
		const layer = config.layer;
		return layer && layer.type === 'text' && !this.Base_layers.is_locked(layer) ? layer : null;
	}

	/**
	 * key was pressed while typing
	 *
	 * @returns {boolean} true if key was used
	 */
	on_key(e, layer, editor) {
		const { selection } = editor;
		const ctrl = e.ctrlKey || e.metaKey; //Cmd on Mac
		if (ctrl && !e.altKey && e.key.length === 1) {
			return this.on_ctrl_key(e, layer, editor);
		}

		switch (e.key) {
			case 'Backspace':
			case 'Delete': {
				const is_forward = e.key === 'Delete';
				this.save_typing_step(editor, 'delete', ctrl);
				if (ctrl && selection.is_empty()) {
					is_forward ? selection.move_word_next(true) : selection.move_word_previous(true);
				}
				editor.delete_character_at_current_position(is_forward);
				break;
			}
			case 'Home':
				selection.move_line_start(e.shiftKey);
				break;
			case 'End':
				selection.move_line_end(e.shiftKey);
				break;
			case 'Left': case 'ArrowLeft':
			case 'Right': case 'ArrowRight':
				this.move_cursor(e, layer, editor, e.key.endsWith('Right'));
				break;
			case 'Up': case 'ArrowUp':
				selection.move_line_previous(1, e.shiftKey);
				break;
			case 'Down': case 'ArrowDown':
				selection.move_line_next(1, e.shiftKey);
				break;
			default:
				return false;
		}
		this.after_key(layer, editor);
		return true;
	}

	/**
	 * Left and right keys
	 */
	move_cursor(e, layer, editor, is_right) {
		const { selection } = editor;
		const is_forward = is_right !== (layer.params.text_direction === 'rtl');
		if (e.metaKey) {
			is_forward ? selection.move_line_end(e.shiftKey) : selection.move_line_start(e.shiftKey);
		} else if (!e.shiftKey && !selection.is_empty()) {
			selection.isActiveSideEnd = is_forward;
			selection.move_character_next(0, false);
		} else if (e.ctrlKey) {
			is_forward ? selection.move_word_next(e.shiftKey) : selection.move_word_previous(e.shiftKey);
		} else if (!editor.move_cursor_visually(is_right, e.shiftKey)) {
			is_forward ? selection.move_character_next(1, e.shiftKey) : selection.move_character_previous(1, e.shiftKey);
		}
	}

	/**
	 * Ctrl (Cmd on Mac) and letter
	 */
	on_ctrl_key(e, layer, editor) {
		const { selection } = editor;
		//place of key, if its letter is not latin
		const key = (e.key > '~' ? e.code.replace(/^Key/, '') : e.key).toLowerCase();

		switch (e.shiftKey ? 'shift+' + key : key) {
			case 'a': {
				const lastLine = editor.document.lines.length - 1;
				selection.set_position(0, 0);
				selection.set_position(lastLine, editor.document.get_line_character_count(lastLine), true);
				break;
			}
			case 'b':
			case 'i':
			case 'u':
				//button gets new value itself, letters with this style are not typed yet
				document.getElementById({ b: 'bold', i: 'italic', u: 'underline' }[key]).click();
				return true;
			case 'c':
			case 'x':
				if (selection.is_empty()) {
					return true;
				}
				this.textarea.value = selection.get_text();
				this.textarea.select();
				document.execCommand('copy');
				this.textarea.value = '';
				if (key === 'x') {
					this.save_typing_step(editor, 'delete', true);
					editor.delete_selection();
				}
				break;
			case 'z':
				this.undo_typing(layer, editor, false);
				return true;
			case 'y':
			case 'shift+z':
				this.undo_typing(layer, editor, true);
				return true;
			default:
				return false;
		}
		this.after_key(layer, editor);
		return true;
	}

	after_key(layer, editor) {
		this.update_tool_attributes(layer, editor);
		this.Base_layers.render();
		this.extend_fixed_bounds(layer, editor);
	}

	start_typing(layer) {
		if (this.focused_layer === layer || !layer || layer.type !== 'text') {
			return;
		}
		this.focused_layer = layer;
		this.focusedValue = JSON.stringify(this.get_editor(layer).document.lines);
		this.typing_steps = { undo: [], redo: [], kind: null, time: 0 };
	}

	/**
	 * Typed text is saved to history as one step, when user stops typing.
	 *
	 * @returns {Promise|null} null if nothing was changed
	 */
	commit_text() {
		const layer = this.focused_layer;
		const old_value = this.focusedValue;
		this.focused_layer = null;
		this.focusedValue = null;
		if (layer == null || layer.type !== 'text' || !config.layers.includes(layer)) {
			return null;
		}
		const value = JSON.stringify(this.get_editor(layer).document.lines);
		if (value === old_value) {
			return null;
		}
		layer.data = JSON.parse(old_value);
		const saving = app.State.do_action(
			new app.Actions.Bundle_action('edit_text', 'Edit text', [
				new app.Actions.Update_layer_action(layer.id, { data: JSON.parse(value) })
			])
		).finally(() => {
			if (this.saving === saving) {
				this.saving = null;
			}
		});
		this.saving = saving;
		return saving;
	}

	/**
	 * typed text must be in history before other action is started (menu, shortcuts)
	 */
	finish_changes() {
		this.commit_text();
		if (this.focused) {
			this.start_typing(config.layer);
		}
		return this.saving;
	}

	/**
	 * remembers text before change, for undo while typing. Letters typed without pause are one step.
	 *
	 * @param {object} editor
	 * @param {string} kind
	 * @param {boolean} is_separate
	 */
	save_typing_step(editor, kind, is_separate = false) {
		const steps = this.typing_steps;
		const now = Date.now();
		if (is_separate || steps.undo.length === 0 || steps.kind !== kind || now - steps.time > 1000) {
			steps.undo.push(editor.get_snapshot());
		}
		steps.redo = [];
		steps.kind = kind;
		steps.time = now;
	}

	/**
	 * undo or redo while typing: steps of typed text first, then steps of history
	 */
	async undo_typing(layer, editor, is_redo) {
		const steps = this.typing_steps;
		const from = is_redo ? steps.redo : steps.undo;
		if (from.length > 0) {
			(is_redo ? steps.undo : steps.redo).push(editor.get_snapshot());
			editor.set_snapshot(from.pop());
			steps.kind = null;
		}
		else if (!is_redo || steps.undo.length === 0) {
			this.commit_text();
			await this.saving;
			await (is_redo ? app.State.redo_action() : app.State.undo_action());
			if (config.layer !== layer || layer.type !== 'text' || !config.layers.includes(layer)) {
				//there is nothing to type in
				this.textarea.blur();
				this.Base_layers.render();
				return;
			}
			const { selection } = this.get_editor(layer);
			selection.set_position(selection.end.line, selection.end.character);
			this.start_typing(layer);
		}
		this.after_key(layer, this.get_editor(layer));
	}

	/**
	 * @returns {object|null} layer that was created with this tool and has no text
	 */
	get_empty_layer() {
		const layer = this.new_layer_id != null ? config.layers.find((layer) => layer.id === this.new_layer_id) : null;
		if (!layer || layer.type !== 'text' || this.Base_layers.is_locked(layer)) {
			return null;
		}
		return this.get_editor(layer).document.lines.every((line) => line.every((span) => span.text === '')) ? layer : null;
	}

	/**
	 * @returns {boolean} true if creation of the new layer is the last step of history
	 */
	is_new_layer_last() {
		const { action_history, action_history_index } = app.State;
		return action_history_index > 0 && action_history_index === action_history.length
			&& action_history[action_history_index - 1].action_id === 'new_text_layer';
	}

	/**
	 * removes layer without text, as if it was not created
	 *
	 * @returns {Promise|null} null if there is nothing to remove
	 */
	remove_empty_layer() {
		const layer = this.get_empty_layer();
		if (layer == null) {
			return null;
		}
		return this.is_new_layer_last()
			? app.State.scrap_last_action()
			: app.State.do_action(new app.Actions.Delete_layer_action(layer.id));
	}

	/**
	 * User clicked somewhere else: layer without text is removed after that click. Canvas is handled by mousedown(), and
	 * in top bar user can choose style before typing.
	 */
	remove_empty_layer_after_click() {
		const target = this.pressed_target;
		if (target == null || target.closest('#action_attributes, #main_wrapper, #popups')) {
			return;
		}
		document.addEventListener('pointerup', () => {
			//after click event
			setTimeout(() => {
				if (!this.focused) {
					this.remove_empty_layer();
				}
			}, 50);
		}, { once: true });
	}

	on_activate() {
		if (this.update_default_size()) {
			this.GUI_tools.show_action_attributes();
		}
	}

	on_leave() {
		this.textarea.blur();
		const layer = this.get_empty_layer();
		return layer != null ? [new app.Actions.Delete_layer_action(layer.id)] : [];
	}

	/**
	 * default size depends on size of image, until user chooses other one
	 *
	 * @returns {boolean} true if it was changed
	 */
	update_default_size() {
		const { attributes } = config.TOOLS.find((tool) => tool.name === this.name);
		const size = Math.min(999, Math.max(40, Math.round(Math.min(config.WIDTH, config.HEIGHT) / 15)));
		if (attributes.size !== this.auto_size || size === this.auto_size) {
			return false;
		}
		attributes.size = size;
		this.auto_size = size;
		return true;
	}

	dragStart(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousedown(event);
	}

	dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);
	}

	dragEnd(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mouseup(event);
	}

	load() {
		// Blur event does not say what was clicked
		document.addEventListener('pointerdown', (event) => {
			this.pressed_target = event.target instanceof Element ? event.target : null;
		}, true);
		for (const name of ['pointerup', 'pointercancel']) {
			document.addEventListener(name, () => {
				this.pressed_target = null;
			}, true);
		}

		// Mouse events
		document.addEventListener('mousedown', (event) => {
			this.dragStart(event);
		});
		document.addEventListener('mousemove', (event) => {
			this.dragMove(event);
		});
		document.addEventListener('mouseup', (event) => {
			this.dragEnd(event);
		});
		document.addEventListener('dblclick', (event) => {
			this.doubleClick(event);
		});

		// Touch events
		document.addEventListener('touchstart', (event) => {
			this.dragStart(event);
		});
		document.addEventListener('touchmove', (event) => {
			this.dragMove(event);
		});
		document.addEventListener('touchend', (event) => {
			this.dragEnd(event);
		});
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false)
			return;

		this.creating = false;
		this.selecting = false;
		this.resizing = false;

		//text of previous layer, before this.layer is changed
		this.commit_text();

		this.mousedownX = mouse.x;
		this.mousedownY = mouse.y;
		this.mousedownBounds = {
			x: config.layer.x,
			y: config.layer.y,
			width: config.layer.width,
			height: config.layer.height,
			boundary: config.layer.params.boundary
		};

		if (this.Base_selection.mouse_lock !== null) {
			this.resizing = true;
			this.layer = config.layer;
			return;
		}

		const existingLayer = this.get_text_layer_at_mouse(e);
		if (existingLayer) {
			this.selecting = true;
			this.layer = existingLayer;
			const editor = this.get_editor(this.layer);
			const point = this.get_point_in_layer(mouse, this.layer);
			editor.trigger_cursor_start(this.layer, -1 + point.x - this.layer.x, point.y - this.layer.y);
			const removing = existingLayer.id !== this.new_layer_id ? this.remove_empty_layer() : null;
			const select = () => app.State.do_action(
				new app.Actions.Bundle_action('select_text_layer', 'Select Text Layer', [
					new app.Actions.Select_layer_action(existingLayer.id),
					new app.Actions.Set_selection_action(existingLayer.x, existingLayer.y, existingLayer.width, existingLayer.height)
				])
			);
			removing ? removing.then(select) : select();
		}
		else if (this.get_empty_layer() != null && this.get_empty_layer() === config.layer && this.is_new_layer_last()) {
			// Nothing was typed in the last layer, use it here
			this.creating = true;
			this.layer = config.layer;
			this.layer.x = mouse.x;
			this.layer.y = mouse.y;
			this.layer.params.boundary = 'dynamic';
			this.get_editor(this.layer).hasValueChanged = true;
		}
		else {
			// Create a new text layer
			this.creating = true;
			if (this.update_default_size()) {
				this.GUI_tools.show_action_attributes();
			}
			const empty_layer = this.get_empty_layer();
			//same direction as in the last layer
			const is_rtl = this.layer.params != null && this.layer.params.text_direction === 'rtl';
			const layer = {
				type: this.name,
				params: {
					boundary: 'dynamic',
					kerning: 'metrics',
					text_direction: is_rtl ? 'rtl' : 'ltr',
					wrap_direction: 'ttb',
					halign: is_rtl ? 'right' : 'left',
					valign: 'top',
					wrap: 'letter'
				},
				render_function: [this.name, 'render'],
				x: mouse.x,
				y: mouse.y,
				rotate: 0,
				is_vector: true,
			};
			app.State.do_action(
				new app.Actions.Bundle_action('new_text_layer', 'New Text Layer', [
					new app.Actions.Insert_layer_action(layer),
					new app.Actions.Set_selection_action(mouse.x, mouse.y, 0, 0),
					...(empty_layer != null ? [new app.Actions.Delete_layer_action(empty_layer.id)] : [])
				])
			);
			this.layer = config.layer;
			this.new_layer_id = this.layer.id;
		}
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.is_drag == false)
			return;
		if (mouse.click_valid == false) {
			return;
		}

		if (this.resizing) {
			config.layer.x = this.selection.x;
			config.layer.y = this.selection.y;
			config.layer.width = this.selection.width;
			config.layer.height = this.selection.height;
			if (config.layer.params.boundary === 'dynamic') {
				config.layer.params.boundary = 'box';
			}
		}
		else if (this.creating) {
			const width = Math.abs(mouse.x - this.mousedownX);
			const height = Math.abs(mouse.y - this.mousedownY);

			//more data
			if (config.layer.params.boundary === 'dynamic') {
				config.layer.params.boundary = 'box';
			}
			config.layer.x = Math.min(mouse.x, this.mousedownX);
			config.layer.y = Math.min(mouse.y, this.mousedownY);
			config.layer.width = width;
			config.layer.height = height;
		} else if (this.selecting) {
			const point = this.get_point_in_layer(mouse, this.layer);
			this.get_editor(this.layer).trigger_cursor_move(this.layer, -1 + point.x - this.layer.x, point.y - this.layer.y);
		}
		this.Base_layers.render();
	}

	mouseup(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false) {
			return;
		}
		if (!this.resizing && !this.creating && !this.selecting) {
			return;
		}
		const layer = this.layer;
		const editor = this.get_editor(layer);

		if (this.resizing) {
			config.layer.x = this.mousedownBounds.x;
			config.layer.y = this.mousedownBounds.y;
			config.layer.width = this.mousedownBounds.width;
			config.layer.height = this.mousedownBounds.height;
			const new_params = JSON.parse(JSON.stringify(config.layer.params));
			new_params.boundary = config.layer.params.boundary;
			config.layer.params.boundary = this.mousedownBounds.boundary;
			app.State.do_action(
				new app.Actions.Bundle_action('resize_text_layer', 'Resize Text Layer', [
					new app.Actions.Update_layer_action(config.layer.id, {
						x: this.selection.x,
						y: this.selection.y,
						width: this.selection.width,
						height: this.selection.height,
						params: new_params
					}),
					new app.Actions.Set_selection_action(this.selection.x, this.selection.y, this.selection.width, this.selection.height)
				])
			);
		}
		else if (this.creating) {
			let width = Math.abs(mouse.x - this.mousedownX);
			let height = Math.abs(mouse.y - this.mousedownY);

			if (width == 0 && height == 0) {
				// Same coordinates - let render figure out dynamic width
				width = 1;
				height = 1;
			}
			app.State.do_action(
				new app.Actions.Bundle_action('resize_text_layer', 'Resize Text Layer', [
					new app.Actions.Update_layer_action(config.layer.id, {
						x: Math.min(mouse.x, this.mousedownX),
						y: Math.min(mouse.y, this.mousedownY),
						width,
						height
					})
				]),
				{ merge_with_history: 'new_text_layer' }
			);
			this.textarea.focus();
		}
		else if (this.selecting) {
			editor.trigger_cursor_end();
			this.textarea.focus();
						editor.document.queuedMetaChanges = null;
			this.update_tool_attributes(layer, editor);
		}

		// Resize layer based on text boundaries.
		this.extend_fixed_bounds(this.layer, editor);
		this.Base_layers.render();

		if (!this.resizing) {
			//there is no focus event, if textarea was focused already
			this.start_typing(layer);
		}

		// Center layer on mouse if not click & drag
		if (this.creating && config.layer.params.boundary === 'dynamic') {
			requestAnimationFrame(() => {
				app.State.do_action(
					new app.Actions.Update_layer_action(layer.id, {
						x: layer.x - layer.width / 2,
						y: layer.y - layer.height / 2
					}),
					{ merge_with_history: 'new_text_layer' }
				);
			});
		}

		this.resizing = false;
		this.selecting = false;
		this.creating = false;
	}


	doubleClick(event) {
		if (document.activeElement === this.textarea && this.layer.type === 'text') {
			const editor = this.get_editor(this.layer);
			if (editor.selection.is_empty()) {
				const position = editor.selection.get_position();
				const wordStart = editor.document.get_word_start_position(position.line, position.character, true);
				const wordEnd = editor.document.get_word_end_position(position.line, position.character, true);
				editor.selection.set_position(wordStart.line, wordStart.character);
				editor.selection.set_position(wordEnd.line, wordEnd.character, true);
				this.update_tool_attributes(this.layer, editor);
			}
		}
	}

	on_params_update(param) {
		if (config.layer && config.layer.type === 'text' && this.Base_layers.is_locked(config.layer)) {
			return;
		}
		const value = param.value;
		const meta = {};
		let returnValue = undefined;
		switch (param.key) {
			case 'font':
				if (value.includes('...')) {
					returnValue = {
						new_values: {
							font: ''
						}
					};
					new Google_fonts_search_class().show();
				}
				else if (value) meta.family = value;
				break;
			case 'size':
				if (value) meta.size = value;
				break;
			case 'bold':
				meta.bold = value;
				break;
			case 'italic':
				meta.italic = value;
				break;
			case 'underline':
				meta.underline = value;
				break;
			case 'strikethrough':
				meta.strikethrough = value;
				break;
			case 'fill':
				if (value) meta.fill_color = value;
				break;
			case 'stroke':
				if (value) meta.stroke_color = value;
				break;
			case 'stroke_size':
				if (!isNaN(value)) meta.stroke_size = value;
				break;
			case 'kerning':
				if (!isNaN(value)) meta.kerning = value;
				break;
			case 'leading':
				if (!isNaN(value)) meta.leading = value;
				break;
		}
		const layer = this.get_typing_layer();
		if (layer != null && Object.keys(meta).length > 0) {
			this.change_style(layer, param.key, meta);
		}
		//else it is style of the next layer
		return returnValue;
	}

	/**
	 * Changes style of selected letters. If nothing is selected: of letters that will be typed (while user is typing), or of
	 * the whole layer.
	 *
	 * @param {object} layer
	 * @param {string} key attribute
	 * @param {object} meta
	 */
	change_style(layer, key, meta) {
		const editor = this.get_editor(layer);
		const { document, selection } = editor;
		const is_typing = this.focused && this.focused_layer === layer;
		const is_all = selection.is_empty();
		if (is_all && is_typing) {
			document.queuedMetaChanges = { ...document.queuedMetaChanges, ...meta };
			return;
		}
		document.queuedMetaChanges = null;
		this.commit_text();

		const old_data = JSON.parse(JSON.stringify(document.lines));
		if (is_all) {
			const last = document.lines.length - 1;
			document.set_meta_range(0, 0, last, document.get_line_character_count(last), meta);
		} else {
			document.set_meta_range(selection.start.line, selection.start.character, selection.end.line, selection.end.character, meta);
		}
		const data = JSON.parse(JSON.stringify(document.lines));
		layer.data = old_data;

		//value is changing (color is dragged, number is typed): one step in history
		const id = 'text_style_' + key + '_' + layer.id;
		const now = Date.now();
		const merge_with_history = this.get_empty_layer() === layer ? ['new_text_layer'] : [];
		if (this.last_style.id === id && now - this.last_style.time < 1000) {
			merge_with_history.push(id);
		}
		this.last_style = { id, time: now };
		app.State.do_action(
			new app.Actions.Bundle_action(id, 'Text Style', [
				new app.Actions.Update_layer_action(layer.id, { data })
			]),
			{ merge_with_history }
		);
		if (is_typing) {
			this.start_typing(layer);
		}
		this.Base_layers.render();
	}

	/**
	 * activates this tool for text of active layer
	 */
	async edit_layer() {
		await this.GUI_tools.activate_tool('text');
		this.layer = config.layer;
		this.textarea.focus();
		config.need_render = true;
	}

	/**
	 * @param {object} layer
	 * @param {string} key of metaDefaults
	 * @returns {*} undefined if letters have different values
	 */
	get_layer_style(layer, key) {
		const { document } = this.get_editor(layer);
		const last = document.lines.length - 1;
		const values = document.get_meta_range(0, 0, last, document.get_line_character_count(last))[key];
		return values.length === 1 ? values[0] : undefined;
	}

	/**
	 * @param {object} layer
	 * @param {object} meta
	 * @returns {Array} new data of layer, all letters have this style
	 */
	get_styled_data(layer, meta) {
		return layer.data.map((line) =>
			line.map((span) => ({ text: span.text, meta: { ...span.meta, ...meta } })));
	}

	update_tool_attributes(layer, editor) {
		if (layer && layer.params) {
			const meta = editor.document.get_meta_range(editor.selection.start.line, editor.selection.start.character, editor.selection.end.line, editor.selection.end.character);
			const toolAttributes = this.GUI_tools.action_data().attributes;
			toolAttributes.font.value = meta.family.length === 1 ? meta.family[0] : '';
			toolAttributes.size = meta.size.length === 1 ? meta.size[0] : parseFloat(null);
			toolAttributes.bold.value = meta.bold.includes(false) ? false : true;
			toolAttributes.italic.value = meta.italic.includes(false) ? false : true;
			toolAttributes.underline.value = meta.underline.includes(false) ? false : true;
			toolAttributes.strikethrough.value = meta.strikethrough.includes(false) ? false : true;
			toolAttributes.fill = meta.fill_color.length === 1 ? meta.fill_color[0] : '#000000';
			toolAttributes.stroke = meta.stroke_color.length === 1 ? meta.stroke_color[0] : '#000000';
			toolAttributes.stroke_size.value = meta.stroke_size.length === 1 ? meta.stroke_size[0] : parseFloat(null);
			toolAttributes.kerning.value = meta.kerning.length === 1 ? meta.kerning[0] : parseFloat(null);
			toolAttributes.leading.value = meta.leading.length === 1 ? meta.leading[0] : parseFloat(null);
			this.GUI_tools.show_action_attributes();
		}
	}

	resize_to_dynamic_bounds(layer, editor) {
		if (layer && layer.params && layer.params.boundary === 'dynamic') {
			let new_width = Math.max(9, editor.textBoundaryWidth + 1);
			let new_height = Math.max(9, editor.textBoundaryHeight + 1);
			layer.width = new_width;
			layer.height = new_height;
		}
	}

	extend_fixed_bounds(layer, editor) {
		if (layer && layer.params && layer.params.boundary !== 'dynamic') {
			const isHorizontalTextDirection = ['ltr', 'rtl'].includes(layer.params.textDirection);
			let new_width = layer.width;
			let new_height = layer.height;
			if (isHorizontalTextDirection) {
				new_width = Math.max(editor.textBoundaryWidth + 1, new_width);
			} else {
				new_height = Math.max(editor.textBoundaryHeight + 1, new_height);
			}
			layer.width = new_width;
			layer.height = new_height;
		}
	}

	render(ctx, layer) {
		if (layer.width == 0 && layer.height == 0)
			return;
		var params = layer.params;

		const isActiveLayerAndTextTool = layer === config.layer && config.TOOL.name === 'text';
		const editor = this.get_editor(layer);
		editor.selection.set_visible(isActiveLayerAndTextTool);
		editor.selection.set_cursor_visible(isActiveLayerAndTextTool && (this.selecting || this.focused));
		editor.render(ctx, layer);
		if (layer === config.layer) {
			this.resize_to_dynamic_bounds(layer, editor);
		}
		if (!this.resizing && isActiveLayerAndTextTool) {
			this.selection.x = layer.x;
			this.selection.y = layer.y;
			this.selection.width = layer.width;
			this.selection.height = layer.height;
			this.selection.rotate = layer.rotate;
		} else if (config.layer.type !== 'text') {
			this.selection.x = -100000;
			this.selection.y = -100000;
			this.selection.width = 0;
			this.selection.height = 0;
		}
	}

	get_editor(layer) {
		let editor = layerEditors.get(layer);
		if (editor && !layer.data) {
			// Layer was created again (redo), start with style of tool
			editor = null;
		}
		if (!editor) {
			editor = new Text_editor_class();

			// Convert legacy to new format
			if (layer.params && layer.params.text) {
				const params = layer.params;
				let lines = [];
				const textLines = layer.params.text.split('\n');
				const family = params.family && params.family.value? params.family.value : params.family;
				for (const textLine of textLines) {
					lines.push([
						{
							text: textLine,
							meta: {
								family,
								size: params.size,
								bold: params.bold,
								italic: params.italic,
								fill_color: params.stroke ? '#ffffff00' : layer.color,
								stroke_color: params.stroke ? layer.color : '#ffffff00',
								stroke_size: params.stroke ? params.stroke_size : 0,
								leading: 0
							}
						}
					]);
				}
				params.boundary = 'box';
				params.kerning = 'metrics';
				params.halign = params.align ? (params.align.value ? params.align.value : params.align).toLowerCase() : 'left';
				params.valign = 'top';
				params.text_direction = 'ltr';
				params.wrap_direction = 'ttb';
				params.wrap = 'word';
				delete params.text;
				delete params.family;
				delete params.size;
				delete params.bold;
				delete params.italic;
				delete params.stroke;
				delete params.stroke_size;
				delete params.align;
				layer.data = lines;
				layer.x -= 1;

				// Change leading offset so line height matches legacy line height calculation... need to load the font first to do this.
				// This is an approximate calculation, but seems to be pretty close.
				load_font_family({ family }, () => {
					const line = layer.data[0];
					if (!line) return;
					const span = line[0];
					if (!span) return;
					const fontMetrics = editor.get_span_font_metrics(span, !fontLoadMap.get(span.meta.family || metaDefaults.family));
					const topBounds = fontMetrics.calculate_letter_bounds('M', 'top');
					span.meta.leading = (span.meta.size || metaDefaults.size) - fontMetrics.height;
					layer.y += Math.abs(span.meta.leading) - (fontMetrics.baseline - topBounds.bottom);
					editor.hasValueChanged = true;
					editor.Base_layers.render();
				});
			}

			// Create initial layer data if new layer
			if (!layer.data) {
				const { attributes } = config.TOOLS.find((tool) => tool.name === this.name);
				const meta = {};
				for (const [key, attribute] of Object.entries({
					family: 'font', size: 'size', bold: 'bold', italic: 'italic', underline: 'underline',
					strikethrough: 'strikethrough', fill_color: 'fill', stroke_color: 'stroke', stroke_size: 'stroke_size',
					kerning: 'kerning', leading: 'leading',
				})) {
					const item = attributes[attribute];
					const value = item !== null && typeof item == 'object' ? item.value : item;
					if (value != null && value !== '' && !Number.isNaN(value) && value !== metaDefaults[key]) {
						meta[key] = value;
					}
				}
				layer.data = [[{ text: '', meta }]];
			}

			editor.set_lines(layer.data);
			editor.Base_layers = this.Base_layers;
			editor.layer = layer;
			layerEditors.set(layer, editor);
		}
		if (layer._needs_update_data) {
			delete layer._needs_update_data;
			editor.hasValueChanged = true;
			editor.set_lines(JSON.parse(JSON.stringify(layer.data)));
		}
		return editor;
	}

	/**
	 * @param {{x: number, y: number}} point in document
	 * @param {object} layer
	 * @returns {{x: number, y: number}} same point, as if layer would not be rotated
	 */
	get_point_in_layer({ x, y }, layer) {
		if (!layer.rotate) {
			return { x, y };
		}
		const angle = -layer.rotate * Math.PI / 180;
		const center_x = layer.x + layer.width / 2;
		const center_y = layer.y + layer.height / 2;
		return {
			x: center_x + (x - center_x) * Math.cos(angle) - (y - center_y) * Math.sin(angle),
			y: center_y + (x - center_x) * Math.sin(angle) + (y - center_y) * Math.cos(angle),
		};
	}

	get_text_layer_at_mouse(e) {
		const layers_sorted = this.Base_layers.get_sorted_layers();
		if (config.layer.type === 'text') {
			layers_sorted.unshift(config.layer);
		}
		const mouse = this.get_mouse_info(e);
		const clickableMargin = 5;
		for (let layer of layers_sorted) {
			if (layer.type === 'text' && !this.Base_layers.is_locked(layer) && this.Base_layers.is_layer_visible(layer)) {
				const { x, y } = this.get_point_in_layer(mouse, layer);
				if (x >= layer.x - clickableMargin && x <= layer.x + layer.width + clickableMargin && y >= layer.y - clickableMargin && y <= layer.y + layer.height + clickableMargin) {
					return layer;
				}
			}
		}
		return null;
	}

}

export default Text_class;