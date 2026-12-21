/*
 * Layer groups: tree of layers, without app state.
 * Group is a layer with type 'group' and no pixels. Layers inside of it have parent_id = id of group, 0 = not in group.
 * Layer "order" is compared only with layers of the same group, so it does not need to be unique in document.
 */

//composition of group that is only a folder: its layers are blended with everything below, like without group
export const PASS_THROUGH = 'pass-through';

/**
 * @param {object} layer
 * @returns {boolean}
 */
export function is_group(layer) {
	return layer != null && layer.type === 'group';
}

/**
 * returns group that layer is in, or null
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @returns {object|null}
 */
export function get_parent(layers, layer) {
	if (!layer.parent_id) {
		return null;
	}
	return layers.find((item) => item.id == layer.parent_id && is_group(item) && item !== layer) || null;
}

/**
 * returns all groups that layer is in, nearest first
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @returns {object[]}
 */
export function get_ancestors(layers, layer) {
	var result = [];
	var parent = get_parent(layers, layer);
	while (parent != null && !result.includes(parent)) {
		result.push(parent);
		parent = get_parent(layers, parent);
	}
	return result;
}

/**
 * returns all layers inside of group, also in inner groups. Same sequence as in layers.
 *
 * @param {object[]} layers
 * @param {object} group
 * @returns {object[]}
 */
export function get_descendants(layers, group) {
	if (!is_group(group)) {
		return [];
	}
	return layers.filter((layer) => layer.id != group.id && layer.parent_id
		&& get_ancestors(layers, layer).some((item) => item.id == group.id));
}

/**
 * returns layers in order they are shown: top layer first, group is directly before its layers
 *
 * @param {object[]} layers
 * @returns {object[]}
 */
export function sort_layers(layers) {
	var sorted = layers.concat().sort((a, b) => b.order - a.order);
	if (!sorted.some(is_group)) {
		return sorted;
	}
	var children = new Map(sorted.filter(is_group).map((group) => [group.id, []]));
	var roots = [];
	for (var layer of sorted) {
		//layer whose group does not exist is shown outside of groups
		(children.get(layer.parent_id) || roots).push(layer);
	}
	var result = [];
	(function add(list) {
		for (let item of list) {
			result.push(item);
			if (is_group(item)) {
				add(children.get(item.id));
			}
		}
	})(roots);
	return result;
}

/**
 * Fixes parent_id of layers from file: parent must be existing group, and group can not be inside of itself.
 *
 * @param {object[]} layers changed in place
 */
export function validate_parents(layers) {
	for (var layer of layers) {
		if (get_parent(layers, layer) == null || (is_group(layer) && get_ancestors(layers, layer).includes(layer))) {
			layer.parent_id = 0;
		}
	}
}

/**
 * returns layers directly inside of group, top first
 *
 * @param {object[]} layers all layers
 * @param {object|null} group null for layers that are not in group
 * @returns {object[]}
 */
export function get_children(layers, group) {
	return sort_layers(layers).filter((layer) => get_parent(layers, layer) === group);
}

/**
 * returns layers that are in the same group as given layer, with it, top first
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @returns {object[]}
 */
export function get_siblings(layers, layer) {
	return get_children(layers, get_parent(layers, layer));
}

/**
 * true if layer and all its groups are visible
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @returns {boolean}
 */
export function is_layer_visible(layers, layer) {
	return layer.visible != false && get_ancestors(layers, layer).every((group) => group.visible != false);
}

/**
 * true if layer or one of its groups is locked
 *
 * @param {object[]} layers all layers
 * @param {object|null} layer
 * @returns {boolean}
 */
export function is_locked(layers, layer) {
	if (layer == null) {
		return false;
	}
	return layer.locked === true || get_ancestors(layers, layer).some((group) => group.locked === true);
}

/**
 * Returns id of group for new layer: active group (if it is not collapsed), or group of active layer.
 *
 * @param {object[]} layers all layers
 * @param {object|null} active active layer
 * @returns {int} 0 if not in group
 */
export function get_insert_parent_id(layers, active) {
	if (active == null || !layers.includes(active)) {
		return 0;
	}
	if (is_group(active) && !active.params.collapsed) {
		return active.id;
	}
	return get_parent(layers, active)?.id || 0;
}

/**
 * returns position directly above or below layer, in the same group
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @param {boolean} above
 * @param {object[]} [siblings] layers of the group, top first, e.g. without layer that will be moved
 * @returns {{parent_id: int, order: number}}
 */
export function get_position_beside(layers, layer, above, siblings) {
	siblings = siblings || get_siblings(layers, layer);
	var neighbour = siblings[siblings.indexOf(layer) + (above ? -1 : 1)];
	return {
		parent_id: get_parent(layers, layer)?.id || 0,
		order: neighbour ? (layer.order + neighbour.order) / 2 : layer.order + (above ? 1 : -1),
	};
}

/**
 * returns position directly above layer and layers clipped to it
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @returns {{parent_id: int, order: number}}
 */
export function get_position_above(layers, layer) {
	var siblings = get_siblings(layers, layer);
	var index = siblings.indexOf(layer);
	while (index > 0 && siblings[index - 1].composition === "source-atop") {
		index--;
	}
	return get_position_beside(layers, siblings[index], true, siblings);
}

/**
 * returns position inside of group, above or below all its layers
 *
 * @param {object[]} layers all layers
 * @param {object} group
 * @param {boolean} top
 * @returns {{parent_id: int, order: number}}
 */
export function get_position_inside(layers, group, top) {
	var children = get_children(layers, group);
	if (children.length == 0) {
		return { parent_id: group.id, order: group.id };
	}
	return {
		parent_id: group.id,
		order: top ? children[0].order + 1 : children[children.length - 1].order - 1,
	};
}

/**
 * returns layers that adjustment layer at this place changes: in pass through group also layers below the group
 *
 * @param {object[]} layers all layers
 * @param {object} layer
 * @param {function} is_pass_through (group) => true if its layers are blended with everything below it
 * @returns {object[]} top first, groups with their layers
 */
export function get_layers_below(layers, layer, is_pass_through) {
	var result = [];
	for (var item of [layer, ...get_ancestors(layers, layer)]) {
		if (item !== layer && !is_pass_through(item)) {
			break;
		}
		var siblings = get_siblings(layers, item);
		for (var sibling of siblings.slice(siblings.indexOf(item) + 1)) {
			result.push(sibling, ...sort_layers(get_descendants(layers, sibling)));
		}
	}
	return result;
}
