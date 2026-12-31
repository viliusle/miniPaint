/**
 * Position of document on the main canvas: screen = document * scale + offset.
 *
 * Document can not be moved away from edges of canvas, and is never smaller than canvas. This is checked when position is
 * needed, not after each change, so several changes (zoom, then move) are seen as one.
 */
class Zoom_view_class {

	constructor() {
		this.ctx = null;
		this.width = 0;
		this.height = 0;
		this.scale = 1;
		this.offset_x = 0;
		this.offset_y = 0;
		this.is_checked = false;
	}

	/**
	 * @param {CanvasRenderingContext2D} ctx main canvas
	 * @param {number} width size of document
	 * @param {number} height
	 */
	set_document(ctx, width, height) {
		this.ctx = ctx;
		this.width = width;
		this.height = height;
		this.is_checked = false;
	}

	/**
	 * @returns {object} values for set_document()
	 */
	get_document() {
		return { ctx: this.ctx, width: this.width, height: this.height };
	}

	/**
	 * @returns {{scale: number, x: number, y: number}} x, y - place of top left corner of document on canvas
	 */
	get_position() {
		if (!this.is_checked) {
			const canvas = this.ctx.canvas;
			this.scale = Math.max(this.scale, Math.min(canvas.width / this.width, canvas.height / this.height));
			this.offset_x = this.limit_offset(this.offset_x, canvas.width, this.width * this.scale);
			this.offset_y = this.limit_offset(this.offset_y, canvas.height, this.height * this.scale);
			this.is_checked = true;
		}
		return { scale: this.scale, x: this.offset_x, y: this.offset_y };
	}

	/**
	 * no empty space before document, and none after it. If document is too small for both, it is at the end of canvas.
	 */
	limit_offset(offset, canvas_size, document_size) {
		return Math.max(canvas_size - document_size, Math.min(0, offset));
	}

	/**
	 * after this, drawing on ctx uses coordinates of document
	 *
	 * @param {CanvasRenderingContext2D} ctx
	 */
	apply(ctx) {
		const { scale, x, y } = this.get_position();
		ctx.transform(scale, 0, 0, scale, x, y);
	}

	/**
	 * changes scale, point of canvas (x, y) keeps showing the same place of document
	 *
	 * @param {number} x
	 * @param {number} y
	 * @param {number} ratio new scale / old scale
	 */
	zoom_at(x, y, ratio) {
		const position = this.get_position();
		this.scale = position.scale * ratio;
		this.offset_x = x + (position.x - x) * ratio;
		this.offset_y = y + (position.y - y) * ratio;
		this.is_checked = false;
	}

	/**
	 * moves point of document to top left corner of canvas
	 *
	 * @param {{x: number, y: number}} point
	 */
	scroll_to(point) {
		const { scale } = this.get_position();
		this.offset_x = -point.x * scale;
		this.offset_y = -point.y * scale;
		this.is_checked = false;
	}

	/**
	 * @param {number} x position on canvas
	 * @param {number} y
	 * @returns {{x: number, y: number}} position in document
	 */
	to_document(x, y) {
		const position = this.get_position();
		return {
			x: (x - position.x) / position.scale,
			y: (y - position.y) / position.scale,
		};
	}
}

export default new Zoom_view_class();
