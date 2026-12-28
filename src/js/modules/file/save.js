import app from './../../app.js';
import config from './../../config.js';
import Base_layers_class from './../../core/base-layers.js';
import Helper_class from './../../libs/helpers.js';
import Dialog_class from './../../libs/popup.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import filesaver from './../../../../node_modules/file-saver/dist/FileSaver.min.js';
import GIF from './../../../../node_modules/gif.js.optimized/';
import CanvasToTIFF from './../../libs/canvastotiff.js';
import Tools_settings_class from "../tools/settings";
import Tools_translate_class from './../tools/translate.js';
import { remove_extension } from './../../libs/file-access.js';

var instance = null;

/** 
 * manages files / save
 * 
 * @author ViliusL
 */
class File_save_class {
	
	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Base_layers = new Base_layers_class();
		this.Helper = new Helper_class();
		this.POP = new Dialog_class();
		this.Tools_settings = new Tools_settings_class();
		this.Tools_translate = new Tools_translate_class();

		//save types config
		this.SAVE_TYPES = {
			PNG: "Portable Network Graphics",
			JPG: "JPG/JPEG Format",
			AVIF: "AV1 Image File Format",
			JSON: "Full layers data",
			PSD: "Photoshop Document",
			WEBP: "Weppy File Format",
			GIF: "Graphics Interchange Format",
			BMP: "Windows Bitmap",
			TIFF: "Tag Image File Format",
		};

		//formats with layers
		this.LAYERED_TYPES = ['JSON', 'PSD'];

		this.default_extension = 'PNG';

		//AVIF encoding: native browser encoder if available, otherwise WASM encoder in a worker
		this.avif_native_support = null;
		this.avif_worker = null;
		this.avif_requests = {};
		this.avif_request_id = 0;
		this.last_save_type = null;

		//preview on main canvas while save dialog is opened
		this.LOSSY_TYPES = ['JPG', 'WEBP', 'AVIF'];
		this.PREVIEW_TYPES = ['JPG', 'WEBP', 'AVIF', 'PNG', 'BMP', 'TIFF'];
		this.save_dialog_key = null;
		this.save_preview_request = 0;
		this.save_preview_image_request = 0;
		this.gui_blocker = null;
		this.compare_handlers = null;
		this.encode_timer = null;
		this.encode_speed = {}; //ms per pixel, by type
		this.save_cache = null;
		this.save_cache_counter = 0;
		this.save_cache_ids = new WeakMap(); //undo history action => id
	}

	/**
	 * saves to the same file that was opened or saved before
	 */
	save_file(){
		app.DocumentFile.save();
	}

	/**
	 * saves as non destructive mode (including layers, RAW)
	 */
	save(){
		var types = JSON.parse(JSON.stringify(this.SAVE_TYPES));
		for(var i in types){
			if(this.LAYERED_TYPES.indexOf(i) == -1){
				delete types[i];
			}
		}

		this.save_general(types, 'Save as');

	}

	/**
	 * save as encoded image
	 */
	export(){
		var types = JSON.parse(JSON.stringify(this.SAVE_TYPES));
		for(var i in this.LAYERED_TYPES){
			delete types[this.LAYERED_TYPES[i]];
		}

		this.save_general(types, 'Export');
	}

	save_general(file_types, title) {
		var _this = this;

		//find default format
		var save_default = null;
		var save_default_cookie = this.Helper.getCookie('save_default');
		var document_file = app.DocumentFile.file;
		if (document_file != null && file_types[document_file.type] != undefined) {
			//same type as opened file
			save_default_cookie = document_file.type;
		}

		for(var i in file_types) {
			if(save_default_cookie == i){
				save_default = i;
				break;
			}
		}
		if(save_default == null){
			save_default = Object.keys(file_types)[0];
		}
		var default_quality = (save_default == 'AVIF') ? 60 : 90;
		this.last_save_type = save_default;
		save_default = save_default + " - " + file_types[save_default];

		var file_name = config.layers[0].name;
		var parts = file_name.split('.');
		if (parts.length > 1)
			file_name = parts[parts.length - 2];
		file_name = file_name.replace(/ /g, "-");
		if (document_file != null) {
			file_name = remove_extension(document_file.name);
		}
		file_name = this.Helper.escapeHtml(file_name);

		var save_types = [];
		for(var i in file_types) {
			save_types.push(i + " - " + file_types[i]);
		}

		var save_layers_types = [
			'All',
			'Selected',
			'Separated',
			'Separated (original types)',
		];
		var resolution = this.Tools_settings.get_setting('resolution');

		var settings = {
			title: title,
			params: [
				{name: "name", title: "File name:", value: file_name},
				{name: "type", title: "Save as type:", values: save_types, value: save_default},
				{name: "quality", title: "Quality:", value: default_quality, range: [1, 100]},
				{title: "File size:", html: '<span id="file_size">-</span>'},
				{title: "Resolution:",  value: resolution},
				{name: "preview", title: "Preview:", value: true},
				{name: "compare", title: "Compare:", value: 50, range: [0, 100]},
				{title: "", html: '<button type="button" id="save_show_original" class="button trn"'
					+ ' title="Hold \\ key">Hold to show original</button>'},
				{name: "layers", title: "Save layers:", values: save_layers_types},
				{name: "delay", title: "Gif delay:", value: 400},
			],
			className: 'side_panel',
			overlay: false,
			on_change: function (params, canvas_preview, w, h) {
				_this.save_dialog_onchange();
			},
			on_close: function (params) {
				_this.clear_save_preview();
				_this.block_gui(false);
				_this.compare_events(false);
				_this.save_dialog_key = null;
				clearTimeout(_this.encode_timer);
				_this.save_cache = null;
			},
			on_finish: function (params) {
				if (params.layers == 'Separated' || params.layers == 'Separated (original types)') {
					var active_layer = config.layer.id;
					var original_layer_type = params.layers;

					//alter params
					params.layers = 'Selected';

					for (var i in config.layers) {
						if (!_this.Base_layers.is_layer_visible(config.layers[i]) || _this.Base_layers.is_group(config.layers[i]))
							continue;

						//detect type
						if (original_layer_type == 'Separated (original types)') {
							//detect type from file name
							params.type = _this.SAVE_TYPES[_this.default_extension];
							for (var j in _this.SAVE_TYPES) {
								if (j == 'PSD') {
									//whole document
									continue;
								}
								if (_this.Helper.strpos(config.layers[i].name.toLowerCase(), '.' + j.toLowerCase()) !== false) {
									params.type = j;
									break;
								}
							}
						}
						
						new app.Actions.Select_layer_action(config.layers[i].id, true).do();
						_this.save_action(params, true);
					}
					new app.Actions.Select_layer_action(active_layer, true).do();
				}
				else {
					_this.save_action(params);
				}
			},
		};
		this.save_dialog_key = null;
		this.POP.show(settings);
		this.block_gui(true);
		this.compare_events(true);

		document.getElementById("pop_data_name").select();

		//move split line live, without encoding again
		document.getElementById("pop_data_compare").addEventListener('input', function (event) {
			_this.Base_layers.update_compare_preview({split: parseFloat(this.value) / 100});
		});

		//hold to show original
		var show_original_button = document.getElementById("save_show_original");
		var show_original = function (event) {
			event.preventDefault();
			_this.Base_layers.update_compare_preview({show_original: true});
		};
		var hide_original = function (event) {
			_this.Base_layers.update_compare_preview({show_original: false});
		};
		show_original_button.addEventListener('mousedown', show_original);
		show_original_button.addEventListener('touchstart', show_original);
		show_original_button.addEventListener('mouseup', hide_original);
		show_original_button.addEventListener('mouseleave', hide_original);
		show_original_button.addEventListener('touchend', hide_original);
		show_original_button.addEventListener('touchcancel', hide_original);

		this.save_dialog_onchange();
	}

	/**
	 * events for compare preview on canvas: drag split line, hold "\" key to show original
	 *
	 * @param {boolean} enable
	 */
	compare_events(enable) {
		var _this = this;

		if (enable == true && this.compare_handlers == null) {
			var dragging = false;

			this.compare_handlers = {
				mousedown: function (event) {
					if (_this.Base_layers.compare_preview == null || event.target.id != 'canvas_minipaint')
						return;
					if (event.type == 'mousedown' && event.button != 0)
						return;
					dragging = true;
					event.preventDefault();
					event.stopPropagation();
					_this.set_compare_split_from_event(event);
				},
				mousemove: function (event) {
					if (dragging == false)
						return;
					event.preventDefault();
					event.stopPropagation();
					_this.set_compare_split_from_event(event);
				},
				mouseup: function (event) {
					dragging = false;
				},
				keydown: function (event) {
					if (event.key != '\\' || _this.Base_layers.compare_preview == null)
						return;
					event.preventDefault();
					if (event.repeat != true)
						_this.Base_layers.update_compare_preview({show_original: true});
				},
				keyup: function (event) {
					if (event.key != '\\')
						return;
					_this.Base_layers.update_compare_preview({show_original: false});
				},
				blur: function (event) {
					dragging = false;
					_this.Base_layers.update_compare_preview({show_original: false});
				},
			};
		}
		else if (enable == false && this.compare_handlers == null) {
			return;
		}

		var handlers = this.compare_handlers;
		var listeners = [
			[window, 'mousedown', handlers.mousedown],
			[window, 'touchstart', handlers.mousedown],
			[window, 'mousemove', handlers.mousemove],
			[window, 'touchmove', handlers.mousemove],
			[window, 'mouseup', handlers.mouseup],
			[window, 'touchend', handlers.mouseup],
			[window, 'touchcancel', handlers.mouseup],
			[document, 'keydown', handlers.keydown],
			[document, 'keyup', handlers.keyup],
			[window, 'blur', handlers.blur],
		];
		for (var i in listeners) {
			var [target, type, listener] = listeners[i];
			if (enable == true)
				target.addEventListener(type, listener, {capture: true, passive: false});
			else
				target.removeEventListener(type, listener, {capture: true});
		}
		if (enable == false) {
			this.compare_handlers = null;
		}
	}

	/**
	 * moves compare split line to mouse position
	 *
	 * @param {MouseEvent|TouchEvent} event
	 */
	set_compare_split_from_event(event) {
		var point = event.changedTouches ? event.changedTouches[0] : event;
		var canvas_offset = this.Base_layers.Base_gui.canvas_offset;
		var world = this.Base_layers.get_world_coords(point.pageX - canvas_offset.x, point.pageY - canvas_offset.y);
		var split = Math.min(1, Math.max(0, world.x / config.WIDTH));

		this.Base_layers.update_compare_preview({split: split});
		this.set_dialog_range('compare', Math.round(split * 100));
	}

	/**
	 * while save dialog is opened, only dialog, zoom and canvas navigation can be used.
	 * Canvas stays visible for preview, but tools and other panels must not change image.
	 *
	 * @param {boolean} enable
	 */
	block_gui(enable) {
		var events = ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu'];

		if (enable == true && this.gui_blocker == null) {
			this.gui_blocker = function (event) {
				var target = event.target;
				if (target.closest == undefined)
					return;
				if (target.closest('#popups, .canvas_preview_wrapper, .canvas_preview_details'))
					return;
				if (event.type == 'click' && target.closest('.save_preview_notice'))
					return; //button on canvas, mousedown still must not reach tools

				event.stopPropagation();
				if (target.closest('#main_wrapper') == null) {
					//other panels
					event.preventDefault();
				}
			};
			for (var i in events) {
				window.addEventListener(events[i], this.gui_blocker, true);
			}
		}
		else if (enable == false && this.gui_blocker != null) {
			for (var i in events) {
				window.removeEventListener(events[i], this.gui_blocker, true);
			}
			this.gui_blocker = null;
		}
	}

	save_data_url() {
		var max = 10 * 1000 * 1000;
		if (config.WIDTH * config.WIDTH > 10 * 1000 * 1000) {
			alertify.error('Size is too big, max ' + this.Helper.number_format(max, 0) + ' pixels.');
			return;
		}

		var canvas = document.createElement('canvas');
		var ctx = canvas.getContext("2d");
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;

		this.disable_canvas_smooth(ctx);

		//ask data
		this.Base_layers.convert_layers_to_canvas(ctx, null, false);
		var data_url = canvas.toDataURL();

		max = 1000 * 1000;
		if (data_url.length > max) {
			alertify.error('Size is too big, max ' + this.Helper.number_format(max, 0) + ' bytes.');
			return;
		}

		var settings = {
			title: 'Data URL',
			params: [
				{name: "url", title: "URL:", type: "textarea", value: data_url},
			],
		};
		this.POP.show(settings);
	}

	update_file_size(file_size) {
		var target = document.getElementById('file_size');
		if (target == null) {
			//dialog already closed
			return;
		}
		if (typeof file_size == 'string') {
			target.innerHTML = file_size;
			return;
		}

		if (file_size > 1024 * 1024)
			file_size = this.Helper.number_format(file_size / 1024 / 1024, 2) + ' MB';
		else if (file_size > 1024)
			file_size = this.Helper.number_format(file_size / 1024, 2) + ' KB';
		else
			file_size = (file_size) + ' B';
		target.innerHTML = file_size;
	}

	/**
	 * activated on save dialog parameters change - calculates file size and shows preview on canvas
	 *
	 * @param {boolean} manual encoding requested by user (slow encoding is not automatic)
	 */
	save_dialog_onchange(manual) {
		var _this = this;
		var user_response = this.POP.get_params();

		//AVIF uses lower default quality, it looks similar to JPG/WEBP with higher quality
		var type_key = user_response.type.split(" ")[0];
		if (this.last_save_type != null && this.last_save_type != type_key) {
			if (type_key == 'AVIF' && parseInt(user_response.quality) == 90) {
				this.set_dialog_quality(60);
			}
			else if (this.last_save_type == 'AVIF' && parseInt(user_response.quality) == 60) {
				this.set_dialog_quality(90);
			}
			user_response = this.POP.get_params();
		}
		this.last_save_type = type_key;

		var quality = parseInt(user_response.quality);
		if (quality > 100 || quality < 1 || isNaN(quality) == true)
			quality = 90;
		quality = quality / 100;

		//detect type
		var type = user_response.type;
		var parts = type.split(" ");
		type = parts[0];

		if (type == 'JPG' || type == 'WEBP' || type == 'AVIF')
			document.getElementById('popup-tr-quality').style.display = '';
		else
			document.getElementById('popup-tr-quality').style.display = 'none';

		if (type == 'GIF')
			document.getElementById('popup-tr-delay').style.display = '';
		else
			document.getElementById('popup-tr-delay').style.display = 'none';

		if (type == 'JSON' || type == 'PSD' || type == 'GIF')
			document.getElementById('popup-tr-layers').style.display = 'none';
		else
			document.getElementById('popup-tr-layers').style.display = '';

		if (user_response.layers == 'Separated')
			document.getElementById('pop_data_name').disabled = true;
		else
			document.getElementById('pop_data_name').disabled = false;

		if (user_response.layers == 'Separated (original types)') {
			if(document.getElementById('popup-group-type')) {
				document.getElementById('popup-group-type').style.opacity = "0.5";
			}
			document.getElementById('popup-tr-quality').style.display = '';
		}
		else {
			if(document.getElementById('popup-group-type')) {
				document.getElementById('popup-group-type').style.opacity = "1";
			}
		}

		var separated = (user_response.layers == 'Separated' || user_response.layers == 'Separated (original types)');
		var preview_enabled = user_response.preview == true && separated == false
			&& this.PREVIEW_TYPES.indexOf(type) != -1;

		document.getElementById('popup-tr-preview').style.display =
			(this.PREVIEW_TYPES.indexOf(type) != -1 && separated == false) ? '' : 'none';
		document.getElementById('popup-tr-compare').style.display = preview_enabled ? '' : 'none';
		document.getElementById('save_show_original').closest('tr').style.display = preview_enabled ? '' : 'none';

		//encode again only if result can change (not on compare slider change)
		var key = [type, quality, user_response.layers, preview_enabled].join('|');
		if (key == this.save_dialog_key && manual !== true) {
			return;
		}
		var previous_layers = this.save_dialog_key != null ? this.save_dialog_key.split('|')[2] : null;
		this.save_dialog_key = key;

		if (preview_enabled == false || previous_layers != user_response.layers) {
			//different image
			this.clear_save_preview();
		}

		var lossy = this.LOSSY_TYPES.indexOf(type) != -1;

		if (separated || type == 'GIF') {
			this.save_preview_request++;
			this.update_file_size('-');
			return;
		}
		var label = type + (lossy ? ' ' + Math.round(quality * 100) + '%' : '');

		if (preview_enabled && lossy == false) {
			//lossless - pixels are same as canvas data, no need to wait for encoding
			var data = this.build_save_canvas(type, user_response.layers);
			this.save_preview_image_request++; //pending lossy results must not replace it
			this.show_save_preview(data.canvas, data.x, data.y, label);
		}

		var pixels = config.WIDTH * config.HEIGHT;
		if (type == 'JSON') {
			//JSON contains all image layers
			pixels = 0;
			for (var i in config.layers) {
				if (config.layers[i].type == 'image')
					pixels += config.layers[i].width_original * config.layers[i].height_original;
			}
		}
		else if (type == 'PSD') {
			//PSD contains all layers and image of whole document
			for (var i in config.layers) {
				if (config.layers[i].type == 'image')
					pixels += config.layers[i].width_original * config.layers[i].height_original;
				else if (config.layers[i].render_function != null)
					pixels += config.WIDTH * config.HEIGHT;
			}
		}

		var show_result = preview_enabled && lossy;

		if (manual !== true && this.is_slow_encoding(type, pixels)) {
			//slow (AVIF, big images) - encode only on request. Old result must not look like the current one.
			clearTimeout(this.encode_timer);
			this.save_preview_request++;
			var button_text = show_result ? 'Calculate & Preview' : 'Calculate';
			if (show_result) {
				this.save_preview_image_request++; //pending results are for other settings
				this.show_save_preview(null, 0, 0, label);
				this.show_save_preview_notice(this.Tools_translate.get_text('Preview is not calculated') + ': ' + label,
					button_text);
			}
			var target = document.getElementById('file_size');
			target.innerHTML = '';
			var button = document.createElement('button');
			button.type = 'button';
			button.id = 'save_calc_size';
			button.className = 'button';
			button.textContent = this.Tools_translate.get_text(button_text);
			button.addEventListener('click', function () {
				_this.save_dialog_onchange(true);
			});
			target.appendChild(button);
			return;
		}

		if (type == 'JSON') {
			this.save_preview_request++;
			var start = performance.now();
			var blob = new Blob([this.export_as_json()], {type: "text/plain"});
			this.encode_speed[type] = (performance.now() - start) / Math.max(pixels, 1);
			this.update_file_size(blob.size);
			return;
		}

		//encode after short delay, results of older requests are ignored
		var request_id = ++this.save_preview_request;
		var image_request_id = ++this.save_preview_image_request;
		this.update_file_size('...');
		if (show_result) {
			var shown = this.Base_layers.compare_preview;
			if (manual === true || shown == null || shown.image == null || shown.type != type) {
				//other type (or slow): old result would be misleading, show original until result is ready
				this.show_save_preview(null, 0, 0, label);
				this.show_save_preview_notice(this.Tools_translate.get_text('Encoding') + ' ' + label + '...');
			}
			else {
				//same type, other quality: keep old result while encoding, to avoid flicker. Label names shown result.
				this.Base_layers.update_compare_preview({label_right: shown.label_image + ' ...'});
			}
		}
		var layers = user_response.layers;
		clearTimeout(this.encode_timer);
		this.encode_timer = setTimeout(function () {
			if (type == 'PSD') {
				_this.encode_psd_for_dialog(request_id, quality, layers, pixels);
				return;
			}
			_this.encode_for_dialog(request_id, image_request_id, type, quality, layers, show_result, label);
		}, manual === true ? 0 : 250);
	}

	/**
	 * encodes image for save dialog: file size and preview
	 *
	 * @param {int} request_id file size is shown only for latest request
	 * @param {int} image_request_id preview is shown, if no newer preview was requested
	 * @param {string} type
	 * @param {number} quality 0-1
	 * @param {string} layers
	 * @param {boolean} show_result show decoded result on canvas
	 * @param {string} label
	 */
	encode_for_dialog(request_id, image_request_id, type, quality, layers, show_result, label) {
		var _this = this;
		if (request_id != this.save_preview_request)
			return;

		var data = this.build_save_canvas(type, layers);
		var pixels = data.canvas.width * data.canvas.height;
		var start = performance.now();
		var promise = this.encode(data.canvas, type, quality);
		this.set_save_cache(type, quality, layers, promise);

		promise.then(function (blob) {
			//remember speed, to decide if next encoding can be automatic
			_this.encode_speed[type] = (performance.now() - start) / pixels;

			if (request_id == _this.save_preview_request) {
				_this.update_file_size(blob.size);
			}

			if (show_result && image_request_id == _this.save_preview_image_request) {
				//decode real file data to see compression result
				return createImageBitmap(blob).then(function (image) {
					if (image_request_id != _this.save_preview_image_request)
						return;
					_this.show_save_preview(image, data.x, data.y, label);
				});
			}
		}).catch(function (error) {
			console.error(error);
			if (request_id == _this.save_preview_request) {
				_this.update_file_size('-');
			}
			if (show_result && image_request_id == _this.save_preview_image_request) {
				_this.clear_save_preview();
			}
		});
	}

	/**
	 * creates PSD file for save dialog, to show its size
	 *
	 * @param {int} request_id file size is shown only for latest request
	 * @param {number} quality
	 * @param {string} layers
	 * @param {int} pixels size of all layers
	 */
	encode_psd_for_dialog(request_id, quality, layers, pixels) {
		var _this = this;
		if (request_id != this.save_preview_request)
			return;

		var start = performance.now();
		var promise = this.encode_psd();
		this.set_save_cache('PSD', quality, layers, promise);

		promise.then(function (result) {
			_this.encode_speed.PSD = (performance.now() - start) / pixels;
			if (request_id == _this.save_preview_request)
				_this.update_file_size(result.blob.size);
		}).catch(function (error) {
			console.warn(error);
			if (request_id == _this.save_preview_request)
				_this.update_file_size('-');
		});
	}

	/**
	 * creates PSD file with all layers. Encoder is loaded on first use.
	 *
	 * @returns {Promise<{blob: Blob, warnings: string[]}>}
	 */
	async encode_psd() {
		config.background_tasks++;
		try {
			const { save_psd } = await import(/* webpackChunkName: "psd" */ './../../libs/psd/psd-save.js');
			//show message first, layers are rendered in main thread
			await new Promise((resolve) => setTimeout(resolve, 30));
			return await save_psd(this.Tools_settings.get_setting('resolution'));
		}
		finally {
			config.background_tasks--;
		}
	}

	/**
	 * checks if encoding would be too slow to do it automatically on every change
	 *
	 * @param {string} type
	 * @param {int} pixels
	 * @returns {boolean}
	 */
	is_slow_encoding(type, pixels) {
		var max_time = 1500; //ms

		if (this.encode_speed[type] != undefined) {
			//estimate by last encoding
			return this.encode_speed[type] * pixels > max_time;
		}
		if (type == 'AVIF') {
			return pixels > 1000 * 1000;
		}
		return pixels > 16 * 1000 * 1000;
	}

	/**
	 * remembers encoding started in save dialog, so it can be saved without encoding again
	 */
	set_save_cache(type, quality, layers, promise) {
		this.save_cache = {
			key: this.get_save_cache_key(type, quality, layers),
			promise: promise,
		};
	}

	/**
	 * returns encoding from save dialog, if image and settings were not changed
	 *
	 * @returns {Promise<Blob>|null}
	 */
	get_save_cache(type, quality, layers) {
		if (this.save_cache == null)
			return null;
		if (this.save_cache.key != this.get_save_cache_key(type, quality, layers))
			return null;
		return this.save_cache.promise;
	}

	get_save_cache_key(type, quality, layers) {
		//image changes are detected by undo history
		var history = app.State.action_history;
		var history_index = app.State.action_history_index;
		var last_action = history[history_index - 1];
		var last_action_id = 0;
		if (last_action != undefined) {
			if (this.save_cache_ids.has(last_action) == false)
				this.save_cache_ids.set(last_action, ++this.save_cache_counter);
			last_action_id = this.save_cache_ids.get(last_action);
		}

		return [type, quality, layers, layers == 'Selected' ? config.layer.id : '',
			history_index, last_action_id, config.WIDTH, config.HEIGHT, config.TRANSPARENCY].join('|');
	}

	/**
	 * shows result over main canvas, right from split line
	 *
	 * @param {HTMLCanvasElement|ImageBitmap|null} image null: result is not ready, original is shown on both sides
	 * @param {int} x
	 * @param {int} y
	 * @param {string} label starts with type, e.g. "JPG 90%"
	 */
	show_save_preview(image, x, y, label) {
		if (image != null) {
			this.show_save_preview_notice(null);
		}
		var params = this.POP.get_params();
		var split = (params != null && params.compare != undefined) ? params.compare / 100 : 0.5;
		if (this.Base_layers.compare_preview != null) {
			//keep exact position, dialog slider is rounded
			split = this.Base_layers.compare_preview.split;
		}

		this.Base_layers.set_compare_preview({
			image: image,
			x: x,
			y: y,
			split: split,
			//no-translate BEGIN
			label_left: 'Original',
			//no-translate END
			label_right: label,
			label_image: label, //settings of shown image
			type: label.split(' ')[0],
		});
	}

	/**
	 * message over canvas, e.g. when preview is not calculated. Must be clearly visible.
	 *
	 * @param {string|null} text translated text, null to hide
	 * @param {string} [button_text] English text of "calculate" button
	 */
	show_save_preview_notice(text, button_text) {
		var _this = this;
		var notice = document.getElementById('save_preview_notice');
		if (text == null) {
			if (notice != null)
				notice.remove();
			return;
		}

		if (notice == null) {
			notice = document.createElement('div');
			notice.id = 'save_preview_notice';
			notice.className = 'save_preview_notice';
			document.getElementById('main_wrapper').appendChild(notice);
		}
		notice.innerHTML = '';

		var message = document.createElement('span');
		message.textContent = text;
		notice.appendChild(message);

		if (button_text != undefined) {
			var button = document.createElement('button');
			button.type = 'button';
			button.className = 'button';
			button.textContent = this.Tools_translate.get_text(button_text);
			button.addEventListener('click', function () {
				_this.save_dialog_onchange(true);
			});
			notice.appendChild(button);
		}
	}

	clear_save_preview() {
		//ignore pending results
		this.save_preview_request++;
		this.save_preview_image_request++;
		this.show_save_preview_notice(null);
		if (this.Base_layers.compare_preview != null) {
			this.Base_layers.set_compare_preview(null);
		}
	}

	/**
	 * creates canvas with image data, exactly as it will be saved
	 *
	 * @param {string} type PNG, JPG, ...
	 * @param {string} layers 'All' or 'Selected'
	 * @returns {{canvas: HTMLCanvasElement, x: int, y: int}} x, y - position on main canvas
	 */
	build_save_canvas(type, layers) {
		var canvas;
		var ctx;
		var x = 0;
		var y = 0;

		if (layers == 'Selected' && type != 'GIF') {
			canvas = this.Base_layers.convert_layer_to_canvas();
			ctx = canvas.getContext("2d");
			x = parseInt(canvas.dataset.x) || 0;
			y = parseInt(canvas.dataset.y) || 0;
		}
		else {
			canvas = document.createElement('canvas');
			ctx = canvas.getContext("2d");
			canvas.width = config.WIDTH;
			canvas.height = config.HEIGHT;
			this.disable_canvas_smooth(ctx);

			this.Base_layers.convert_layers_to_canvas(ctx, null, false);
		}

		if (type == 'JPG' || config.TRANSPARENCY == false) {
			//add white background
			ctx.globalCompositeOperation = 'destination-over';
			this.fillCanvasBackground(ctx, '#ffffff', canvas.width, canvas.height);
			ctx.globalCompositeOperation = 'source-over';
		}

		return {canvas: canvas, x: x, y: y};
	}

	/**
	 * encodes canvas to image file
	 *
	 * @param {HTMLCanvasElement} canvas
	 * @param {string} type PNG, JPG, WEBP, AVIF, BMP, TIFF
	 * @param {number} quality 0-1
	 * @returns {Promise<Blob>}
	 */
	encode(canvas, type, quality) {
		if (type == 'AVIF') {
			return this.encode_avif(canvas, quality);
		}

		return new Promise(function (resolve, reject) {
			if (type == 'TIFF') {
				CanvasToTIFF.toBlob(canvas, resolve, "image/tiff");
				return;
			}

			var mime_types = {
				PNG: 'image/png',
				JPG: 'image/jpeg',
				WEBP: 'image/webp',
				BMP: 'image/bmp',
			};
			var mime = mime_types[type];
			if (mime == undefined) {
				reject(new Error('Unsupported type: ' + type));
				return;
			}

			canvas.toBlob(function (blob) {
				//browsers without support silently return PNG
				if (blob == null || blob.type != mime)
					reject(new Error('Your browser does not support this format.'));
				else
					resolve(blob);
			}, mime, quality);
		});
	}
	
	/**
	 * saves data in requested way
	 * 
	 * @param {object} user_response parameters
	 * @param {boolean} autoname if use name from layer, false by default
	 */
	save_action(user_response, autoname) {
		var fname = user_response.name;
		if(autoname === true && user_response.layers == 'Selected'){
			fname = config.layer.name;
		}

		var quality = parseInt(user_response.quality);
		if (quality > 100 || quality < 1 || isNaN(quality) == true)
			quality = 90;
		quality = quality / 100;

		var delay = parseInt(user_response.delay);
		if (delay < 0 || isNaN(delay) == true)
			delay = 400;

		//detect type
		var type = user_response.type;
		var parts = type.split(" ");
		type = parts[0];

		//detect type from file name
		for(var i in this.SAVE_TYPES) {
			if (autoname === true && i == 'PSD') {
				//name is from layer, only this layer is saved
				continue;
			}
			if (this.Helper.strpos(fname, '.' + i.toLowerCase()) !== false) {
				type = i;
			}
		}

		//save default type as cookie
		if(this.Helper.getCookie('save_default') == '' || this.Helper.getCookie('save_default') != type){
			this.Helper.setCookie('save_default', type);
		}

		if (type == 'GIF') {
			var canvas = this.build_save_canvas(type, user_response.layers).canvas;
			var ctx = canvas.getContext("2d");
		}

		if (this.LAYERED_TYPES.indexOf(type) != -1 && autoname !== true) {
			//whole document, later "Save" writes to the same file
			var encoded = null;
			if (type == 'PSD')
				encoded = this.get_save_cache(type, quality, user_response.layers);
			app.DocumentFile.save_as(type, fname, encoded);
		}
		else if (this.PREVIEW_TYPES.indexOf(type) != -1) {
			//PNG, JPG, WEBP, AVIF, BMP, TIFF
			var extension = type.toLowerCase();
			if (this.Helper.strpos(fname, '.' + extension) == false)
				fname = fname + '.' + extension;

			var notice = null;
			if (type == 'AVIF') {
				notice = alertify.message('Encoding AVIF...', 0);
			}

			//use result from save dialog, if image and settings are same
			var promise = (autoname === true) ? null : this.get_save_cache(type, quality, user_response.layers);
			if (promise == null) {
				promise = this.encode(this.build_save_canvas(type, user_response.layers).canvas, type, quality);
			}

			promise.then(function (blob) {
				if (notice != null)
					notice.dismiss();
				filesaver.saveAs(blob, fname);
			}).catch(function (error) {
				if (notice != null)
					notice.dismiss();
				console.error(error);
				if (type == 'AVIF')
					alertify.error('AVIF encoding is not available in this browser.');
				else
					alertify.error('Your browser does not support this format.');
			});
		}
		else if (type == 'JSON') {
			//json - full data with layers
			if (this.Helper.strpos(fname, '.json') == false)
				fname = fname + ".json";

			var data_json = this.export_as_json();

			var blob = new Blob([data_json], {type: "text/plain"});
			//var data = window.URL.createObjectURL(blob); //html5
			filesaver.saveAs(blob, fname);
		}
		else if (type == 'GIF') {
			//gif
			var cores = navigator.hardwareConcurrency || 4;
			var gif_settings = {
				workers: cores,
				quality: 10, //1-30, lower is better
				repeat: 0,
				width: config.WIDTH,
				height: config.HEIGHT,
				dither: 'FloydSteinberg-serpentine',
				//not in bundle, version is needed to not get old file from browser cache
				workerScript: './src/js/libs/gifjs/gif.worker.js?v=' + VERSION,
			};
			if (config.TRANSPARENCY == true) {
				gif_settings.transparent = 'rgba(0,0,0,0)';
			}
			var gif = new GIF(gif_settings);

			//add frames
			for (var i = 0; i < config.layers.length; i++) {
				if (config.layers[i].visible == false || this.Base_layers.is_adjustment(config.layers[i]))
					continue;
				if (this.Base_layers.get_parent(config.layers[i]) != null) {
					//whole group is 1 frame
					continue;
				}

				ctx.clearRect(0, 0, config.WIDTH, config.HEIGHT);
				if (config.TRANSPARENCY == false) {
					this.fillCanvasBackground(ctx, '#ffffff');
				}
				this.Base_layers.convert_layers_to_canvas(ctx, config.layers[i].id, false);

				gif.addFrame(ctx, {copy: true, delay: delay});
			}
			gif.render();
			gif.on('finished', function (blob) {
				filesaver.saveAs(blob, fname);
			});
		}
	}
	
	/**
	 * sets quality value in save dialog
	 *
	 * @param {int} value
	 */
	set_dialog_quality(value) {
		this.set_dialog_range('quality', value);
	}

	/**
	 * sets range input value in save dialog
	 *
	 * @param {string} name
	 * @param {int} value
	 */
	set_dialog_range(name, value) {
		var input = document.getElementById('pop_data_' + name);
		if (input == null)
			return;
		input.value = value;
		var value_cell = input.parentNode.nextElementSibling;
		if (value_cell != null)
			value_cell.innerHTML = value;
	}

	/**
	 * encodes canvas to AVIF. Uses native browser encoder if supported,
	 * otherwise WASM encoder (loaded on first use).
	 *
	 * @param {HTMLCanvasElement} canvas
	 * @param {number} quality 0-1
	 * @returns {Promise<Blob>}
	 */
	encode_avif(canvas, quality) {
		var _this = this;

		if (this.avif_native_support === false) {
			return this.encode_avif_wasm(canvas, quality);
		}

		return new Promise(function (resolve) {
			canvas.toBlob(function (blob) {
				//browsers without support silently return PNG
				resolve(blob != null && blob.type == 'image/avif' ? blob : null);
			}, 'image/avif', quality);
		}).then(function (blob) {
			_this.avif_native_support = (blob != null);
			if (blob != null)
				return blob;
			return _this.encode_avif_wasm(canvas, quality);
		});
	}

	/**
	 * encodes canvas to AVIF using WASM encoder (libavif, @jsquash/avif) in web worker
	 *
	 * @param {HTMLCanvasElement} canvas
	 * @param {number} quality 0-1
	 * @returns {Promise<Blob>}
	 */
	encode_avif_wasm(canvas, quality) {
		var _this = this;

		return new Promise(function (resolve, reject) {
			var worker;
			try {
				worker = _this.get_avif_worker();
			}
			catch (error) {
				reject(error);
				return;
			}

			var image_data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
			var quality_value = Math.round(quality * 100);
			var options = {
				quality: quality_value,
				speed: 6,
				lossless: quality_value >= 100,
			};
			if (quality_value >= 90) {
				//no chroma subsampling, keeps sharp colored edges and text
				options.subsample = 3;
			}

			var id = ++_this.avif_request_id;
			_this.avif_requests[id] = {resolve: resolve, reject: reject};
			worker.postMessage({id: id, image_data: image_data, options: options}, [image_data.data.buffer]);
		});
	}

	/**
	 * returns AVIF encoder worker, creates it on first use
	 *
	 * @returns {Worker}
	 */
	get_avif_worker() {
		var _this = this;

		if (this.avif_worker != null) {
			return this.avif_worker;
		}

		var worker = new Worker(new URL('./../../libs/avif/avif-worker.js', import.meta.url));
		worker.onmessage = function (event) {
			var request = _this.avif_requests[event.data.id];
			if (request == undefined)
				return;
			delete _this.avif_requests[event.data.id];

			if (event.data.error != undefined)
				request.reject(new Error(event.data.error));
			else
				request.resolve(new Blob([event.data.buffer], {type: 'image/avif'}));
		};
		worker.onerror = function (event) {
			//worker failed (e.g. could not load), reject pending requests, recreate worker next time
			var error = new Error('AVIF worker error: ' + (event.message || 'unknown'));
			for (var id in _this.avif_requests) {
				_this.avif_requests[id].reject(error);
			}
			_this.avif_requests = {};
			worker.terminate();
			if (_this.avif_worker === worker)
				_this.avif_worker = null;
		};
		this.avif_worker = worker;

		return worker;
	}

	fillCanvasBackground(ctx, color, width = config.WIDTH, height = config.HEIGHT) {
		ctx.beginPath();
		ctx.rect(0, 0, width, height);
		ctx.fillStyle = color;
		ctx.fill();
	}
	
	
	/**
	 * all data of current document. Pixels are not copied: they are never changed in place.
	 *
	 * @returns {object} {info, user_fonts, layers, images}, images: [{id, link, width, height, mask}] of layers that have
	 *     pixels or mask, link is null if there is only mask
	 */
	get_document_data() {
		//get date
		var today = new Date();
		var yyyy = today.getFullYear();
		var mm = today.getMonth() + 1; //January is 0!
		var dd = today.getDate();
		if (dd < 10)
			dd = '0' + dd;
		if (mm < 10)
			mm = '0' + mm;
		var today = yyyy + '-' + mm + '-' + dd;

		//data
		var data = {};
		data.info = {
			width: config.WIDTH,
			height: config.HEIGHT,
			about: 'Image data with multi-layers. Can be opened using miniPaint - '
				+ 'https://github.com/viliusle/miniPaint',
			date: today,
			version: VERSION,
			layer_active: config.layer.id,
			guides: config.guides,
		};

		//fonts
		data.user_fonts = config.user_fonts;

		//layers
		data.layers = [];
		for (var i in config.layers) {
			var layer = {};
			for (var j in config.layers[i]) {
				if (j[0] == '_' || j == 'link_canvas' || j == 'link_canvas_mask') {
					//private data
					continue;
				}
				if (j == 'mask') {
					//layer mask is saved with image data
					layer[j] = null;
					continue;
				}

				layer[j] = config.layers[i][j];
			}
			data.layers.push(layer);
		}

		//image data
		data.images = [];
		for (var layer of config.layers) {
			//adjustment, text, vector or group layer can have only mask
			var is_image = layer.type == 'image';
			if (is_image || layer.mask != null) {
				data.images.push({
					id: layer.id,
					link: is_image ? layer.link : null,
					width: is_image ? layer.width_original : null,
					height: is_image ? layer.height_original : null,
					mask: layer.mask || null,
				});
			}
		}
		return data;
	}

	/**
	 * exports all layers to JSON
	 */
	export_as_json() {
		var { images, ...export_data } = this.get_document_data();

		//image data
		export_data.data = [];
		for (var image of images) {
			var image_data = {
				id: image.id,
				data: null,
			};
			if (image.link != null) {
				var canvas = document.createElement('canvas');
				canvas.width = image.width;
				canvas.height = image.height;
				this.disable_canvas_smooth(canvas.getContext("2d"));
				canvas.getContext('2d').drawImage(image.link, 0, 0);
				image_data.data = canvas.toDataURL("image/png");
				canvas.width = 1;
				canvas.height = 1;
			}
			if (image.mask != null) {
				//layer mask: PNG, alpha = mask
				image_data.mask = image.mask.toDataURL("image/png");
			}
			export_data.data.push(image_data);
		}

		return JSON.stringify(export_data, null, "\t");
	}
	
	/**
	 * removes smoothing, because it look ugly during zoom
	 * 
	 * @param {ctx} ctx
	 */
	disable_canvas_smooth(ctx) {
		ctx.webkitImageSmoothingEnabled = false;
		ctx.oImageSmoothingEnabled = false;
		ctx.msImageSmoothingEnabled = false;
		ctx.imageSmoothingEnabled = false;
	}

}

export default File_save_class;