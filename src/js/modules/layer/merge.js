import app from './../../app.js';
import config from './../../config.js';
import alertify from './../../../../node_modules/alertifyjs/build/alertify.min.js';
import Base_layers_class from './../../core/base-layers.js';

class Layer_merge_class {

	constructor() {
		this.Base_layers = new Base_layers_class();
	}

	/**
	 * merges active layer with layer below, or all selected layers into one
	 */
	merge() {
		var selected = this.Base_layers.get_selected_top_layers();
		if (selected.length > 1) {
			return this.merge_layers(selected);
		}
		//layer below, in the same group
		var siblings = this.Base_layers.get_siblings(config.layer);
		var previous_layer = siblings[siblings.indexOf(config.layer) + 1];
		if (previous_layer == null) {
			alertify.error('There are no layers behind.');
			return false;
		}

		if (this.Base_layers.is_adjustment(previous_layer)) {
			alertify.error('Can not merge into adjustment layer.');
			return false;
		}

		//create tmp canvas
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext("2d");

		var previous_id = previous_layer.id;
		var current_id = config.layer.id;
		var current_order = config.layer.order;
		if (config.layer.clipped && !previous_layer.clipped) {
			this.Base_layers.render_clip_group(ctx, previous_layer, [config.layer]);
		}
		else {
			this.Base_layers.render_composed(ctx, previous_layer);
			this.Base_layers.render_composed(ctx, config.layer);
		}

		//create requested layer
		var params = [];
		params.type = 'image';
		params.name = config.layer.name + ' + merged';
		params.order = current_order;
		params.parent_id = config.layer.parent_id;
		//layer below stays clipped to the same layer
		params.clipped = previous_layer.clipped === true;
		params.data = canvas;
		var result = app.State.do_action(
			new app.Actions.Bundle_action('merge_layers', 'Merge Layers', [
				new app.Actions.Insert_layer_action(params),
				new app.Actions.Delete_layer_action(current_id),
				new app.Actions.Delete_layer_action(previous_id)
			])
		);

		//free canvas data
		canvas.width = 1;
		canvas.height = 1;
		return result;
	}

	/**
	 * merges layers into one image layer, at place of top one. Layers are blended like in document, but without
	 * layers that are not selected.
	 *
	 * @param {object[]} layers top first
	 */
	merge_layers(layers) {
		if (layers.every((layer) => this.Base_layers.is_adjustment(layer))) {
			alertify.error('Can not merge only adjustment layers.');
			return false;
		}
		var canvas = document.createElement('canvas');
		canvas.width = config.WIDTH;
		canvas.height = config.HEIGHT;
		var ctx = canvas.getContext('2d');
		var all = this.Base_layers.get_sorted_layers().filter((layer) => layers.includes(layer)
			|| layers.some((group) => this.Base_layers.get_group_layers(group).includes(layer)));
		//without layer they are clipped to: result is clipped to it, layers themselves are merged whole
		var is_clipped = layers.every((layer) => layer.clipped);
		if (is_clipped) {
			all = all.map((layer) => layers.includes(layer) ? Object.assign({}, layer, { clipped: false }) : layer);
		}
		ctx.save();
		this.Base_layers.render_objects(ctx, null, all, () => ctx.save());
		ctx.restore();

		var top = layers[0];
		var actions = [
			new app.Actions.Insert_layer_action({
				type: 'image',
				name: top.name + ' + merged',
				parent_id: top.parent_id || 0,
				order: top.order,
				clipped: is_clipped,
				data: canvas,
			}, false),
			...layers.map((layer) => new app.Actions.Delete_layer_action(layer.id)),
		];
		return app.State.do_action(
			new app.Actions.Bundle_action('merge_layers', 'Merge Layers', actions)
		);
	}

}

export default Layer_merge_class;