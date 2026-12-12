/*
 * PSD files: text layers. They are saved as pixels together with editable text data.
 *
 * When PSD is opened, text becomes editable text layer only if it looks the same: browser must have the font, and size
 * of rendered text must match pixels that are in the file. Otherwise these pixels are used (see psd-open.js).
 */

import app from './../../app.js';
import config from './../../config.js';
import { metaDefaults, wait_font } from './../../tools/text.js';
import { color_from_psd, color_to_psd, parse_color } from './psd-values.js';
import { get_layer_area, render_layer } from './psd-pixels.js';

const FONT_STYLES = {
	'': {},
	regular: {},
	roman: {},
	normal: {},
	bold: { bold: true },
	italic: { italic: true },
	oblique: { italic: true },
	bolditalic: { bold: true, italic: true },
	boldoblique: { bold: true, italic: true },
};
//PostScript names that are not made from font name: base name, postfix of all styles
const SPECIAL_FONTS = {
	'Arial': ['Arial', 'MT'],
	'Times New Roman': ['TimesNewRomanPS', 'MT'],
};
//these have no "-Regular" in name
const NO_REGULAR = ['Verdana', 'Tahoma', 'Impact', 'Courier', 'Helvetica', 'Monospace'];

const AUTO_LEADING = 1.2;

function get_text_tool() {
	return app.Layers.Base_gui.GUI_tools.tools_modules.text.object;
}

/**
 * @param {string} family
 * @param {boolean} bold
 * @param {boolean} italic
 * @returns {string} PostScript name
 */
export function get_postscript_name(family, bold, italic) {
	var [base, postfix] = SPECIAL_FONTS[family] || [family.replace(/[^a-z0-9]/gi, ''), ''];
	var style = (bold ? 'Bold' : '') + (italic ? 'Italic' : '');
	if (style == '' && !SPECIAL_FONTS[family] && !NO_REGULAR.includes(family)) {
		style = 'Regular';
	}
	return base + (style ? '-' + style : '') + postfix;
}

/**
 * @param {string} name PostScript name
 * @returns {{family: string, bold: boolean, italic: boolean}|null} null if app does not have this font
 */
export function parse_postscript_name(name) {
	var [base, style] = String(name).split('-');
	base = base.toLowerCase().replace(/(ps)?(mt)?$/, '');
	style = (style || '').toLowerCase().replace(/mt$/, '');
	var family = config.FONTS.find((font) => font.toLowerCase().replace(/[^a-z0-9]/g, '') == base);
	if (family == null || !FONT_STYLES.hasOwnProperty(style)) {
		return null;
	}
	return Object.assign({ family: family, bold: false, italic: false }, FONT_STYLES[style]);
}

/**
 * Returns text data for PSD layer.
 *
 * @param {object} layer text layer
 * @returns {object|null} null if it can not be saved as text, only as pixels
 */
export function text_to_psd(layer) {
	var params = layer.params;
	if (params.text_direction != 'ltr' || params.valign != 'top' || !Array.isArray(layer.data)) {
		return null;
	}
	//text is placed with editor of layer copy, so layer does not change
	var copy = Object.assign({}, layer);
	var editor = get_text_tool().get_editor(copy);
	editor.calculate_text_placement(document.createElement('canvas').getContext('2d'), copy);
	var first_line = editor.lineRenderInfo.wrapSizes[0];

	var text = '';
	var runs = [];
	layer.data.forEach((spans, index) => {
		spans.forEach((span, span_index) => {
			var part = span.text;
			if (span_index == spans.length - 1 && index < layer.data.length - 1) {
				part += '\n';
			}
			if (part != '') {
				text += part;
				runs.push({ length: part.length, style: get_style(span, editor) });
			}
		});
	});
	if (text.trim() == '') {
		return null;
	}

	var is_box = params.boundary != 'dynamic';
	var halign = ['center', 'right'].includes(params.halign) ? params.halign : 'left';
	//text starts 1px from layer position
	var x = layer.x + 1;
	var y = layer.y + 1;
	if (!is_box) {
		//point text: position of baseline
		x += { left: 0, center: 0.5, right: 1 }[halign] * editor.textBoundaryWidth;
		y += first_line.baseline;
	}
	//rotated around center of layer
	var angle = (layer.rotate || 0) * Math.PI / 180;
	var cos = Math.cos(angle);
	var sin = Math.sin(angle);
	var center_x = layer.x + layer.width / 2;
	var center_y = layer.y + layer.height / 2;

	return Object.assign({
		text: text,
		transform: [
			cos, sin, -sin, cos,
			center_x + (x - center_x) * cos - (y - center_y) * sin,
			center_y + (x - center_x) * sin + (y - center_y) * cos,
		],
		antiAlias: 'smooth',
		orientation: 'horizontal',
		style: runs[0].style,
		styleRuns: runs,
		paragraphStyle: { justification: halign },
	}, is_box ? { shapeType: 'box', boxBounds: [0, 0, layer.width, layer.height] } : { shapeType: 'point' });
}

function get_style(span, editor) {
	var meta = {};
	for (var name in metaDefaults) {
		meta[name] = span.meta[name] != null ? span.meta[name] : metaDefaults[name];
	}
	return {
		font: { name: get_postscript_name(meta.family, meta.bold, meta.italic) },
		fontSize: meta.size,
		autoLeading: false,
		leading: Math.max(0, editor.get_span_font_metrics(span, true).height + meta.leading),
		tracking: Math.round(meta.kerning / meta.size * 1000),
		underline: meta.underline,
		strikethrough: meta.strikethrough,
		fillColor: color_to_psd(meta.fill_color),
		fillFlag: parse_color(meta.fill_color).alpha > 0,
		strokeColor: color_to_psd(meta.stroke_color),
		strokeFlag: meta.stroke_size > 0,
		outlineWidth: meta.stroke_size,
	};
}

/**
 * Returns settings of text layer.
 *
 * @param {object} psd_layer layer of PSD, its position is position of its pixels
 * @returns {Promise<object|null>} null if text would not look the same
 */
export async function text_from_psd(psd_layer) {
	var text = psd_layer.text;
	var [a, b, c, d] = text.transform || [1, 0, 0, 1];
	var scale = Math.hypot(a, b);
	var is_similar = Math.abs(a - d) < 0.01 * scale && Math.abs(b + c) < 0.01 * scale;
	if (!(scale > 0) || !is_similar || text.orientation == 'vertical' || (text.warp && text.warp.style
		&& text.warp.style != 'none') || (text.textPath && text.textPath.bezierCurve) || psd_layer.right <= psd_layer.left) {
		return null;
	}
	var alignments = [text.paragraphStyle, ...(text.paragraphStyleRuns || []).map((run) => run.style)]
		.map((style) => style && style.justification).filter((value) => value);
	var halign = (alignments[0] || 'left');
	if (!['left', 'center', 'right'].includes(halign) || alignments.some((value) => value != halign)) {
		return null;
	}

	//text with styles, as lines of spans
	var runs = text.styleRuns && text.styleRuns.length > 0 ? text.styleRuns : [{ length: text.text.length, style: {} }];
	var families = new Set();
	var lines = [[]];
	var position = 0;
	var last_span = null;
	for (var run of runs) {
		var span = get_span(Object.assign({}, text.style, run.style), scale);
		if (span == null) {
			return null;
		}
		families.add(span.meta.family || metaDefaults.family);
		last_span = span;
		//\u0003 is line break inside of paragraph
		text.text.slice(position, position + run.length).split(/[\n\u0003]/).forEach((part, index) => {
			if (index > 0) {
				lines.push([]);
			}
			if (part != '') {
				lines[lines.length - 1].push({ text: part, meta: Object.assign({}, span.meta), line_height: span.line_height });
			}
		});
		position += run.length;
	}
	for (var line of lines) {
		if (line.length == 0) {
			line.push({ text: '', meta: Object.assign({}, last_span.meta), line_height: last_span.line_height });
		}
	}
	for (var family of families) {
		if (!await wait_font(family, 5000)) {
			return null;
		}
	}

	var is_box = text.shapeType == 'box' && text.boxBounds != null;
	var layer = {
		type: 'text',
		render_function: ['text', 'render'],
		is_vector: true,
		x: 0,
		y: 0,
		width: is_box ? Math.round((text.boxBounds[2] - text.boxBounds[0]) * scale) : 1,
		height: is_box ? Math.round((text.boxBounds[3] - text.boxBounds[1]) * scale) : 1,
		rotate: Math.round(Math.atan2(b, a) * 180 / Math.PI),
		filters: [],
		params: {
			boundary: is_box ? 'box' : 'dynamic',
			kerning: 'metrics',
			text_direction: 'ltr',
			wrap_direction: 'ttb',
			halign: halign,
			valign: 'top',
			wrap: is_box ? 'word' : 'letter',
		},
		data: lines,
	};
	if (layer.rotate < 0) {
		layer.rotate += 360;
	}

	//sizes are known when text is placed. Layer is copied, because editor keeps data of its layer.
	var editor = get_text_tool().get_editor(Object.assign({}, layer));
	for (var line of lines) {
		for (var item of line) {
			var leading = Math.round((item.line_height - editor.get_span_font_metrics(item, true).height) * 100) / 100;
			if (leading != 0) {
				item.meta.leading = leading;
			}
			delete item.line_height;
		}
	}
	if (!is_box) {
		editor.calculate_text_placement(document.createElement('canvas').getContext('2d'), layer);
		//same as in text tool
		layer.width = Math.max(9, editor.textBoundaryWidth + 1);
		layer.height = Math.max(9, editor.textBoundaryHeight + 1);
	}

	//compare with pixels of file
	var max_size = Math.max(...lines.flat().map((item) => item.meta.size || metaDefaults.size));
	var rendered = render_layer(layer, get_layer_area(layer, max_size));
	if (rendered == null) {
		return null;
	}
	var width = psd_layer.right - psd_layer.left;
	var height = psd_layer.bottom - psd_layer.top;
	if (Math.abs(rendered.right - rendered.left - width) > Math.max(3, width * 0.03)
		|| Math.abs(rendered.bottom - rendered.top - height) > Math.max(3, height * 0.05)) {
		return null;
	}
	var align = { left: 0, center: 0.5, right: 1 }[halign];
	layer.x = Math.round(psd_layer.left + width * align - rendered.left * (1 - align) - rendered.right * align);
	layer.y = psd_layer.top - rendered.top;
	return layer;
}

/**
 * @param {object} style
 * @param {number} scale
 * @returns {{meta: object, line_height: number}|null} null if style is not supported
 */
function get_span(style, scale) {
	var font = style.font && parse_postscript_name(style.font.name);
	var is_default = (value, default_value) => value == null || Math.abs(value - default_value) < 0.001;
	if (!font || !is_default(style.horizontalScale, 1) || !is_default(style.verticalScale, 1)
		|| !is_default(style.baselineShift, 0) || !is_default(style.fontCaps, 0) || !is_default(style.fontBaseline, 0)) {
		return null;
	}
	var font_size = style.fontSize == null ? 12 : style.fontSize;
	var size = Math.round(font_size * scale * 100) / 100;
	var has_stroke = style.strokeFlag === true && style.outlineWidth > 0;
	var meta = {
		family: font.family,
		size: size,
		bold: font.bold || style.fauxBold === true,
		italic: font.italic || style.fauxItalic === true,
		underline: style.underline === true,
		strikethrough: style.strikethrough === true,
		fill_color: style.fillFlag === false ? '#ffffff00' : color_from_psd(style.fillColor),
		stroke_color: has_stroke ? color_from_psd(style.strokeColor) : metaDefaults.stroke_color,
		stroke_size: has_stroke ? Math.round(style.outlineWidth * scale * 10) / 10 : 0,
		kerning: Math.round((style.tracking || 0) / 1000 * size * 10) / 10,
	};
	//defaults are not saved in text layer
	for (var name in meta) {
		if (meta[name] === metaDefaults[name]) {
			delete meta[name];
		}
	}
	var leading = style.autoLeading === false && style.leading != null ? style.leading : font_size * AUTO_LEADING;
	return { meta: meta, line_height: leading * scale };
}
