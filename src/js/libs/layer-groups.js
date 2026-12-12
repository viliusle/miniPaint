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
