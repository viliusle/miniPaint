import app from './../../app.js';
import config from './../../config.js';
import Helper_class from './../../libs/helpers.js';
import Translate_class from './../../libs/jquery.translate.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

var instance = null;

const RTL_LANGUAGES = ['ar', 'he', 'fa', 'ur'];

//endings that are not part of the key: "Opacity:" and "Saving file..." are translated as "Opacity" and "Saving file"
//(same rule in tools/i18n/i18n.mjs)
const KEY_SUFFIX = /(:|\.\.\.|…)$/;

/**
 * @param {Object} translations key => {lang_code: text}
 * @param {string} text English text
 * @param {string} lang_code
 * @returns {string} text in that language, same text if there is no translation
 */
export function get_translation(translations, text, lang_code) {
	var found = (translations[text] || {})[lang_code];
	if (found) {
		return found;
	}
	var suffix = typeof text == 'string' ? text.match(KEY_SUFFIX) : null;
	if (suffix) {
		var key = text.slice(0, -suffix[0].length).trim();
		found = (translations[key] || {})[lang_code];
		if (found) {
			return found + suffix[0];
		}
	}
	return text;
}

/**
 * Translations. Language files are not part of main bundle: each one is a separate chunk, loaded on first use.
 */
class Tools_translate_class {

	constructor() {
		//singleton
		if (instance) {
			return instance;
		}
		instance = this;

		this.Helper = new Helper_class();
		this.translations = {};
		this.trans_lang_codes = [];
		this.loaded_languages = {}; //lang_code => promise

		this.languages_context = require.context("./../../languages/", false, /^\.\/[a-z]+(-[a-z]+)?\.json$/, 'lazy');
		this.load_translations();
	}

	/**
	 * Language selected by user. Old versions saved it as "language", where "uk" was English (UK): it is moved once to
	 * "lang", where codes are standard ("uk" would be Ukrainian).
	 *
	 * @returns {string|null}
	 */
	get_saved_language() {
		var old_code = this.Helper.getCookie('language');
		if (old_code != null) {
			if (this.Helper.getCookie('lang') == null) {
				this.Helper.setCookie('lang', old_code == 'uk' ? 'en-gb' : old_code);
			}
			this.Helper.setCookie('language', undefined); //removes it
		}

		var lang_code = this.Helper.getCookie('lang');
		return lang_code == null ? null : this.normalize_code(lang_code);
	}

	/**
	 * @param {string} lang_code any form: "en-GB", "en_gb"
	 * @returns {string} code as in file names of languages: "en-gb"
	 */
	normalize_code(lang_code) {
		lang_code = lang_code.toLowerCase().replace(/_/g, '-').replace(/[^a-z-]+/g, '');
		if (lang_code == 'uk' && this.trans_lang_codes.includes('uk') == false) {
			//old links "?lang=uk" are English (UK), until there is Ukrainian translation
			return 'en-gb';
		}
		return lang_code;
	}

	//change language
	translate(lang_code, element) {
		var _this = this;
		if (lang_code == undefined) {
			lang_code = this.get_saved_language();
			if (!lang_code) {
				return;
			}
		}

		if (lang_code != undefined && lang_code != config.LANG) {
			//save cookie
			this.Helper.setCookie('lang', lang_code);
		}

		if (this.trans_lang_codes.includes(lang_code) == false && lang_code != 'en') {
			alertify.error('Translate error, can not find dictionary: ' + lang_code);
			return;
		}

		config.LANG = lang_code;
		if (element == undefined) {
			this.set_direction(lang_code);
		}

		if (lang_code != 'en' && this.loaded_languages[lang_code] !== true) {
			//dictionary not loaded yet - load it, then translate (only if language was not changed meanwhile)
			this.load_language(lang_code).then(function () {
				if (config.LANG == lang_code) {
					_this.translate(lang_code, element);
				}
			}).catch(function (error) {
				console.error(error);
				alertify.error('Translate error, can not load dictionary: ' + lang_code);
			});
			return;
		}

		$(element || 'body').translate({lang: lang_code, t: this.translations, get: get_translation});
		if (element == undefined && app.GUI != null) {
			app.GUI.GUI_tools.update_titles();
			app.GUI.GUI_status_bar.update();
			app.GUI.GUI_tools.show_action_attributes();
		}
	}

	/**
	 * Right-to-left languages flip text direction of menus, panels and popups (see "RTL" in layout.css).
	 * Spatial layout (toolbar, canvas, panel positions) stays left-to-right.
	 *
	 * @param {string} lang_code
	 */
	set_direction(lang_code) {
		var root = document.documentElement;
		root.dir = RTL_LANGUAGES.includes(lang_code) ? 'rtl' : 'ltr';
		root.lang = lang_code;
	}

	/**
	 * @param {string} text English text
	 * @returns {string} text in current language, same text if there is no translation
	 */
	get_text(text) {
		return get_translation(this.translations, text, config.LANG);
	}

	/**
	 * registers available language codes, dictionaries are loaded later by load_language()
	 */
	load_translations() {
		var _this = this;
		this.languages_context.keys().forEach(function (key) {
			var lang_code = key.replace('./', '').replace('.json', '');
			if (lang_code != 'empty') {
				_this.trans_lang_codes.push(lang_code);
			}
		});
	}

	/**
	 * loads dictionary of one language
	 *
	 * @param {string} lang_code
	 * @returns {Promise}
	 */
	load_language(lang_code) {
		var _this = this;
		if (this.loaded_languages[lang_code] === true) {
			return Promise.resolve();
		}
		if (this.loaded_languages[lang_code] instanceof Promise) {
			return this.loaded_languages[lang_code];
		}

		var promise = this.languages_context('./' + lang_code + '.json').then(function (dictionary) {
			dictionary = dictionary.default || dictionary;
			for (var i in dictionary) {
				if (i == 'default') {
					continue;
				}
				if (_this.translations[i] == undefined) {
					_this.translations[i] = {
						en: i,
					};
				}
				_this.translations[i][lang_code] = dictionary[i];
			}
			_this.loaded_languages[lang_code] = true;
		}, function (error) {
			delete _this.loaded_languages[lang_code];
			throw error;
		});
		this.loaded_languages[lang_code] = promise;

		return promise;
	}
}

export default Tools_translate_class;
