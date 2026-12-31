/*
 * Compare preview: other image (e.g. encoded result) shown over canvas, right from split line. View only, state is
 * app.Layers.compare_preview, see Base_layers_class.set_compare_preview().
 */

import config from "./../config.js";
import zoom_view from "./zoom-view.js";

/**
 * draws compare preview over rendered document
 *
 * @param {CanvasRenderingContext2D} ctx document coordinates
 * @param {object} data {image, x, y, split (0-1), label_left, label_right, show_original}
 */
export function render_compare_preview(ctx, data) {
	var width = config.WIDTH;
	var height = config.HEIGHT;
	var split = Math.min(1, Math.max(0, data.split));
	var split_x = Math.round(width * split);
	var px = 1 / config.ZOOM; //one screen pixel in image coordinates

	//visible part of image, in image coordinates
	var view_top = Math.max(0, zoom_view.to_document(0, 0).y);
	var view_bottom = Math.min(height, zoom_view.to_document(0, ctx.canvas.height).y);

	ctx.save();
	ctx.globalAlpha = 1;
	ctx.globalCompositeOperation = 'source-over';
	ctx.filter = 'none';
	ctx.font = (12 * px) + 'px Arial';
	ctx.textBaseline = 'middle';

	if (data.show_original == true) {
		//only original, without split line
		var view_left = Math.max(0, zoom_view.to_document(0, 0).x);
		render_label(ctx, data.label_left, view_left + 8 * px, view_top, false);
		ctx.restore();
		return;
	}

	//result on right side
	if (data.image != null) {
		ctx.save();
		ctx.beginPath();
		ctx.rect(split_x, 0, width - split_x, height);
		ctx.clip();
		ctx.clearRect(split_x, 0, width - split_x, height);
		//show real pixels when zoomed in
		ctx.imageSmoothingEnabled = config.ZOOM < 1;
		ctx.drawImage(data.image, data.x || 0, data.y || 0);
		ctx.restore();
	}

	//split line
	ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
	ctx.fillRect(split_x - 2 * px, 0, 4 * px, height);
	ctx.fillStyle = '#ffffff';
	ctx.fillRect(split_x - 1 * px, 0, 2 * px, height);

	//handle in the middle of visible part
	var handle_y = (view_top + view_bottom) / 2;
	ctx.beginPath();
	ctx.arc(split_x, handle_y, 14 * px, 0, Math.PI * 2);
	ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
	ctx.fill();
	ctx.lineWidth = 2 * px;
	ctx.strokeStyle = '#ffffff';
	ctx.stroke();
	//arrows
	ctx.fillStyle = '#ffffff';
	for (var direction of [-1, 1]) {
		ctx.beginPath();
		ctx.moveTo(split_x + direction * 9 * px, handle_y);
		ctx.lineTo(split_x + direction * 3 * px, handle_y - 5 * px);
		ctx.lineTo(split_x + direction * 3 * px, handle_y + 5 * px);
		ctx.closePath();
		ctx.fill();
	}

	//labels, only with result: without it both sides are original
	if (data.image != null) {
		render_label(ctx, data.label_left, split_x - 8 * px, view_top, true);
		render_label(ctx, data.label_right, split_x + 8 * px, view_top, false);
	}

	ctx.restore();
}

function render_label(ctx, text, x, view_top, right_align) {
	if (text == undefined || text == '')
		return;
	var px = 1 / config.ZOOM;
	var box_width = ctx.measureText(text).width + 12 * px;
	var box_height = 20 * px;
	var box_x = right_align ? x - box_width : x;
	var box_y = view_top + 8 * px;

	ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
	ctx.fillRect(box_x, box_y, box_width, box_height);
	ctx.fillStyle = '#ffffff';
	ctx.fillText(text, box_x + 6 * px, box_y + box_height / 2);
}
