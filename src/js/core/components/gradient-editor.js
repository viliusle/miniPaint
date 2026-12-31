/*
 * Editor of gradient colors: canvas with markers (also in Gradient Map dialog), and dialog of gradient tool.
 */

import config from './../../config.js';
import Dialog_class from './../../libs/popup.js';
import { get_valid_stops, get_css_gradient, create_stop } from './../../libs/gradient.js';

//gradient is 256 px wide, with padding on each side, markers of colors are below it
const WIDTH = 256;
const PADDING = 8;
const HEIGHT = 24;
const MARKER = 14;
const STOP_DISTANCE = 10; //px, click on existing stop

//used strings: "Color to Transparent", "Black to White", "Rainbow", "Sunset", "Metal"
const PRESETS = [
	['Color to Transparent', () => [[0, config.COLOR, 100], [1, config.COLOR, 0]]],
	['Black to White', () => [[0, '#000000', 100], [1, '#ffffff', 100]]],
	['Rainbow', () => ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000']
		.map((color, i, list) => [Math.round(i / (list.length - 1) * 1000) / 1000, color, 100])],
	['Sunset', () => [[0, '#2b1055', 100], [0.45, '#c2416b', 100], [0.75, '#ff8c42', 100], [1, '#ffe29a', 100]]],
	['Metal', () => [[0, '#5b6670', 100], [0.35, '#eef2f5', 100], [0.5, '#8f9ba6', 100], [0.7, '#ffffff', 100], [1, '#6c7782', 100]]],
];

/**
 * @param {string} id
 * @returns {string} html of canvas for Gradient_editor
 */
export function get_gradient_canvas(id) {
	return '<canvas id="' + id + '" class="gradient_editor" width="' + (WIDTH + PADDING * 2) + '" height="' + (HEIGHT + MARKER)
		+ '"></canvas><div class="trn">Click to add color, double click to remove it.</div>';
}

/**
 * gradient on canvas: click adds color, drag moves it, double click removes it
 */
export class Gradient_editor {

	/**
	 * @param {HTMLCanvasElement} canvas
	 * @param {object} options
	 * @param {function} options.get_stops array of [position, '#rrggbb', opacity 0-100 (optional)], sorted, changed in place
	 * @param {int} options.max position of the end: 255 - positions are integers, 1 - any numbers
	 * @param {function} options.on_select called with selected stop
	 * @param {function} options.on_change
	 */
	constructor(canvas, options) {
		this.canvas = canvas;
		this.options = options;
		this.selected = options.get_stops()[0];
		this.is_dragged = false;

		canvas.addEventListener('pointerdown', (event) => this.pointerdown(event));
		canvas.addEventListener('pointermove', (event) => this.pointermove(event));
		canvas.addEventListener('pointerup', () => { this.is_dragged = false; });
		canvas.addEventListener('pointercancel', () => { this.is_dragged = false; });
		canvas.addEventListener('dblclick', (event) => this.remove(this.find_stop(this.get_position(event))));
	}

	select(index) {
		this.selected = this.options.get_stops()[index];
		this.options.on_select(this.selected);
		this.draw();
	}

	/**
	 * returns mouse position 0 - max
	 */
	get_position(event) {
		var { max } = this.options;
		var rect = this.canvas.getBoundingClientRect();
		var x = (event.clientX - rect.left - this.canvas.clientLeft) * this.canvas.width / this.canvas.clientWidth;
		var position = Math.min(1, Math.max(0, (x - PADDING) / (WIDTH - 1)));
		return max == 1 ? Math.round(position * 1000) / 1000 : Math.round(position * max);
	}

	/**
	 * returns index of nearest stop, -1 if it is too far
	 */
	find_stop(position) {
		var distances = this.options.get_stops().map((stop) => Math.abs(stop[0] - position));
		var min_distance = Math.min(...distances);
		return min_distance / this.options.max * WIDTH <= STOP_DISTANCE ? distances.indexOf(min_distance) : -1;
	}

	/**
	 * @returns {Array} stops with positions 0-1, see libs/gradient.js
	 */
	get_unit_stops() {
		return get_valid_stops(this.options.get_stops().map((stop) => [stop[0] / this.options.max, stop[1], stop[2]]));
	}

	pointerdown(event) {
		if (event.button != 0) {
			return;
		}
		event.preventDefault();
		var position = this.get_position(event);
		var stops = this.options.get_stops();
		var index = this.find_stop(position);
		if (index == -1) {
			index = stops.findIndex((stop) => stop[0] > position);
			index = index == -1 ? stops.length : index;
			var stop = create_stop(this.get_unit_stops(), position / this.options.max);
			stops.splice(index, 0, [position, ...stop.slice(1, stops[0].length)]);
			this.options.on_change();
		}
		this.select(index);
		this.is_dragged = true;
		this.canvas.setPointerCapture(event.pointerId);
	}

	pointermove(event) {
		if (!this.is_dragged) {
			return;
		}
		//stop stays between its neighbours
		var stops = this.options.get_stops();
		var index = stops.indexOf(this.selected);
		var min = index > 0 ? stops[index - 1][0] : 0;
		var max = index < stops.length - 1 ? stops[index + 1][0] : this.options.max;
		this.selected[0] = Math.min(max, Math.max(min, this.get_position(event)));
		this.options.on_select(this.selected);
		this.options.on_change();
	}

	remove(index) {
		var stops = this.options.get_stops();
		if (index == -1 || stops.length <= 2) {
			return;
		}
		stops.splice(index, 1);
		this.is_dragged = false;
		this.select(0);
		this.options.on_change();
	}

	remove_selected() {
		this.remove(this.options.get_stops().indexOf(this.selected));
	}

	draw() {
		var ctx = this.canvas.getContext('2d');
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		ctx.translate(PADDING, 0);

		//transparent part
		ctx.fillStyle = '#ffffff';
		ctx.fillRect(0, 0, WIDTH, HEIGHT);
		ctx.fillStyle = '#bbbbbb';
		for (var x = 0; x < WIDTH; x += 8) {
			for (var y = x % 16; y < HEIGHT; y += 16) {
				ctx.fillRect(x, y, 8, 8);
			}
		}
		var gradient = ctx.createLinearGradient(0, 0, WIDTH, 0);
		for (var [position, color, opacity] of this.get_unit_stops()) {
			gradient.addColorStop(position, color + Math.round(opacity * 2.55).toString(16).padStart(2, '0'));
		}
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, WIDTH, HEIGHT);

		for (var stop of this.options.get_stops()) {
			var center = Math.round(stop[0] / this.options.max * (WIDTH - 1));
			ctx.beginPath();
			ctx.moveTo(center + 0.5, HEIGHT - 3);
			ctx.lineTo(center + 6, HEIGHT + 4);
			ctx.lineTo(center + 6, HEIGHT + MARKER - 2);
			ctx.lineTo(center - 5, HEIGHT + MARKER - 2);
			ctx.lineTo(center - 5, HEIGHT + 4);
			ctx.closePath();
			ctx.fillStyle = stop[1];
			ctx.fill();
			//white line is visible on dark theme and dark colors, selected one is thicker
			ctx.strokeStyle = '#ffffff';
			ctx.lineWidth = stop === this.selected ? 4 : 2.5;
			ctx.stroke();
			ctx.strokeStyle = '#000000';
			ctx.lineWidth = stop === this.selected ? 2 : 1;
			ctx.stroke();
		}
	}

}

/**
 * dialog with colors of gradient
 *
 * @param {Array} old_stops not changed
 * @param {object} options
 * @param {function} options.on_finish called with new stops
 * @param {function} [options.on_preview] called with new stops after each change
 * @param {function} [options.on_cancel]
 */
export function open_gradient_dialog(old_stops, options) {
	var POP = new Dialog_class();
	var stops = get_valid_stops(old_stops);
	var editor = null;
	var copy = () => stops.map((stop) => [...stop]);
	var changed = () => {
		editor.draw();
		if (options.on_preview) {
			options.on_preview(copy());
		}
	};
	var show_selected = ([position, color, opacity]) => {
		$(POP.el.querySelector('#pop_data_stop_color').closest('.ui_color_input')).uiColorInput('set_value', color);
		for (var [name, value] of [['stop_position', position * 100], ['stop_opacity', opacity]]) {
			var input = POP.el.querySelector('#pop_data_' + name);
			input.value = value;
			input.parentNode.nextElementSibling.textContent = Math.round(value * 10) / 10;
		}
	};

	POP.show({
		title: 'Gradient',
		overlay: false,
		live: true,
		params: [
			{ function: () => get_gradient_canvas('gradient_stops') },
			{ name: 'stop_color', title: 'Color:', type: 'color', value: stops[0][1] },
			{ name: 'stop_opacity', title: 'Opacity:', value: stops[0][2], range: [0, 100] },
			{ name: 'stop_position', title: 'Position:', value: stops[0][0] * 100, range: [0, 100], step: 0.1 },
			{ title: '', html: '<button type="button" class="button trn" id="gradient_remove">Remove Color</button>' },
			{ title: 'Presets:', html: '<div class="gradient_presets">' + PRESETS.map(([title, get_stops], index) =>
				'<button type="button" class="trn" title="' + title + '" aria-label="' + title + '" data-index="' + index
				+ '"><span style="background:' + get_css_gradient(get_valid_stops(get_stops())) + '"></span></button>').join('') + '</div>' },
		],
		on_load: () => {
			editor = new Gradient_editor(POP.el.querySelector('#gradient_stops'), {
				get_stops: () => stops,
				max: 1,
				on_select: show_selected,
				on_change: changed,
			});
			POP.el.querySelector('#gradient_remove').addEventListener('click', () => editor.remove_selected());
			for (let button of POP.el.querySelectorAll('.gradient_presets button')) {
				button.addEventListener('click', () => {
					stops = get_valid_stops(PRESETS[button.dataset.index][1]());
					editor.select(0);
					changed();
				});
			}
			editor.select(0);
		},
		on_change: (params) => {
			var stop = editor.selected;
			stop[1] = params.stop_color;
			//inputs are not exact, value is used only after user changes it
			if (Math.abs(params.stop_opacity - stop[2]) >= 1) {
				stop[2] = params.stop_opacity;
			}
			if (Math.abs(params.stop_position / 100 - stop[0]) > 0.0006) {
				stop[0] = Math.round(params.stop_position * 10) / 1000;
				stops.sort((a, b) => a[0] - b[0]);
			}
			changed();
		},
		on_finish: () => options.on_finish(copy()),
		on_cancel: () => {
			if (options.on_cancel) {
				options.on_cancel();
			}
		},
	});
}
