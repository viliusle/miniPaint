import config from './../config.js';
import Base_tools_class from './../core/base-tools.js';
import Base_layers_class from './../core/base-layers.js';
import Base_selection_mask_class from './../core/base-selection-mask.js';
import Helper_class from './../libs/helpers.js';
import Selection_class from './selection.js';
import * as Mask from './../libs/selection-mask.js';

const CLOSE_DISTANCE = 8; //screen px, click near first point closes polygon
const CLOSE_DISTANCE_TOUCH = 20;

/**
 * Lasso selection tool.
 * Freehand: drag to draw outline, release to select.
 * Polygonal: click to add points; double click, Enter or click on first point closes. Backspace removes
 * last point, Escape cancels.
 * Mode: tool attribute, or Shift (add), Alt (subtract), Shift+Alt (intersect) on first point.
 * Drag inside of selection (replace mode, before first point) moves its outline, Shift keeps direction.
 */
class Lasso_class extends Base_tools_class {

	constructor(ctx) {
		super();
		this.Base_layers = new Base_layers_class();
		this.Selection = new Base_selection_mask_class();
		this.Selection_tool = new Selection_class(ctx, this.Base_layers.ctx_overlay);
		this.Helper = new Helper_class();
		this.ctx = ctx;
		this.name = 'lasso';
		this.points = null; //document coordinates
		this.cursor = null; //polygonal: current mouse position
		this.mode = null;
		this.dragging = false;
		this.moving = null; //{event, point}: outline of selection is dragged
	}

	load() {
		document.addEventListener('mousedown', (event) => this.dragStart(event));
		document.addEventListener('mousemove', (event) => this.dragMove(event));
		document.addEventListener('mouseup', (event) => this.dragEnd(event));
		document.addEventListener('touchstart', (event) => this.dragStart(event));
		document.addEventListener('touchmove', (event) => this.dragMove(event));
		document.addEventListener('touchend', (event) => this.dragEnd(event));
		document.addEventListener('dblclick', (event) => {
			if (config.TOOL.name == this.name && this.is_polygonal() && this.points) {
				this.finish();
			}
		});

		document.addEventListener('keydown', (e) => {
			if (config.TOOL.name != this.name || this.Helper.is_input(e.target))
				return;
			if (e.key == 'Escape') {
				//cancel outline, or deselect
				if (this.moving) {
					this.moving = null;
					this.Selection.cancel_move();
				}
				else if (this.points) {
					this.cancel();
				}
				else {
					this.Selection_tool.clear_selection();
				}
			}
			else if (e.key == 'Enter' && this.points) {
				e.preventDefault();
				this.finish();
			}
			else if (e.key == 'Backspace' && !e.altKey && this.points && this.is_polygonal()) {
				e.preventDefault();
				this.points.pop();
				if (this.points.length == 0) {
					this.cancel();
				}
				else {
					this.update_preview();
				}
			}
			else if (e.key == 'Delete' && !e.altKey) {
				this.Selection_tool.delete_selection();
			}
		}, false);
	}

	is_polygonal() {
		var type = this.getParams().type;
		return (type && type.value ? type.value : type) == 'Polygonal';
	}

	dragStart(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousedown(event);
	}

	dragMove(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mousemove(event);
	}

	dragEnd(event) {
		if (config.TOOL.name != this.name)
			return;
		this.mouseup(event);
	}

	mousedown(e) {
		var mouse = this.get_mouse_info(e);
		if (mouse.click_valid == false)
			return;
		var point = { x: Math.round(mouse.x), y: Math.round(mouse.y) }; //pixel corners: straight edges stay sharp

		if (this.points == null && this.is_move_event(e) && this.Selection.begin_move(mouse)) {
			//click without drag: as if outline was not there
			this.moving = { event: { shiftKey: e.shiftKey, altKey: e.altKey }, point: point };
			return;
		}

		if (this.is_polygonal()) {
			if (this.points == null) {
				this.start(e, point);
			}
			else if (this.is_near_first(point)) {
				this.finish();
			}
			else {
				var last = this.points[this.points.length - 1];
				if (last.x != point.x || last.y != point.y) {
					this.points.push(point);
				}
				this.update_preview();
			}
			return;
		}

		this.start(e, point);
		this.dragging = true;
	}

	start(e, point) {
		var params = this.getParams();
		this.mode = this.Selection.get_event_mode(e, params.mode ? params.mode.value : null);
		this.points = [point];
		this.cursor = null;
	}

	/**
	 * true if dragging from mouse position would move selection outline (no keys changing mode)
	 */
	is_move_event(e) {
		var params = this.getParams();
		return this.Selection.get_event_mode(e, params.mode ? params.mode.value : null) == Mask.MODE_REPLACE;
	}

	mousemove(e) {
		var mouse = this.get_mouse_info(e);
		if (this.moving) {
			this.Selection.update_move(mouse, e.shiftKey);
			return;
		}
		if (this.points == null) {
			if (mouse.valid && mouse.is_drag == false) {
				this.Selection.update_cursor(this.is_move_event(e) ? mouse : null);
			}
			return;
		}
		var point = { x: Math.round(mouse.x), y: Math.round(mouse.y) }; //pixel corners: straight edges stay sharp

		if (this.is_polygonal()) {
			this.cursor = point;
			this.update_preview();
			return;
		}
		if (this.dragging == false || mouse.is_drag == false)
			return;
		var last = this.points[this.points.length - 1];
		if (Math.hypot(last.x - point.x, last.y - point.y) * config.ZOOM >= 1) {
			this.points.push(point);
			this.update_preview();
		}
	}

	mouseup(e) {
		if (this.moving) {
			var moving = this.moving;
			this.moving = null;
			if (this.Selection.end_move() == false) {
				//click
				if (this.is_polygonal()) {
					this.start(moving.event, moving.point);
				}
				else {
					this.Selection_tool.clear_selection();
				}
			}
			return;
		}
		if (this.dragging == false)
			return;
		this.dragging = false;
		this.finish();
	}

	is_near_first(point) {
		var first = this.points[0];
		return this.points.length > 2
			&& Math.hypot(first.x - point.x, first.y - point.y) * config.ZOOM <= (config.mouse.is_touch ? CLOSE_DISTANCE_TOUCH : CLOSE_DISTANCE);
	}

	get_path(points, closed) {
		var path = new Path2D();
		path.moveTo(points[0].x, points[0].y);
		for (var i = 1; i < points.length; i++) {
			path.lineTo(points[i].x, points[i].y);
		}
		if (closed) {
			path.closePath();
		}
		return path;
	}

	update_preview() {
		var points = this.points;
		if (this.cursor && this.is_polygonal()) {
			points = points.concat(this.cursor);
		}
		this.Selection.set_preview(this.get_path(points, !this.is_polygonal()), this.mode);
	}

	cancel() {
		this.points = null;
		this.cursor = null;
		this.dragging = false;
		this.Selection.set_preview(null);
	}

	/**
	 * closes outline and changes selection
	 */
	finish() {
		var points = this.points;
		var mode = this.mode;
		this.cancel();
		if (points == null)
			return;

		if (points.length < 3) {
			//click without outline removes selection
			if (mode == Mask.MODE_REPLACE && points.length == 1) {
				this.Selection_tool.clear_selection();
			}
			return;
		}
		var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
		for (var point of points) {
			left = Math.min(left, point.x);
			top = Math.min(top, point.y);
			right = Math.max(right, point.x);
			bottom = Math.max(bottom, point.y);
		}
		var bounds = { x: left, y: top, width: right - left, height: bottom - top };
		var params = this.getParams();
		this.Selection.select_path(this.get_path(points, true), bounds, mode, params.anti_aliasing !== false);
	}

	render(ctx, layer) {
		//nothing
	}

	on_leave() {
		if (this.moving) {
			this.moving = null;
			this.Selection.cancel_move();
		}
		this.cancel();
		return [];
	}

}

export default Lasso_class;
