import Line_class from './line.js';

class Arrow_class extends Line_class {

	constructor(ctx) {
		super(ctx, 'arrow');
	}

	draw_line(ctx, from_x, from_y, to_x, to_y, size) {
		super.draw_line(ctx, from_x, from_y, to_x, to_y, size);

		//head is always solid
		ctx.setLineDash([]);
		ctx.lineCap = 'round';
		var length = Math.max(15, size * 7);
		var angle = Math.atan2(to_y - from_y, to_x - from_x);
		ctx.beginPath();
		ctx.moveTo(to_x - length * Math.cos(angle - Math.PI / 6), to_y - length * Math.sin(angle - Math.PI / 6));
		ctx.lineTo(to_x, to_y);
		ctx.lineTo(to_x - length * Math.cos(angle + Math.PI / 6), to_y - length * Math.sin(angle + Math.PI / 6));
		ctx.stroke();
	}

}

export default Arrow_class;
