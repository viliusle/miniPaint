/*
 * Cache of rendered layers with CSS filters (blur, shadow...), used by render_filtered() in
 * core/layers/layer-filter-renderer.js. Running ctx.filter on every frame is slow, drawing its result is not.
 *
 * Entry: {key, canvas, left, top, anchor_x, anchor_y}. Canvas is part of the screen that starts at left, top. Anchor is
 * position of layer on screen when it was rendered, so result can be drawn in other place when layer or view is moved.
 */

//all entries together, 4 bytes per pixel
const MAX_PIXELS = 48 * 1000 * 1000;

export class Filter_cache {
	constructor(max_pixels = MAX_PIXELS) {
		this.max_pixels = max_pixels;
		this.entries = new Map(); //least recently used first
		this.pixels = 0;
		this.render_count = 0; //how many times filters were run, for tests
	}

	/**
	 * @param {string} slot layer and place where it is rendered, has one entry
	 * @returns {object|null}
	 */
	get(slot) {
		var entry = this.entries.get(slot);
		if (entry == null) {
			return null;
		}
		this.entries.delete(slot);
		this.entries.set(slot, entry);
		return entry;
	}

	/**
	 * returns empty canvas for new result, reuses canvas of old entry of this slot if size is the same
	 */
	take_canvas(slot, width, height) {
		var canvas = this.entries.get(slot)?.canvas;
		this.delete(slot);
		if (canvas != null && canvas.width == width && canvas.height == height) {
			canvas.getContext('2d').reset();
			return canvas;
		}
		canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		return canvas;
	}

	set(slot, entry) {
		this.delete(slot);
		this.entries.set(slot, entry);
		this.pixels += entry.canvas.width * entry.canvas.height;
		this.render_count++;
		for (var oldest of this.entries.keys()) {
			if (this.pixels <= this.max_pixels || oldest === slot) {
				break;
			}
			this.delete(oldest);
		}
	}

	delete(slot) {
		var entry = this.entries.get(slot);
		if (entry != null) {
			this.entries.delete(slot);
			this.pixels -= entry.canvas.width * entry.canvas.height;
		}
	}

	/**
	 * removes results of layers that do not exist or have other filters now
	 *
	 * @param {function} is_used function(entry) returns false to remove entry
	 */
	prune(is_used) {
		for (var [slot, entry] of this.entries) {
			if (!is_used(entry)) {
				this.delete(slot);
			}
		}
	}

	clear() {
		this.entries.clear();
		this.pixels = 0;
	}
}
