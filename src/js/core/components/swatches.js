(function ($) {

	const template = `
		<div class="ui_swatches">
			<div class="swatch_group" tabindex="0">
			</div>
		</div>
	`;

	const HEX = /^#[0-9A-F]{6}$/i;

	const on_key_down_swatches = (event) => {
		const $el = $(event.target.closest('.ui_swatches'));
		const { cols, hexes, selectedIndex, editable } = $el.data();
		const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols };
		if (event.target.closest('button') || event.ctrlKey || event.metaKey || event.altKey) {
			return;
		}
		if (moves[event.key] != undefined) {
			event.preventDefault();
			choose($el, selectedIndex == -1 ? 0 : selectedIndex + moves[event.key]);
		}
		else if (event.key == 'Delete' && editable && hexes[selectedIndex] != undefined) {
			event.preventDefault();
			$el.trigger('swatch_delete', [selectedIndex]);
		}
	};

	const on_click_swatches = (event) => {
		const $el = $(event.target.closest('.ui_swatches'));
		if (event.target.closest('button')) {
			$el.trigger('swatch_add');
			return;
		}
		choose($el, get_index($el, event.target));
	};

	const on_context_menu_swatches = (event) => {
		const $el = $(event.target.closest('.ui_swatches'));
		event.preventDefault();
		const index = get_index($el, event.target);
		if ($el.data('editable') && index != -1) {
			$el.trigger('swatch_menu', [index, event.clientX, event.clientY]);
		}
	};

	const get_index = ($el, target) => {
		return $el.find('.swatch').get().indexOf(target);
	};

	const choose = ($el, index) => {
		if ($el.data('hexes')[index] != undefined) {
			set_selected_index($el, index);
			$el.trigger('input');
		}
	};

	const set_selected_index = ($el, index) => {
		$el.data('selectedIndex', index);
		$el.find('.swatch').each((i, swatch) => {
			swatch.classList.toggle('active', i === index);
		});
	};

	/**
	 * highlights swatch that has this color
	 */
	const set_selected_hex = ($el, hex) => {
		const { hexes, selectedIndex } = $el.data();
		const index = hexes.indexOf(hex.toLowerCase());
		if (index !== selectedIndex) {
			set_selected_index($el, index);
		}
		$el.find('button').prop('disabled', index != -1);
	};

	const set_all_hex = ($el, hexes) => {
		hexes = hexes.filter((hex) => HEX.test(hex)).map((hex) => hex.toLowerCase());
		const group = $el.find('.swatch_group')[0];
		group.querySelectorAll('.swatch').forEach((swatch) => swatch.remove());
		group.prepend(...hexes.map((hex) => {
			const swatch = document.createElement('div');
			swatch.className = 'swatch';
			swatch.title = hex;
			swatch.style.backgroundColor = hex;
			return swatch;
		}));
		$el.data({ hexes, selectedIndex: -1 });
	};

	/**
	 * Grid of colors. Events: input - color was chosen. If it is editable, also swatch_add, swatch_delete (index) and
	 * swatch_menu (index, x, y).
	 */
	$.fn.uiSwatches = function(behavior, ...args) {
		let returnValues = [];
		for (let i = 0; i < this.length; i++) {
			let el = this[i];

			// Constructor
			if (Object.prototype.toString.call(behavior) !== '[object String]') {
				const definition = behavior || {};

				const id = definition.id != null ? definition.id : el.getAttribute('id');
				const cols = definition.cols || 7;
				const editable = definition.editable || false;

				$(el).after(template);
				const oldEl = el;
				el = el.nextElementSibling;
				$(oldEl).remove();
				this[i] = el;

				const $el = $(el);
				const swatchGroup = $el.find('.swatch_group')[0];
				swatchGroup.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';
				if (id) {
					el.setAttribute('id', id);
				}
				if (editable) {
					const button = document.createElement('button');
					button.type = 'button';
					button.className = 'swatch_add trn';
					button.title = 'Add Color to Swatches';
					button.textContent = '+';
					swatchGroup.appendChild(button);
				}

				$el.data({ cols, editable });
				set_all_hex($el, []);

				$el
					.on('click', on_click_swatches)
					.on('contextmenu', on_context_menu_swatches)
					.on('keydown', on_key_down_swatches);
			}
			// Behaviors
			else if (behavior === 'set_selected_hex') {
				set_selected_hex($(el), args[0] + '');
			}
			else if (behavior === 'get_selected_hex') {
				const { selectedIndex, hexes } = $(el).data();
				returnValues.push(hexes[selectedIndex]);
			}
			else if (behavior === 'set_all_hex') {
				set_all_hex($(el), args[0] || []);
			}
		}
		if (returnValues.length > 0) {
			return returnValues.length === 1 ? returnValues[0] : returnValues;
		} else {
			return this;
		}
	};

})(jQuery);
