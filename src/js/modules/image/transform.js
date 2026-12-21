import app from './../../app.js';
import config from './../../config.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';

/**
 * Image > Free Transform: activates the tool, see tools/transform.js
 */
class Image_transform_class {

	transform() {
		if (config.layer.type != 'image') {
			alertify.error('This layer must contain an image. Please convert it to raster to apply this tool.');
			return;
		}
		if (config.TOOL.name == 'transform') {
			return;
		}
		return app.GUI.GUI_tools.activate_tool('transform');
	}

}

export default Image_transform_class;
