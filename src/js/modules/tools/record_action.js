import app from './../../app.js';

/**
 * Tools > Record Action: starts or stops recording, see core/base-actions.js
 */
class Tools_recordAction_class {

	record_action() {
		return app.GUI.GUI_actions.toggle_recording();
	}

	is_checked() {
		return app.Recorder.is_recording();
	}

}

export default Tools_recordAction_class;
