import Base_shape_class from './../../core/base-shape.js';

class Star_class extends Base_shape_class {

	constructor(ctx) {
		super(ctx, 'star', 1);
		this.demo_params = { corners: 5, inner_radius: 40 };
	}

	draw(ctx, x, y, width, height, params) {
		this.draw_coords(ctx, x, y, width, height, this.generate_coords(params.corners, params.inner_radius));
	}

	generate_coords(spikes, innerRadius) {
		//settings

		innerRadius = parseInt(innerRadius) / 2;
		innerRadius = Math.min(Math.max(innerRadius, 0), 100);

		spikes = parseInt(spikes);
		spikes = Math.max(spikes, 3);

		var outerRadius = 50;
		if(spikes == 5){
			outerRadius = 53;
		}

		var cx = 50;

		var cy = 50;
		if(spikes == 5){
			cy = 55;
		}

		var rot = Math.PI / 2 * 3;
		var x = cx;
		var y = cy;
		var step = Math.PI / spikes;
		var coords = [];
		coords.push([cx, cy - outerRadius]);
		for (var i = 0; i < spikes; i++) {
			x = cx + Math.cos(rot) * outerRadius;
			y = cy + Math.sin(rot) * outerRadius;
			coords.push([x, y]);
			rot += step;

			x = cx + Math.cos(rot) * innerRadius;
			y = cy + Math.sin(rot) * innerRadius;
			coords.push([x, y]);
			rot += step;
		}
		coords.push([cx, cy - outerRadius]);
		return coords;
	}

}

export default Star_class;
