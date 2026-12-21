import app from './../../app.js';
import Base_tools_class from './../../core/base-tools.js';
import Dialog_class from './../../libs/popup.js';
import Tools_translate_class from './../tools/translate.js';
import menu_definition from './../../config-menu.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Effects > Effect browser: thumbnails of all effects of Effects menu, grouped like in menu, with search.
 */
class Effects_browser_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.POP = new Dialog_class();
		this.Tools_translate = new Tools_translate_class();
		this.preview_width = 150;
		this.preview_height = 120;
	}

	async browser() {
		if (!app.Layers.has_pixels()) {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}

		var groups = this.get_effects_list();
		var thumb = this.get_thumb();

		this.POP.show({
			title: 'Effects browser',
			className: 'wide',
			on_load: (params, popup) => {
				popup.el.querySelector('.dialog_content').appendChild(this.build(groups, thumb));
			},
		});

		//let dialog appear before thumbnails are generated
		await new Promise(r => setTimeout(r, 10));
		for (var item of groups.flatMap((group) => group.items)) {
			if (this.POP.active != true) {
				return; //dialog was closed
			}
			var canvas = this.POP.el.querySelector('canvas[data-target="' + item.target + '"]');
			if (typeof item.object.demo == 'function') {
				item.object.demo(canvas, thumb, thumb.scale);
			}
		}
	}

	/**
	 * returns search field and grouped list of effects
	 */
	build(groups, thumb) {
		var container = document.createElement('div');
		container.classList.add('effects_browser');

		var search = document.createElement('input');
		search.type = 'search';
		search.classList.add('effects_search');
		search.placeholder = this.Tools_translate.get_text('Search');
		search.setAttribute('aria-label', search.placeholder);
		var search_bar = document.createElement('div');
		search_bar.classList.add('effects_search_bar');
		search_bar.appendChild(search);
		container.appendChild(search_bar);

		var empty = document.createElement('div');
		empty.classList.add('effects_empty', 'trn');
		empty.textContent = 'Nothing found.';
		empty.hidden = true;

		for (var group of groups) {
			var section = document.createElement('div');
			section.classList.add('effects_group');
			if (group.title) {
				var heading = document.createElement('h3');
				heading.classList.add('trn');
				heading.textContent = group.title;
				section.appendChild(heading);
			}
			var list = document.createElement('div');
			list.classList.add('flex-container');
			for (var item of group.items) {
				list.appendChild(this.build_item(item, thumb));
			}
			for (var i = 0; i < 4; i++) {
				//keeps last row aligned
				list.appendChild(document.createElement('div')).classList.add('item');
			}
			section.appendChild(list);
			container.appendChild(section);
		}
		container.appendChild(empty);

		search.addEventListener('input', () => this.filter(container, search.value));
		search.addEventListener('keydown', (event) => {
			if (event.key == 'Enter') {
				event.preventDefault();
				var visible = container.querySelectorAll('.item[data-target]:not([hidden])');
				if (visible.length == 1) {
					visible[0].click();
				}
			}
		});
		setTimeout(() => search.focus());

		return container;
	}

	build_item(item, thumb) {
		var node = document.createElement('div');
		node.classList.add('item');
		node.dataset.target = item.target;
		node.dataset.search = (item.title + ' ' + this.Tools_translate.get_text(item.title)).toLowerCase();
		node.title = this.Tools_translate.get_text(item.title);

		var canvas = document.createElement('canvas');
		canvas.width = thumb.width;
		canvas.height = thumb.height;
		canvas.classList.add('effectsPreview');
		canvas.dataset.target = item.target;
		node.appendChild(canvas);

		var title = document.createElement('div');
		title.classList.add('preview-item-title', 'trn');
		title.textContent = item.title;
		node.appendChild(title);

		node.addEventListener('click', () => {
			this.POP.hide();
			app.GUI.GUI_menu.emit('select_target', item.target, { target: item.target });
		});
		return node;
	}

	/**
	 * shows only effects that contain all words of query
	 */
	filter(container, query) {
		var words = query.toLowerCase().split(/\s+/).filter((word) => word != '');
		var found = 0;
		for (var section of container.querySelectorAll('.effects_group')) {
			var visible = 0;
			for (var node of section.querySelectorAll('.item[data-target]')) {
				node.hidden = !words.every((word) => node.dataset.search.includes(word));
				if (!node.hidden) {
					visible++;
				}
			}
			section.hidden = visible == 0;
			found += visible;
		}
		container.querySelector('.effects_empty').hidden = found > 0;
	}

	/**
	 * returns active layer, scaled to fit preview size. canvas.scale: {x, y} its pixels per layer pixel
	 */
	get_thumb() {
		var image = this.Base_layers.convert_layer_to_canvas();
		var scale = Math.min(this.preview_width / image.width, this.preview_height / image.height);
		var canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(image.width * scale));
		canvas.height = Math.max(1, Math.round(image.height * scale));
		canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
		canvas.scale = { x: canvas.width / image.width, y: canvas.height / image.height };
		return canvas;
	}

	/**
	 * returns effects of Effects menu: [{title, items: [{title, target, object}]}]. Effects outside submenus are in
	 * last group.
	 */
	get_effects_list() {
		var menu = menu_definition.find((item) => item.name == 'Effects');
		var groups = [];
		var other = { title: null, items: [] };
		var add = (definition, items) => {
			if (definition.target == undefined || definition.target == 'effects/browser.browser') {
				return;
			}
			var object = this.Base_gui.modules[definition.target.split('.')[0]];
			if (object != undefined) {
				items.push({ title: definition.name, target: definition.target, object: object });
			}
		};
		for (var definition of menu.children) {
			if (definition.children) {
				var group = { title: definition.name, items: [] };
				definition.children.forEach((child) => add(child, group.items));
				if (group.items.length) {
					groups.push(group);
				}
			}
			else {
				add(definition, other.items);
			}
		}
		if (other.items.length) {
			other.title = groups.length ? 'Other' : null;
			groups.push(other);
		}
		return groups;
	}
}

export default Effects_browser_class;
