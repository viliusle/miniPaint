/*
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

import app from './../../app.js';
import config from './../../config.js';
import Helper_class from './../../libs/helpers.js';
import Tools_translate_class from './../../modules/tools/translate.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

const Helper = new Helper_class();

const STORAGE_KEY = 'swatches';
const SWATCH_COLUMNS = 7;
const MAX_SWATCHES = 8 * SWATCH_COLUMNS - 1; //last place is for "+" button
const MAX_RECENT = SWATCH_COLUMNS;
const CHECKERBOARD = 'repeating-conic-gradient(#bbb 0% 25%, #fff 0% 50%) 0 0 / 10px 10px';

const ICONS = {
	picker: `<svg width="1em" height="1em" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
		<rect width="24" height="24" opacity="0" />
		<path d="M19.54 5.08A10.61 10.61 0 0 0 11.91 2a10 10 0 0 0-.05 20 2.58 2.58 0 0 0 2.53-1.89 2.52 2.52 0 0 0-.57-2.28.5.5 0 0 1 .37-.83h1.65A6.15 6.15 0 0 0 22 11.33a8.48 8.48 0 0 0-2.46-6.25zM15.88 15h-1.65a2.49 2.49 0 0 0-1.87 4.15.49.49 0 0 1 .12.49c-.05.21-.28.34-.59.36a8 8 0 0 1-7.82-9.11A8.1 8.1 0 0 1 11.92 4H12a8.47 8.47 0 0 1 6.1 2.48 6.5 6.5 0 0 1 1.9 4.77A4.17 4.17 0 0 1 15.88 15z" />
		<circle cx="12" cy="6.5" r="1.5" />
		<path d="M15.25 7.2a1.5 1.5 0 1 0 2.05.55 1.5 1.5 0 0 0-2.05-.55z" />
		<path d="M8.75 7.2a1.5 1.5 0 1 0 .55 2.05 1.5 1.5 0 0 0-.55-2.05z" />
		<path d="M6.16 11.26a1.5 1.5 0 1 0 2.08.4 1.49 1.49 0 0 0-2.08-.4z" />
	</svg>`,
	channels: `<svg width="1em" height="1em" viewBox="0 0 16 16" class="bi bi-card-list" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
		<path fill-rule="evenodd" d="M14.5 3h-13a.5.5 0 0 0-.5.5v9a.5.5 0 0 0 .5.5h13a.5.5 0 0 0 .5-.5v-9a.5.5 0 0 0-.5-.5zm-13-1A1.5 1.5 0 0 0 0 3.5v9A1.5 1.5 0 0 0 1.5 14h13a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 14.5 2h-13z"/>
		<path fill-rule="evenodd" d="M5 8a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7A.5.5 0 0 1 5 8zm0-2.5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5zm0 5a.5.5 0 0 1 .5-.5h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1-.5-.5z"/>
		<circle cx="3.5" cy="5.5" r=".5"/>
		<circle cx="3.5" cy="8" r=".5"/>
		<circle cx="3.5" cy="10.5" r=".5"/>
	</svg>`,
	swatches: `<svg width="1em" height="1em" viewBox="0 0 16 16" class="bi bi-grid-3x2" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
		<path fill-rule="evenodd" d="M0 3.5A1.5 1.5 0 0 1 1.5 2h13A1.5 1.5 0 0 1 16 3.5v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 0 11.5v-8zM1.5 3a.5.5 0 0 0-.5.5V7h4V3H1.5zM5 8H1v3.5a.5.5 0 0 0 .5.5H5V8zm1 0h4v4H6V8zm4-1H6V3h4v4zm1 1v4h3.5a.5.5 0 0 0 .5-.5V8h-4zm0-1V3h3.5a.5.5 0 0 1 .5.5V7h-4z"/>
	</svg>`,
};

const CHANNELS = {
	rgb: [
		{ key: 'r', title: 'Red', max: 255, color: 'text_red' },
		{ key: 'g', title: 'Green', max: 255, color: 'text_green' },
		{ key: 'b', title: 'Blue', max: 255, color: 'text_blue' },
	],
	alpha: [
		{ key: 'a', title: 'Alpha', max: 100, color: 'text_muted' }, //percents
	],
	hsl: [
		{ key: 'h', title: 'Hue', max: 360, color: '' },
		{ key: 's', title: 'Saturation', max: 100, color: '' },
		{ key: 'l', title: 'Luminosity', max: 100, color: '' },
	],
};

/**
 * @param {string} prefix of ids, sidebar and dialog can be visible together
 * @param {string} group key of CHANNELS
 * @returns {string} html, sliders with number inputs
 */
function get_channels_template(prefix, group) {
	var rows = CHANNELS[group].map(({ key, title, max, color }) => {
		//alpha is named like other channels of rgb
		var id = prefix + (group == 'alpha' ? 'rgb' : group) + '_' + key;
		return `
			<div class="ui_input_group">
				<label id="${id}_label" title="${title}" class="label_width_character ${color}"><strong>${title[0]}<span class="sr_only">${title.slice(1)}</span></strong></label>
				<input id="${id}_range" aria-labelledby="${id}_label" type="range" min="0" max="${max}" class="color_picker" />
				<input id="${id}" min="0" aria-labelledby="${id}_label" max="${max}" type="number" class="input_cw_3" />
			</div>`;
	});
	return `<div id="${prefix}color_channels_${group}" class="ui_input_grid stacked">${rows.join('')}</div>`;
}

function get_hex_template(prefix) {
	return `<input id="${prefix}color_hex" class="color_hex" title="Hex" aria-label="Hex" value="#000000" maxlength="12" type="text" spellcheck="false" autocomplete="off" />`;
}

function get_picker_template(prefix) {
	return `<input id="${prefix}color_picker_gradient" type="color" aria-label="Color Selection">`;
}

function get_swatches_template(prefix) {
	return `
		<div id="${prefix}color_swatches"></div>
		<div id="${prefix}color_recent_section" class="color_recent" hidden>
			<div class="text_muted trn">Recent colors</div>
			<div id="${prefix}color_recent"></div>
		</div>`;
}

function get_section_button_template(name, title) {
	return `
		<button type="button" id="toggle_color_${name}_section_button" aria-pressed="true" class="ui_icon_button trn" title="${title}">
			<span class="sr_only">${title}</span>
			${ICONS[name]}
		</button>`;
}

function get_sidebar_template() {
	return `
		<div class="color_panel">
			<div class="color_panel_top">
				<div id="selected_color_sample" class="ui_color_sample trn" title="Current Color Preview"></div>
				${get_hex_template('')}
				<div class="ui_button_group no_wrap">
					${get_section_button_template('picker', 'Toggle Color Picker')}
					${get_section_button_template('channels', 'Toggle Color Channels')}
					${get_section_button_template('swatches', 'Toggle Swatches')}
				</div>
			</div>
			<div id="color_section_swatches">${get_swatches_template('')}</div>
			<div id="color_section_picker">${get_picker_template('')}</div>
			${get_channels_template('', 'alpha')}
			<div id="color_section_channels">
				<div class="ui_button_group no_wrap color_channels_mode">
					<button type="button" data-mode="rgb">RGB</button>
					<button type="button" data-mode="hsl">HSL</button>
				</div>
				${get_channels_template('', 'rgb')}
				${get_channels_template('', 'hsl')}
			</div>
		</div>`;
}

function get_dialog_template() {
	var prefix = 'dialog_';
	return `
		<div class="ui_flex_group">
			<div id="dialog_color_picker_group" class="ui_flex_group column">
				${get_picker_template(prefix)}
				<div class="block_section">
					<div class="ui_input_grid stacked">
						<div class="ui_input_group">
							<label class="label_width_medium trn">Current</label>
							<div id="dialog_selected_color_sample" class="ui_color_sample"></div>
						</div>
						<div class="ui_input_group">
							<label class="label_width_medium trn">Previous</label>
							<div id="dialog_previous_color_sample" class="ui_color_sample"></div>
						</div>
					</div>
				</div>
			</div>
			<div id="dialog_color_channel_group">
				<div class="ui_input_group stacked">
					<label class="label_width_small trn">Hex</label>
					${get_hex_template(prefix)}
				</div>
				${get_channels_template(prefix, 'alpha')}
				${get_channels_template(prefix, 'rgb')}
				${get_channels_template(prefix, 'hsl')}
				<div class="block_section">${get_swatches_template(prefix)}</div>
			</div>
		</div>`;
}

/**
 * @param {string} text abc, aabbcc or aabbccdd, with or without #
 * @returns {object|null} hex: "#aabbcc", a: 0-255, only if it was in the text
 */
function parse_hex(text) {
	var value = text.trim().replace(/^#/, '').toLowerCase();
	if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) {
		return null;
	}
	if (value.length == 3) {
		value = [...value].map((char) => char + char).join('');
	}
	var result = { hex: '#' + value.slice(0, 6) };
	if (value.length == 8) {
		result.a = parseInt(value.slice(6), 16);
	}
	return result;
}

/**
 * @param {*} value
 * @param {number} max
 * @returns {number} in range from 0 to 1
 */
function get_ratio(value, max) {
	return Math.min(max, Math.max(0, parseFloat(value) || 0)) / max;
}

/**
 * GUI class responsible for rendering colors block on right sidebar, and content of color picker dialog
 */
class GUI_colors_class {

	constructor() {
		this.el = null;
		this.COLOR = '#000000';
		this.ALPHA = 255;
		this.colorNotSet = true;
		this.uiType = null;
		this.inputs = null;
		this.exact = null; //hsl and hsv of current color, not rounded to rgb
		this.save_timeout = null;
		this.swatch_menu = null;
		this.Helper = new Helper_class();
		this.Tools_translate = new Tools_translate_class();
		this.render_ui_deferred = Helper.throttle(this.render_ui_deferred, 50);
	}

	render_main_colors(uiType) {
		this.uiType = uiType || 'sidebar';
		if (this.uiType === 'dialog') {
			this.el = document.getElementById('dialog_color_picker');
			this.el.innerHTML = get_dialog_template();
		} else {
			var saved_color = parse_hex(String(this.Helper.getCookie('color')));
			if (saved_color != null) config.COLOR = saved_color.hex;
			this.load_swatches();
			this.el = document.getElementById('toggle_colors');
			this.el.innerHTML = get_sidebar_template();
		}
		this.init_components();
		if (config.LANG != 'en') {
			this.Tools_translate.translate(config.LANG, this.el);
		}
	}

	init_components() {
		const is_dialog = this.uiType === 'dialog';

		// Store references to all inputs in DOM
		const idPrefix = is_dialog ? 'dialog_' : '';
		const get_channel = (id) => ({
			range: $(`#${idPrefix}${id}_range`, this.el),
			number: $(`#${idPrefix}${id}`, this.el)
		});
		this.inputs = {
			sample: $(`#${idPrefix}selected_color_sample`, this.el),
			swatches: $(`#${idPrefix}color_swatches`, this.el),
			recent: $(`#${idPrefix}color_recent`, this.el),
			recentSection: $(`#${idPrefix}color_recent_section`, this.el),
			pickerGradient: $(`#${idPrefix}color_picker_gradient`, this.el),
			hex: $(`#${idPrefix}color_hex`, this.el),
			rgb: { r: get_channel('rgb_r'), g: get_channel('rgb_g'), b: get_channel('rgb_b') },
			alpha: get_channel('rgb_a'),
			hsl: { h: get_channel('hsl_h'), s: get_channel('hsl_s'), l: get_channel('hsl_l') }
		};

		if (!is_dialog) {
			this.init_section('picker', true);
			this.init_section('channels', false);
			this.init_section('swatches', false);
			this.init_channels_mode();
			this.inputs.sample.on('click', () => {
				$('#toggle_color_picker_section_button', this.el).trigger('click');
			});
			//last color, if page is closed before it was saved
			window.addEventListener('pagehide', () => this.save_color());
		}

		// Initialize color swatches
		for (const key of ['swatches', 'recent']) {
			this.inputs[key]
				.uiSwatches({ cols: SWATCH_COLUMNS, editable: !is_dialog && key === 'swatches' })
				.on('input', () => {
					this.set_color({ hex: this.inputs[key].uiSwatches('get_selected_hex') });
				});
		}
		if (!is_dialog) {
			this.inputs.swatches
				.on('swatch_add', () => this.add_swatches([config.COLOR]))
				.on('swatch_delete', (event, index) => this.delete_swatch(index))
				.on('swatch_menu', (event, index, x, y) => this.open_swatch_menu(index, x, y));
		}

		// Initialize color picker gradient
		this.inputs.pickerGradient
			.uiColorPickerGradient()
			.on('input', () => {
				const hsv = this.inputs.pickerGradient.uiColorPickerGradient('get_hsv');
				this.set_color({
					h: hsv.h * 360,
					s: hsv.s * 100,
					v: hsv.v * 100
				});
			});

		// Initialize hex entry
		this.inputs.hex
			.on('input', () => {
				const definition = parse_hex(this.inputs.hex.val());
				if (definition != null) {
					//text is not changed while typing: #abc can be start of #abcdef
					this.set_color(definition, { keep_hex: true });
				}
				this.inputs.hex[0].setCustomValidity(definition != null ? '' : 'Invalid Hex Code');
			})
			.on('blur', () => {
				this.inputs.hex.val(this.get_color());
				this.inputs.hex[0].setCustomValidity('');
			});

		// Initialize the color sliders
		const sliderInputs = [
			...Object.entries(this.inputs.rgb),
			...Object.entries(this.inputs.hsl),
			['a', this.inputs.alpha],
		];
		for (const [key, input] of sliderInputs) {
			const set_value = (value) => {
				this.set_color({ [key]: key === 'a' ? get_ratio(value, 100) * 255 : value });
			};
			input.range
				.uiRange()
				.on('input', () => set_value(input.range.uiRange('get_value')));
			input.number
				.uiNumberInput()
				.on('input', () => set_value(input.number.uiNumberInput('get_value')));
		}

		// Update all inputs from config.COLOR
		this.render_swatches();
		this.render_selected_color();
	}

	/**
	 * button that shows or hides section of panel, state is remembered
	 *
	 * @param {string} name
	 * @param {boolean} is_visible default state
	 */
	init_section(name, is_visible) {
		const cookie = 'toggle_color_' + name;
		const button = $(`#toggle_color_${name}_section_button`, this.el);
		const section = $(`#color_section_${name}`, this.el);
		const show = (value) => {
			is_visible = value;
			button.attr('aria-pressed', value ? 'true' : 'false');
			section.prop('hidden', !value);
		};

		const saved = this.Helper.getCookie(cookie);
		show(saved != null ? saved == 1 : is_visible);
		button.on('click', () => {
			show(!is_visible);
			this.Helper.setCookie(cookie, is_visible ? 1 : 0);
		});
	}

	/**
	 * RGB or HSL sliders, both would take too much space in sidebar
	 */
	init_channels_mode() {
		const buttons = $('.color_channels_mode button', this.el);
		const show = (mode) => {
			buttons.each((i, button) => {
				button.setAttribute('aria-pressed', button.dataset.mode == mode);
				$(`#color_channels_${button.dataset.mode}`, this.el).prop('hidden', button.dataset.mode != mode);
			});
		};

		show(this.Helper.getCookie('color_channels_mode') == 'hsl' ? 'hsl' : 'rgb');
		buttons.on('click', (event) => {
			show(event.currentTarget.dataset.mode);
			this.Helper.setCookie('color_channels_mode', event.currentTarget.dataset.mode);
		});
	}

	get_color() {
		return this.uiType === 'dialog' ? this.COLOR : config.COLOR;
	}

	get_alpha() {
		return this.uiType === 'dialog' ? this.ALPHA : config.ALPHA;
	}

	/**
	 * @returns {object} hsl and hsv of current color, as they were chosen: rgb of grey color does not have hue
	 */
	get_exact() {
		const color = this.get_color();
		if (this.exact == null || this.exact.color !== color) {
			const { r, g, b } = Helper.hexToRgb(color);
			this.exact = { color, hsl: Helper.rgbToHsl(r, g, b), hsv: Helper.rgbToHsv(r, g, b) };
		}
		return this.exact;
	}

	/**
	 * Changes the config.COLOR variable based on the given input.
	 * @param {*} definition object contains the value of the color to change:
	 *                       hex   - set the color as a hex code
	 *                       r,g,b - set the color as red, green, blue values [0-255]
	 *                       a     - set the color alpha [0-255]
	 *                       h,s,l - set the color as hue [0-360], saturation [0-100], luminosity [0-100]
	 *                       h,s,v - set the color as hue [0-360], saturation [0-100], value [0-100]
	 * @param {*} options additional options:
	 *                    keep_hex - do not change text of hex input
	 */
	set_color(definition, options = {}) {
		let newColor = null;
		let newAlpha = null;
		let hsl = null;
		let hsv = null;
		// Set new color by hex code
		if ('hex' in definition) {
			const parsed = parse_hex(String(definition.hex));
			if (parsed != null) {
				newColor = parsed.hex;
			}
		}
		// Set new color by rgb
		else if ('r' in definition || 'b' in definition || 'g' in definition) {
			const rgb = { ...Helper.hexToRgb(this.get_color()), ...definition };
			const [r, g, b] = [rgb.r, rgb.g, rgb.b].map((value) => Math.round(get_ratio(value, 255) * 255));
			newColor = Helper.rgbToHex(r, g, b);
		}
		// Set new color by hsv
		else if ('v' in definition) {
			const previous = this.get_exact().hsv;
			hsv = {
				h: 'h' in definition ? get_ratio(definition.h, 360) : previous.h,
				s: 's' in definition ? get_ratio(definition.s, 100) : previous.s,
				v: get_ratio(definition.v, 100)
			};
			hsl = Helper.hsvToHsl(hsv.h, hsv.s, hsv.v);
			newColor = Helper.hsvToHex(hsv.h, hsv.s, hsv.v);
		}
		// Set new color by hsl
		else if ('h' in definition || 's' in definition || 'l' in definition) {
			const previous = this.get_exact().hsl;
			hsl = {
				h: 'h' in definition ? get_ratio(definition.h, 360) : previous.h,
				s: 's' in definition ? get_ratio(definition.s, 100) : previous.s,
				l: 'l' in definition ? get_ratio(definition.l, 100) : previous.l
			};
			hsv = Helper.hslToHsv(hsl.h, hsl.s, hsl.l);
			newColor = Helper.hslToHex(hsl.h, hsl.s, hsl.l);
		}
		// Set new alpha
		if ('a' in definition) {
			newAlpha = Math.round(get_ratio(definition.a, 255) * 255);
		}
		if (newColor == null && newAlpha == null) {
			return;
		}

		if (this.uiType === 'dialog') {
			this.COLOR = newColor ?? this.COLOR;
			this.ALPHA = newAlpha ?? this.ALPHA;
			if (this.colorNotSet) {
				this.colorNotSet = false;
				this.render_sample($('#dialog_previous_color_sample', this.el)[0]);
			}
		} else {
			config.COLOR = newColor ?? config.COLOR;
			config.ALPHA = newAlpha ?? config.ALPHA;
			if (app.GUI != null && app.GUI.GUI_object != null) {
				app.GUI.GUI_object.sync();
			}
			//once after dragging
			clearTimeout(this.save_timeout);
			this.save_timeout = setTimeout(() => this.save_color(), 300);
		}
		if (hsl != null) {
			this.exact = { color: newColor, hsl, hsv };
		}
		this.render_selected_color(options);
	}

	save_color() {
		clearTimeout(this.save_timeout);
		this.Helper.setCookie('color', config.COLOR);
	}

	/**
	 * Renders current color defined in the config to all color fields
	 * @param {*} options see set_color()
	 */
	render_selected_color(options = {}) {
		const COLOR = this.get_color();
		const alpha = Math.round(this.get_alpha() / 255 * 100);

		this.render_sample(this.inputs.sample[0]);
		this.inputs.swatches.uiSwatches('set_selected_hex', COLOR);
		this.inputs.recent.uiSwatches('set_selected_hex', COLOR);

		if (!options.keep_hex) {
			this.inputs.hex[0].value = COLOR;
			this.inputs.hex[0].setCustomValidity('');
		}

		const rgb = Helper.hexToRgb(COLOR);
		for (let key in this.inputs.rgb) {
			this.inputs.rgb[key].range.uiRange('set_value', rgb[key]);
			this.inputs.rgb[key].number.uiNumberInput('set_value', rgb[key]);
		}
		this.inputs.alpha.range.uiRange('set_value', alpha);
		this.inputs.alpha.number.uiNumberInput('set_value', alpha);

		const { hsl } = this.get_exact();
		for (let key in this.inputs.hsl) {
			const value = Math.round(hsl[key] * (key === 'h' ? 360 : 100));
			this.inputs.hsl[key].range.uiRange('set_value', value);
			this.inputs.hsl[key].number.uiNumberInput('set_value', value);
		}

		this.render_ui_deferred();
	}

	/**
	 * shows current color with its transparency
	 *
	 * @param {HTMLElement} element
	 */
	render_sample(element) {
		const color = this.get_color() + this.Helper.hex(this.get_alpha());
		element.style.background = `linear-gradient(${color}, ${color}), ${CHECKERBOARD}`;
	}

	/**
	 * Renders the color gradients in each channel's color range selection.
	 * This function is throttled due to expensive operations on low-end systems.
	 */
	render_ui_deferred() {
		const COLOR = this.get_color();
		const { hsl, hsv } = this.get_exact();

		// RGB
		const { r, g, b } = Helper.hexToRgb(COLOR);
		const rgb = { r, g, b };
		for (let rgbKey in rgb) {
			const rangeMin = { ...rgb, [rgbKey]: 0 };
			const rangeMax = { ...rgb, [rgbKey]: 255 };
			this.inputs.rgb[rgbKey].range.uiRange('set_background',
				`linear-gradient(to right, ${ Helper.rgbToHex(rangeMin.r, rangeMin.g, rangeMin.b) }, ${ Helper.rgbToHex(rangeMax.r, rangeMax.g, rangeMax.b) })`
			);
		}
		// A
		this.inputs.alpha.range.uiRange('set_background',
			`linear-gradient(to right, ${ COLOR }00, ${ COLOR }), ${ CHECKERBOARD }`
		);
		// HSV
		this.inputs.pickerGradient.uiColorPickerGradient('set_hsv', { ...hsv });
		// HSL - H
		const hues = [0, 1, 2, 3, 4, 5, 6].map((i) => Helper.hslToHex(i / 6, hsl.s, hsl.l));
		this.inputs.hsl.h.range.uiRange('set_background', `linear-gradient(to right, ${ hues.join(', ') })`);
		// HSL - S
		this.inputs.hsl.s.range.uiRange('set_background',
			`linear-gradient(to right, ${ Helper.hslToHex(hsl.h, 0, hsl.l) }, ${ Helper.hslToHex(hsl.h, 1, hsl.l) })`
		);
		// HSL - L
		this.inputs.hsl.l.range.uiRange('set_background',
			`linear-gradient(to right, #000000 0%, ${ Helper.hslToHex(hsl.h, hsl.s, 0.5) } 50%, #ffffff 100%)`
		);
	}

	//swatches

	load_swatches() {
		try {
			var saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
			var get_valid = (list) => [...new Set(list.map((hex) => parse_hex(String(hex))?.hex).filter(Boolean))];
			if (Array.isArray(saved.default)) {
				config.swatches.default = get_valid(saved.default).slice(0, MAX_SWATCHES);
			}
			if (Array.isArray(saved.recent)) {
				config.swatches.recent = get_valid(saved.recent).slice(0, MAX_RECENT);
			}
		}
		catch (error) {
			//storage is disabled or broken
		}
	}

	render_swatches() {
		for (const [key, colors] of [['swatches', config.swatches.default], ['recent', config.swatches.recent]]) {
			this.inputs[key].uiSwatches('set_all_hex', colors);
			this.inputs[key].uiSwatches('set_selected_hex', this.get_color());
		}
		this.inputs.recentSection.prop('hidden', config.swatches.recent.length == 0);
	}

	/**
	 * @param {object} values new lists of config.swatches
	 */
	update_swatches(values) {
		Object.assign(config.swatches, values);
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(config.swatches));
		}
		catch (error) {
			//storage is disabled or full, swatches work until page is closed
		}
		this.render_swatches();
	}

	/**
	 * adds colors that are not in swatches yet
	 *
	 * @param {string[]} colors hex
	 * @returns {boolean} false if there was no space for all of them
	 */
	add_swatches(colors) {
		var all = [...new Set([...config.swatches.default, ...colors.map((hex) => hex.toLowerCase())])];
		this.update_swatches({ default: all.slice(0, MAX_SWATCHES) });
		if (all.length > MAX_SWATCHES) {
			alertify.error('There is no space for more swatches.');
			return false;
		}
		return true;
	}

	replace_swatch(index, hex) {
		//same color can not be twice
		this.update_swatches({
			default: config.swatches.default.map((item, i) => i == index ? hex : item).filter((item, i) => i == index || item != hex),
		});
	}

	delete_swatch(index) {
		this.update_swatches({ default: config.swatches.default.filter((item, i) => i != index) });
	}

	/**
	 * remembers color that was used: painted, filled, or chosen in dialog
	 *
	 * @param {string} hex
	 */
	add_recent(hex = config.COLOR) {
		hex = hex.slice(0, 7).toLowerCase();
		if (config.swatches.recent[0] == hex) {
			return;
		}
		this.update_swatches({ recent: [hex, ...config.swatches.recent.filter((item) => item != hex)].slice(0, MAX_RECENT) });
	}

	open_swatch_menu(index, x, y) {
		this.close_swatch_menu();

		var menu = document.createElement('div');
		menu.id = 'swatch_menu';
		menu.setAttribute('role', 'menu');
		var add_item = (title, run) => {
			var item = document.createElement('button');
			item.type = 'button';
			item.setAttribute('role', 'menuitem');
			item.textContent = this.Tools_translate.get_text(title);
			item.addEventListener('click', () => {
				this.close_swatch_menu();
				run();
			});
			menu.appendChild(item);
		};
		add_item('Replace with Current Color', () => this.replace_swatch(index, config.COLOR));
		add_item('Delete', () => this.delete_swatch(index));
		menu.addEventListener('keydown', (event) => this.on_swatch_menu_key(event));
		document.body.appendChild(menu);

		//fully visible
		menu.style.left = Math.max(5, Math.min(x, window.innerWidth - menu.offsetWidth - 5)) + 'px';
		menu.style.top = Math.max(5, Math.min(y, window.innerHeight - menu.offsetHeight - 5)) + 'px';
		menu.firstElementChild.focus({ preventScroll: true });

		var controller = new AbortController();
		document.addEventListener('pointerdown', (event) => {
			if (!menu.contains(event.target)) {
				this.close_swatch_menu();
			}
		}, { capture: true, signal: controller.signal });
		window.addEventListener('resize', () => this.close_swatch_menu(), { signal: controller.signal });
		this.swatch_menu = { element: menu, controller };
	}

	close_swatch_menu() {
		if (this.swatch_menu != null) {
			this.swatch_menu.controller.abort();
			this.swatch_menu.element.remove();
			this.swatch_menu = null;
		}
	}

	/**
	 * keys of focused menu. Other ones, like shortcuts of tools, work as usual.
	 *
	 * @param {KeyboardEvent} event
	 */
	on_swatch_menu_key(event) {
		var item = event.target;
		if (event.key == 'ArrowUp' || event.key == 'ArrowDown') {
			//there are only 2 items
			(item.nextElementSibling || item.previousElementSibling).focus();
		}
		else if (event.key == 'Enter' || event.key == ' ') {
			item.click();
		}
		else if (event.key == 'Escape') {
			this.close_swatch_menu();
		}
		else {
			return;
		}
		//otherwise layer is moved, shape is deselected...
		event.preventDefault();
		event.stopPropagation();
	}

}

export default GUI_colors_class;
