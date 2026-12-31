/**
 * miniPaint - https://github.com/viliusle/miniPaint
 * author: Vilius L.
 */

//css
import './../css/reset.css';
import './../css/utility.css';
import './../css/component.css';
import './../css/layout.css';
import './../css/menu.css';
import './../css/print.css';
import './../../node_modules/alertifyjs/build/css/alertify.min.css';
//js
import app from './app.js';
import config from './config.js';
import './core/components/index.js';
import Base_gui_class from './core/base-gui.js';
import Base_layers_class from './core/base-layers.js';
import Base_tools_class from './core/base-tools.js';
import Base_state_class from './core/base-state.js';
import Base_actions_class from './core/base-actions.js';
import Base_search_class from './core/base-search.js';
import Base_selection_mask_class from './core/base-selection-mask.js';
import Base_document_file_class from './core/base-document-file.js';
import Base_autosave_class from './core/base-autosave.js';
import Base_embed_class from './core/base-embed.js';
import Base_touch_class from './core/base-touch.js';
import Base_shortcuts_class from './core/base-shortcuts.js';
import File_open_class from './modules/file/open.js';
import File_save_class from './modules/file/save.js';
import * as Actions from './actions/index.js';
import { is_batch_window, isolate_storage } from './libs/batch-window.js';

if (is_batch_window()) {
	isolate_storage();
}

// API for pages that show miniPaint in iframe, available before app is loaded
app.Embed = new Base_embed_class();
window.miniPaint = app.Embed;

window.addEventListener('load', function (e) {
	// Before everything that listens to touches
	new Base_touch_class();

	// Initiate app
	var Layers = new Base_layers_class();
	var Base_tools = new Base_tools_class(true);
	var GUI = new Base_gui_class();
	var Base_state = new Base_state_class();
	var Recorder = new Base_actions_class();
	var File_open = new File_open_class();
	var File_save = new File_save_class();
	var Base_search = new Base_search_class();
	var Selection = new Base_selection_mask_class();
	var Document_file = new Base_document_file_class();
	var Shortcuts = new Base_shortcuts_class();
	var Autosave = new Base_autosave_class();

	// Register singletons in app module
	app.Actions = Actions;
	app.Config = config;
	app.FileOpen = File_open;
	app.FileSave = File_save;
	app.DocumentFile = Document_file;
	app.Autosave = Autosave;
	app.GUI = GUI;
	app.Layers = Layers;
	app.State = Base_state;
	app.Recorder = Recorder;
	app.Tools = Base_tools;
	app.Selection = Selection;
	app.Shortcuts = Shortcuts;

	// Register as global for quick or external access
	window.Layers = Layers;
	window.AppConfig = config;
	window.State = Base_state;
	window.Recorder = Recorder;
	window.FileOpen = File_open;
	window.FileSave = File_save;
	window.DocumentFile = Document_file;
	window.Selection = Selection;
	window.Shortcuts = Shortcuts;

	// Render all
	GUI.init();
	Layers.init();
	Autosave.init();
	app.Embed.set_ready();
}, false);
