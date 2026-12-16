import app from './../app.js';
import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import File_open_class from './../modules/file/open.js';
import Tools_settings_class from './../modules/tools/settings.js';
import Dialog_class from './../libs/popup.js';
import Helper_class from './../libs/helpers.js';
import alertify from './../../../node_modules/alertifyjs/build/alertify.min.js';

//service requires to cache results for 24 hours, addresses of images are valid for the same time
const CACHE_TIME = 24 * 3600 * 1000;

class Media_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.File_open = new File_open_class();
		this.Tools_settings = new Tools_settings_class();
		this.POP = new Dialog_class();
		this.Helper = new Helper_class();
		this.name = 'media';
		this.cache = {}; //request url -> {data, time}
		this.page = 1;
		this.per_page = 50;
	}

	load() {
		//nothing
	}

	render(ctx, layer) {
		//nothing
	}

	on_activate() {
		this.search();
	}

	/**
	 * @param {object} item image from search api
	 * @returns {string} preview and its author. All previews of a row get the same height, see .media-results
	 */
	get_item_html(item) {
		var escape = (value) => this.Helper.escapeHtml(String(value));
		var ratio = item.webformatWidth / item.webformatHeight;
		//same image, 340px height
		var preview = item.webformatURL.replace(/_640(\.\w+)$/, '_340$1');

		return '<div class="item" style="--ratio: ' + ratio + '">'
			+ '<img class="pointer" alt="' + escape(item.tags) + '" loading="lazy" src="' + escape(preview) + '"'
			+ ' data-url="' + escape(item.largeImageURL) + '" />'
			+ '<a class="text_muted" href="' + escape(item.pageURL) + '" target="_blank" rel="noopener">'
			+ escape(item.user) + '</a>'
			+ '</div>';
	}

	/**
	 * Image search api
	 *
	 * @param {string} query
	 * @param {array} data
	 * @param pages
	 */
	search(query = '', data = [], pages = null) {
		var _this = this;
		var html = '';
		var html_paging = '';

		var key = config.pixabay_key;
		key = key.split("").reverse().join("");

		var safe_search = this.Tools_settings.get_setting('safe_search');

		if (data.length > 0) {
			//service requires to show where images are from
			html += '<div class="media-credit text_muted"><span class="trn">Source:</span> ';
			html += '<a href="https://pixabay.com/" target="_blank" rel="noopener">Pixabay</a></div>';

			for (var i in data) {
				html += this.get_item_html(data[i]);
			}

			//paging
			html_paging += '<div class="media-paging" id="media_paging">';
			html_paging += '<button type="button" data-value="1" title="Previous">&lt;</button> ';
			for(var i = 1; i <= Math.min(10, pages); i++) {
				var selected = '';
				if(this.page == i){
					var selected = 'selected';
				}
				html_paging += '<button type="button" class="'+selected+'" data-value="'+i+'">'+i+'</button> ';
			}
			html_paging += '<button type="button" data-value="'+Math.min(this.page + 1, pages)+'" title="Next">&gt;</button> ';
			html_paging += '</div>';
		}
		else{
			this.page = 1;
		}

		var settings = {
			title: 'Search',
			//comment: 'Source: <a class="text_muted" href="https://pixabay.com/">pixabay.com</a>.',
			className: 'wide',
			params: [
				{name: "query", title: "Keyword:", value: query},
			],
			on_load: function (params, popup) {
				var node = document.createElement("div");
				node.classList.add('media-results');
				node.innerHTML = html + html_paging;
				popup.el.querySelector('.dialog_content').appendChild(node);
				//events
				var targets = popup.el.querySelectorAll('.item img');
				for (var i = 0; i < targets.length; i++) {
					targets[i].addEventListener('click', function (event) {
						//we have click
						var data = {
							url: this.dataset.url,
						};
						_this.File_open.file_open_url_handler(data);
						_this.POP.hide();

						new app.Actions.Activate_tool_action('select', true).do();
					});
				}
				var targets = popup.el.querySelectorAll('#media_paging button');
				for (var i = 0; i < targets.length; i++) {
					targets[i].addEventListener('click', function (event) {
						//we have click
						_this.page = parseInt(this.dataset.value);
						_this.POP.save();
					});
				}
			},
			on_finish: function (params) {
				if (params.query == '')
					return;

				if (params.query != query) {
					//new search starts from first page
					_this.page = 1;
				}

				var URL = "https://pixabay.com/api/?key=" + key
					+ "&page=" + _this.page
					+ "&per_page=" + _this.per_page
					+ "&safesearch=" + safe_search
					+ "&q="	+ encodeURIComponent(params.query);

				var cached = _this.cache[URL];
				if (cached != undefined && Date.now() - cached.time < CACHE_TIME) {
					//using cache

					setTimeout(function () {
						//only call same function after all handlers finishes
						var data = cached.data;

						if (parseInt(data.totalHits) == 0) {
							alertify.error('Your search did not match any images.');
						}

						var pages = Math.ceil(data.totalHits / _this.per_page);
						_this.search(params.query, data.hits, pages);
					}, 100);
				}
				else {
					//query to service
					$.getJSON(URL, function (data, status, xhr) {
						//response can come from browser cache, so it can be older than this request
						var created = Date.parse(xhr.getResponseHeader('Last-Modified'));
						_this.cache[URL] = { data: data, time: created || Date.now() };

						if (parseInt(data.totalHits) == 0) {
							alertify.error('Your search did not match any images.');
						}

						var pages = Math.ceil(data.totalHits / _this.per_page);
						_this.search(params.query, data.hits, pages);
					})
					.fail(function () {
						alertify.error('Error connecting to service.');
					});
				}
			},
		};
		this.POP.show(settings);

		document.getElementById("pop_data_query").select();
	}
}

export default Media_class;
