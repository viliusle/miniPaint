/**
 * Exemplar based image inpainting (object removal) using multi scale PatchMatch.
 *
 * Fills masked pixels with patches copied from the known part of the image, similar to
 * "content aware fill". Based on:
 * - Wexler, Shechtman, Irani: Space-Time Completion of Video (2007), EM style patch voting.
 * - Barnes, Shechtman, Finkelstein, Goldman: PatchMatch (2009), fast nearest neighbour field search.
 *
 * Works on a pyramid: the hole is first filled at a coarse scale, where it is small, and the result
 * is refined level by level up to full resolution. Hole can also start from a given guess (e.g. made by AI in lower
 * resolution), then only finer levels are made, with details from the image.
 *
 * No DOM access, so it can run inside a Web Worker.
 */

var PATCH_RADIUS = 3; //7x7 patches
var MIN_LEVEL_SIZE = 24; //smallest side of the coarsest level, in pixels
var GUESS_ITERATIONS = 2; //on level of guess: few, so its structure stays

/**
 * @param {Uint8ClampedArray} rgba image data, width * height * 4
 * @param {Uint8Array} mask width * height, non zero = pixel must be filled
 * @param {int} width
 * @param {int} height
 * @param {function} [on_progress] called with value 0..1
 * @param {{data: Uint8ClampedArray, scale: number}} [guess] filled image of same size, scale: resolution of its
 *     content (0.5 = half)
 * @returns {Uint8ClampedArray} new image data, known pixels are unchanged
 */
export function inpaint(rgba, mask, width, height, on_progress, guess) {
	var r = PATCH_RADIUS;
	var progress = on_progress || function () {};

	//level 0 = full resolution
	var levels = [{
		width: width,
		height: height,
		image: to_float(rgba),
		mask: dilate_mask(mask, width, height, 1),
	}];

	var has_hole = false;
	for (var i = 0; i < width * height; i++) {
		if (levels[0].mask[i]) {
			has_hole = true;
			break;
		}
	}
	if (!has_hole) {
		return new Uint8ClampedArray(rgba);
	}

	prepare_level(levels[0], r);
	if (levels[0].sources.length == 0) {
		throw new Error('Not enough known area around the selection to sample from.');
	}

	//build pyramid until hole is small or image gets too small
	while (true) {
		var last = levels[levels.length - 1];
		if (Math.min(last.width, last.height) / 2 < MIN_LEVEL_SIZE)
			break;
		if (last.hole_extent <= 2 * r)
			break;
		var next = downsample(last);
		prepare_level(next, r);
		if (next.sources.length < 20)
			break;
		levels.push(next);
	}

	//first level: smooth fill of coarsest level, or guess on level of its resolution
	var start = levels.length - 1;
	if (guess) {
		start = Math.min(start, Math.max(0, Math.round(Math.log2(1 / guess.scale))));
		set_hole(levels[start], guess.data, width, height, start);
	}
	else {
		diffuse_fill(levels[start]);
	}
	levels[start].nnf = random_nnf(levels[start]);
	var get_iterations = function (l) {
		return guess && l == start ? GUESS_ITERATIONS : em_iterations(l, levels.length);
	};

	//estimate total work for progress reporting
	var total_work = 0;
	var done_work = 0;
	for (var l = 0; l <= start; l++) {
		total_work += levels[l].targets.length * get_iterations(l);
	}

	for (var l = start; l >= 0; l--) {
		var level = levels[l];

		if (l < start) {
			//init from coarser level
			var coarse = levels[l + 1];
			upsample_hole(coarse, level);
			level.nnf = upsample_nnf(coarse, level);
		}

		var iterations = get_iterations(l);
		var distances = new Float32Array(level.width * level.height);
		for (var it = 0; it < iterations; it++) {
			compute_distances(level, distances, r);
			patch_match(level, distances, r, it);
			patch_match(level, distances, r, it + 1);
			var change = vote(level, distances, r);

			done_work += level.targets.length;
			progress(total_work > 0 ? done_work / total_work : 1);

			if (change < 0.1)
				break;
		}
		progress(total_work > 0 ? done_work / total_work : 1);

		//free memory of finished coarser level
		if (l < start) {
			levels[l + 1].nnf = null;
			levels[l + 1].image = null;
		}
	}

	return to_bytes(levels[0].image);
}

function em_iterations(level, level_count) {
	//more iterations on coarse levels (cheap, decide structure), fewer on fine ones
	if (level == level_count - 1)
		return 10;
	if (level == 0)
		return 3;
	return 5;
}

function to_float(rgba) {
	var out = new Float32Array(rgba.length);
	for (var i = 0; i < rgba.length; i++) {
		out[i] = rgba[i];
	}
	return out;
}

function to_bytes(image) {
	var out = new Uint8ClampedArray(image.length);
	for (var i = 0; i < image.length; i++) {
		out[i] = Math.round(image[i]);
	}
	return out;
}

function dilate_mask(mask, width, height, radius) {
	var out = new Uint8Array(width * height);
	for (var y = 0; y < height; y++) {
		for (var x = 0; x < width; x++) {
			if (!mask[y * width + x])
				continue;
			var y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
			var x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
			for (var yy = y0; yy <= y1; yy++) {
				for (var xx = x0; xx <= x1; xx++) {
					out[yy * width + xx] = 1;
				}
			}
		}
	}
	return out;
}

/**
 * finds valid source patch centers (patch fully inside image, no hole pixels),
 * target patch centers (patch touches hole) and hole size
 */
function prepare_level(level, r) {
	var w = level.width;
	var h = level.height;
	var mask = level.mask;

	//summed area table of hole
	var sat = new Int32Array((w + 1) * (h + 1));
	for (var y = 0; y < h; y++) {
		var row_sum = 0;
		for (var x = 0; x < w; x++) {
			row_sum += mask[y * w + x] ? 1 : 0;
			sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row_sum;
		}
	}
	var holes_in = function (x0, y0, x1, y1) {
		x0 = Math.max(0, x0); y0 = Math.max(0, y0);
		x1 = Math.min(w - 1, x1); y1 = Math.min(h - 1, y1);
		return sat[(y1 + 1) * (w + 1) + x1 + 1] - sat[y0 * (w + 1) + x1 + 1]
			- sat[(y1 + 1) * (w + 1) + x0] + sat[y0 * (w + 1) + x0];
	};

	var valid = new Uint8Array(w * h);
	var sources = [];
	var targets = [];
	var min_x = w, min_y = h, max_x = -1, max_y = -1;

	for (var y = 0; y < h; y++) {
		for (var x = 0; x < w; x++) {
			var idx = y * w + x;
			if (mask[idx]) {
				if (x < min_x) min_x = x;
				if (x > max_x) max_x = x;
				if (y < min_y) min_y = y;
				if (y > max_y) max_y = y;
			}
			var count = holes_in(x - r, y - r, x + r, y + r);
			if (count > 0) {
				targets.push(idx);
			}
			else if (x >= r && y >= r && x < w - r && y < h - r) {
				valid[idx] = 1;
				sources.push(idx);
			}
		}
	}

	level.valid = valid;
	level.sources = Int32Array.from(sources);
	level.targets = Int32Array.from(targets);
	level.hole_extent = max_x < 0 ? 0 : Math.max(max_x - min_x + 1, max_y - min_y + 1);
}

/**
 * halves image size, averaging only known pixels; coarse pixel is hole if any child is hole
 */
function downsample(level) {
	var w = level.width, h = level.height;
	var nw = Math.floor(w / 2), nh = Math.floor(h / 2);
	var image = new Float32Array(nw * nh * 4);
	var mask = new Uint8Array(nw * nh);

	for (var y = 0; y < nh; y++) {
		for (var x = 0; x < nw; x++) {
			var sum0 = 0, sum1 = 0, sum2 = 0, sum3 = 0, count = 0, hole = 0;
			for (var dy = 0; dy < 2; dy++) {
				for (var dx = 0; dx < 2; dx++) {
					var si = (y * 2 + dy) * w + (x * 2 + dx);
					if (level.mask[si]) {
						hole = 1;
						continue;
					}
					sum0 += level.image[si * 4];
					sum1 += level.image[si * 4 + 1];
					sum2 += level.image[si * 4 + 2];
					sum3 += level.image[si * 4 + 3];
					count++;
				}
			}
			var di = y * nw + x;
			mask[di] = hole;
			if (count > 0) {
				image[di * 4] = sum0 / count;
				image[di * 4 + 1] = sum1 / count;
				image[di * 4 + 2] = sum2 / count;
				image[di * 4 + 3] = sum3 / count;
			}
		}
	}

	return {width: nw, height: nh, image: image, mask: mask};
}

/**
 * copies hole pixels of level from given image, reduced to size of level
 *
 * @param {object} level
 * @param {Uint8ClampedArray} rgba full size image
 * @param {int} width
 * @param {int} height
 * @param {int} index of level, 0 = full size
 */
function set_hole(level, rgba, width, height, index) {
	var image = to_float(rgba);
	for (var l = 0; l < index; l++) {
		var nw = Math.floor(width / 2), nh = Math.floor(height / 2);
		var half = new Float32Array(nw * nh * 4);
		for (var y = 0; y < nh; y++) {
			for (var x = 0; x < nw; x++) {
				for (var c = 0; c < 4; c++) {
					var i = (y * 2 * width + x * 2) * 4 + c;
					half[(y * nw + x) * 4 + c] = (image[i] + image[i + 4] + image[i + width * 4] + image[i + width * 4 + 4]) / 4;
				}
			}
		}
		image = half;
		width = nw;
		height = nh;
	}
	for (var i = 0; i < width * height; i++) {
		if (level.mask[i]) {
			for (var c = 0; c < 4; c++) {
				level.image[i * 4 + c] = image[i * 4 + c];
			}
		}
	}
}

/**
 * initial guess for coarsest level: fill hole from its border inwards with neighbour averages
 */
function diffuse_fill(level) {
	var w = level.width, h = level.height;
	var image = level.image;
	var known = new Uint8Array(w * h);
	var front = [];

	for (var i = 0; i < w * h; i++) {
		known[i] = level.mask[i] ? 0 : 1;
	}
	for (var i = 0; i < w * h; i++) {
		if (!known[i])
			front.push(i);
	}

	while (front.length > 0) {
		var filled = [];
		var rest = [];
		for (var f = 0; f < front.length; f++) {
			var idx = front[f];
			var x = idx % w, y = (idx - x) / w;
			var s0 = 0, s1 = 0, s2 = 0, s3 = 0, count = 0;
			for (var dy = -1; dy <= 1; dy++) {
				for (var dx = -1; dx <= 1; dx++) {
					var xx = x + dx, yy = y + dy;
					if (xx < 0 || yy < 0 || xx >= w || yy >= h)
						continue;
					var ni = yy * w + xx;
					if (!known[ni])
						continue;
					s0 += image[ni * 4];
					s1 += image[ni * 4 + 1];
					s2 += image[ni * 4 + 2];
					s3 += image[ni * 4 + 3];
					count++;
				}
			}
			if (count > 0) {
				image[idx * 4] = s0 / count;
				image[idx * 4 + 1] = s1 / count;
				image[idx * 4 + 2] = s2 / count;
				image[idx * 4 + 3] = s3 / count;
				filled.push(idx);
			}
			else {
				rest.push(idx);
			}
		}
		if (filled.length == 0)
			break; //no known pixels at all
		for (var f = 0; f < filled.length; f++) {
			known[filled[f]] = 1;
		}
		front = rest;
	}
}

function random_source(level) {
	return level.sources[(Math.random() * level.sources.length) | 0];
}

function random_nnf(level) {
	var nnf = new Int32Array(level.width * level.height).fill(-1);
	for (var t = 0; t < level.targets.length; t++) {
		nnf[level.targets[t]] = random_source(level);
	}
	return nnf;
}

/**
 * fills hole pixels of fine level with bilinear upsample of coarse result
 */
function upsample_hole(coarse, fine) {
	var cw = coarse.width, ch = coarse.height;
	var fw = fine.width, fh = fine.height;
	var cimg = coarse.image, fimg = fine.image;

	for (var y = 0; y < fh; y++) {
		for (var x = 0; x < fw; x++) {
			var idx = y * fw + x;
			if (!fine.mask[idx])
				continue;
			var cx = Math.min(cw - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
			var cy = Math.min(ch - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
			var x0 = Math.floor(cx), y0 = Math.floor(cy);
			var x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
			var ax = cx - x0, ay = cy - y0;
			var i00 = (y0 * cw + x0) * 4, i10 = (y0 * cw + x1) * 4;
			var i01 = (y1 * cw + x0) * 4, i11 = (y1 * cw + x1) * 4;
			for (var c = 0; c < 4; c++) {
				fimg[idx * 4 + c] = (cimg[i00 + c] * (1 - ax) + cimg[i10 + c] * ax) * (1 - ay)
					+ (cimg[i01 + c] * (1 - ax) + cimg[i11 + c] * ax) * ay;
			}
		}
	}
}

function upsample_nnf(coarse, fine) {
	var cw = coarse.width, ch = coarse.height;
	var fw = fine.width, fh = fine.height;
	var nnf = new Int32Array(fw * fh).fill(-1);

	for (var t = 0; t < fine.targets.length; t++) {
		var idx = fine.targets[t];
		var x = idx % fw, y = (idx - x) / fw;
		var cx = Math.min(cw - 1, x >> 1), cy = Math.min(ch - 1, y >> 1);
		var cm = coarse.nnf[cy * cw + cx];
		var candidate = -1;
		if (cm >= 0) {
			var mx = cm % cw, my = (cm - mx) / cw;
			var sx = mx * 2 + (x - cx * 2), sy = my * 2 + (y - cy * 2);
			if (sx >= 0 && sy >= 0 && sx < fw && sy < fh && fine.valid[sy * fw + sx])
				candidate = sy * fw + sx;
		}
		nnf[idx] = candidate >= 0 ? candidate : random_source(fine);
	}
	return nnf;
}

/**
 * sum of squared differences between patch around target (tx,ty) and source (sx,sy),
 * normalised by compared pixel count. Source patch is always fully inside image.
 * Stops early when partial result exceeds limit.
 */
function patch_distance(level, tx, ty, sx, sy, r, limit) {
	var w = level.width, h = level.height;
	var image = level.image;
	var sum = 0;
	var count = 0;
	var y0 = Math.max(-r, -ty), y1 = Math.min(r, h - 1 - ty);
	var x0 = Math.max(-r, -tx), x1 = Math.min(r, w - 1 - tx);
	var max_count = (y1 - y0 + 1) * (x1 - x0 + 1);
	var abs_limit = limit * max_count;

	for (var dy = y0; dy <= y1; dy++) {
		var ti = ((ty + dy) * w + tx + x0) * 4;
		var si = ((sy + dy) * w + sx + x0) * 4;
		for (var dx = x0; dx <= x1; dx++) {
			var d0 = image[ti] - image[si];
			var d1 = image[ti + 1] - image[si + 1];
			var d2 = image[ti + 2] - image[si + 2];
			var d3 = image[ti + 3] - image[si + 3];
			sum += d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
			ti += 4;
			si += 4;
		}
		count += x1 - x0 + 1;
		if (sum > abs_limit)
			return Infinity;
	}
	return sum / count;
}

function compute_distances(level, distances, r) {
	var w = level.width;
	for (var t = 0; t < level.targets.length; t++) {
		var idx = level.targets[t];
		var m = level.nnf[idx];
		var x = idx % w, y = (idx - x) / w;
		var mx = m % w, my = (m - mx) / w;
		distances[idx] = patch_distance(level, x, y, mx, my, r, Infinity);
	}
}

/**
 * one PatchMatch pass: propagation from scan order neighbours + random search
 */
function patch_match(level, distances, r, pass) {
	var w = level.width, h = level.height;
	var nnf = level.nnf;
	var valid = level.valid;
	var targets = level.targets;
	var reverse = pass % 2 == 1;
	var step = reverse ? 1 : -1; //neighbour offset to look at
	var max_radius = Math.max(w, h);

	var try_candidate = function (idx, x, y, sx, sy) {
		if (sx < 0 || sy < 0 || sx >= w || sy >= h)
			return;
		var s = sy * w + sx;
		if (!valid[s] || s == nnf[idx])
			return;
		var d = patch_distance(level, x, y, sx, sy, r, distances[idx]);
		if (d < distances[idx]) {
			distances[idx] = d;
			nnf[idx] = s;
		}
	};

	var count = targets.length;
	for (var n = 0; n < count; n++) {
		var idx = targets[reverse ? count - 1 - n : n];
		var x = idx % w, y = (idx - x) / w;

		//propagation: neighbour's match shifted by one pixel
		var nx = x + step;
		if (nx >= 0 && nx < w) {
			var nm = nnf[y * w + nx];
			if (nm >= 0) {
				var mx = nm % w;
				try_candidate(idx, x, y, mx - step, (nm - mx) / w);
			}
		}
		var ny = y + step;
		if (ny >= 0 && ny < h) {
			var nm = nnf[ny * w + x];
			if (nm >= 0) {
				var mx = nm % w;
				try_candidate(idx, x, y, mx, (nm - mx) / w - step);
			}
		}

		//random search around current best, shrinking radius
		var best = nnf[idx];
		var bx = best % w, by = (best - bx) / w;
		for (var radius = max_radius; radius >= 1; radius = radius >> 1) {
			var sx = bx + Math.round((Math.random() * 2 - 1) * radius);
			var sy = by + Math.round((Math.random() * 2 - 1) * radius);
			try_candidate(idx, x, y, sx, sy);
		}

		//also one fully random candidate, helps escape bad regions
		var rs = random_source(level);
		var rx = rs % w;
		try_candidate(idx, x, y, rx, (rs - rx) / w);
	}
}

/**
 * every hole pixel becomes weighted average of what overlapping matched patches say about it
 *
 * @returns {number} mean absolute change of hole pixels
 */
function vote(level, distances, r) {
	var w = level.width, h = level.height;
	var image = level.image;
	var mask = level.mask;
	var nnf = level.nnf;
	var targets = level.targets;

	//adaptive weight scale: median patch distance
	var sample = new Float32Array(targets.length);
	var sample_count = 0;
	for (var t = 0; t < targets.length; t++) {
		var d = distances[targets[t]];
		if (isFinite(d))
			sample[sample_count++] = d;
	}
	sample = sample.subarray(0, sample_count).sort();
	var sigma2 = (sample_count > 0 ? sample[sample_count >> 1] : 1) + 1;

	var acc = new Float32Array(w * h * 4);
	var weights = new Float32Array(w * h);

	for (var t = 0; t < targets.length; t++) {
		var idx = targets[t];
		var m = nnf[idx];
		var x = idx % w, y = (idx - x) / w;
		var mx = m % w, my = (m - mx) / w;
		var d = distances[idx];
		var weight = isFinite(d) ? Math.exp(-d / (2 * sigma2)) : 0;
		if (weight < 1e-6)
			weight = 1e-6;

		var y0 = Math.max(-r, -y), y1 = Math.min(r, h - 1 - y);
		var x0 = Math.max(-r, -x), x1 = Math.min(r, w - 1 - x);
		for (var dy = y0; dy <= y1; dy++) {
			for (var dx = x0; dx <= x1; dx++) {
				var pi = (y + dy) * w + x + dx;
				if (!mask[pi])
					continue;
				var si = ((my + dy) * w + mx + dx) * 4;
				acc[pi * 4] += image[si] * weight;
				acc[pi * 4 + 1] += image[si + 1] * weight;
				acc[pi * 4 + 2] += image[si + 2] * weight;
				acc[pi * 4 + 3] += image[si + 3] * weight;
				weights[pi] += weight;
			}
		}
	}

	var change = 0;
	var changed = 0;
	for (var i = 0; i < w * h; i++) {
		if (!mask[i] || weights[i] == 0)
			continue;
		var inv = 1 / weights[i];
		for (var c = 0; c < 4; c++) {
			var v = acc[i * 4 + c] * inv;
			change += Math.abs(v - image[i * 4 + c]);
			image[i * 4 + c] = v;
		}
		changed++;
	}
	return changed > 0 ? change / (changed * 4) : 0;
}
