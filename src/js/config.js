//main config file

var config = {};

config.TRANSPARENCY = false;
config.TRANSPARENCY_TYPE = 'squares'; //squares, green, grey
config.LANG = 'en';
config.WIDTH = null;
config.HEIGHT = null;
config.SIZE_LOCKED = false; //true if user chose document size: opened images do not shrink canvas
config.visible_width = null;
config.visible_height = null;
config.COLOR = '#000000';
config.ALPHA = 255;
config.ZOOM = 1;
config.SNAP = true;
config.pixabay_key = '3ca2cd8af3fde33af218bea02-9021417';
config.safe_search_can_be_disabled = true;
config.google_webfonts_key = 'AIzaSyBES3AipG'+'YVYNLtS,Vk-hJ11bbhJ9sTpRbA'.replace(',', '');
config.layers = [];
config.layer = null;
config.need_render = false;
config.need_render_changed_params = false; // Set specifically when param change in top bar triggered render
config.mouse = {};
config.mouse_lock = null;
config.swatches = {
	//user can change them, see core/gui/gui-colors.js
	default: [
		'#000000', '#404040', '#808080', '#c0c0c0', '#ffffff', '#795548', '#f4c7a1',
		'#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1', '#1e88e5', '#8e24aa',
		'#ef9a9a', '#ffcc80', '#fff59d', '#a5d6a7', '#90caf9', '#ce93d8',
	],
	recent: [], //last used colors
};
config.user_fonts = {};
config.guides_enabled = true;
config.guides = [];
config.ruler_active = false;
config.enable_autoresize_by_default = true;
config.history_raw_budget = 256 * 1024 * 1024; // undo history: bytes of changed pixels kept uncompressed, older ones are compressed to PNG
config.background_tasks = 0; // effects running in workers (libs/filters/filters.js), PSD files being opened or created

// AI models hosted in other place, e.g. {background: {url: 'models/isnet.onnx', host: null}}, see libs/ai/models.js
config.ai_models = {};

//requires styles in reset.css
config.themes = [
	'dark',
	'grey',
	'light',
	'green',
];

//no-translate BEGIN
config.FONTS = [
	"Arial",
	"Courier",
	"Impact",
	"Helvetica",
	"Monospace",
	"Tahoma",
	"Times New Roman",
	"Verdana",
	"Amatic SC",
	"Arimo",
	"Codystar",
	"Creepster",
	"Indie Flower",
	"Lato",
	"Lora",
	"Merriweather",
	"Monoton",
	"Montserrat",
	"Mukta",
	"Muli",
	"Nosifer",
	"Nunito",
	"Oswald",
	"Orbitron",
	"Pacifico",
	"PT Sans",
	"PT Serif",
	"Playfair Display",
	"Poppins",
	"Raleway",
	"Roboto",
	"Rubik",
	"Special Elite",
	"Tangerine",
	"Titillium Web",
	"Ubuntu"
];
//no-translate END

//brush presets, attributes that are missing are not changed
config.BRUSH_PRESETS = {
	'Hard Round': { hardness: 100, spacing: 10, smoothing: 10, pressure: false },
	'Soft Round': { hardness: 0, spacing: 10, smoothing: 10, pressure: false },
	'Ink Pen': { hardness: 100, spacing: 10, smoothing: 40, pressure: true },
	'Soft Pen': { hardness: 30, spacing: 10, smoothing: 20, pressure: true },
	'Dotted Line': { hardness: 100, spacing: 200, smoothing: 30, pressure: false },
};
config.user_brush_presets = {}; //saved by user, see core/brush-presets.js

function get_brush_preset_names() {
	return ['Custom', ...Object.keys(config.BRUSH_PRESETS), ...Object.keys(config.user_brush_presets),
		'[Save Preset...]', '[Delete Preset...]'];
}

/**
 * attribute of shapes, see set_line_style()
 *
 * used strings:
 * "Solid", "Dashed", "Dotted"
 */
function get_line_style() {
	return { value: 'Solid', values: ['Solid', 'Dashed', 'Dotted'] };
}

config.TOOLS = [
	{
		name: 'select',
		title: 'Select object tool',
		on_update: 'on_params_update',
		on_leave: 'on_leave',
		attributes: {
			auto_select: true,
			//buttons, see Layer_align_class
			align_left: {
				value: false,
				icon: 'align-left.svg',
			},
			align_center: {
				value: false,
				icon: 'align-center.svg',
			},
			align_right: {
				value: false,
				icon: 'align-right.svg',
			},
			align_top: {
				value: false,
				icon: 'align-top.svg',
			},
			align_middle: {
				value: false,
				icon: 'align-middle.svg',
			},
			align_bottom: {
				value: false,
				icon: 'align-bottom.svg',
			},
			distribute_horizontal: {
				value: false,
				icon: 'distribute-horizontal.svg',
			},
			distribute_vertical: {
				value: false,
				icon: 'distribute-vertical.svg',
			},
		},
	},
	{
		name: 'selection',
		title: 'Rectangle and Ellipse Selection',
		attributes: {
			shape: {
				value: 'Rectangle',
				values: ['Rectangle', 'Ellipse'],
			},
			mode: {
				value: 'Replace',
				values: ['Replace', 'Add', 'Subtract', 'Intersect'],
			},
			anti_aliasing: true,
		},
		on_leave: 'on_leave',
	},
	{
		name: 'lasso',
		title: 'Lasso Selection',
		attributes: {
			type: {
				value: 'Freehand',
				values: ['Freehand', 'Polygonal'],
			},
			mode: {
				value: 'Replace',
				values: ['Replace', 'Add', 'Subtract', 'Intersect'],
			},
			anti_aliasing: true,
		},
		on_leave: 'on_leave',
	},
	{
		name: 'magic_wand',
		title: 'Magic Wand',
		attributes: {
			tolerance: {
				value: 32,
				min: 0,
				max: 255,
			},
			contiguous: true,
			sample_all_layers: false,
			anti_aliasing: true,
			mode: {
				value: 'Replace',
				values: ['Replace', 'Add', 'Subtract', 'Intersect'],
			},
		},
		on_leave: 'on_leave',
	},
	{
		name: 'brush',
		on_update: 'on_params_update',
		attributes: {
			preset: {
				value: 'Custom',
				values: get_brush_preset_names,
			},
			size: 4,
			opacity: {
				value: 100,
				min: 1,
				max: 100,
			},
			flow: {
				value: 100,
				min: 1,
				max: 100,
			},
			hardness: {
				value: 100,
				min: 0,
				max: 100,
			},
			spacing: {
				value: 10,
				min: 1,
				max: 500,
			},
			smoothing: {
				value: 10,
				min: 0,
				max: 100,
			},
			pressure: false,
			pressure_flow: false,
		},
	},
	{
		name: 'pencil',
		attributes: {
			size: 1,
			smoothing: {
				value: 0,
				min: 0,
				max: 100,
			},
			pressure: false,
		},
	},
	{
		name: 'pick_color',
		attributes: {
			global: false,
		},
	},
	{
		name: 'erase',
		on_update: 'on_params_update',
		attributes: {
			preset: {
				value: 'Custom',
				values: get_brush_preset_names,
			},
			size: 30,
			hardness: {
				value: 100,
				min: 0,
				max: 100,
			},
			spacing: {
				value: 10,
				min: 1,
				max: 500,
			},
			smoothing: {
				value: 0,
				min: 0,
				max: 100,
			},
			circle: true,
			pressure: false,
		},
	},
	{
		name: 'magic_erase',
		title: 'Magic Eraser Tool',
		attributes: {
			tolerance: {
				value: 32,
				min: 0,
				max: 255,
			},
			contiguous: true,
			anti_aliasing: true,
		},
	},
	{
		name: 'fill',
		attributes: {
			power: 5,
			anti_aliasing: false,
			contiguous: true,
		},
	},
	{
		name: 'shape', //button with menu of shapes, it is never active
		title: 'Shapes',
		attributes: {},
	},
	{
		name: 'line',
		visible: false,
		attributes: {
			size: 4,
			line_style: get_line_style(),
		},
	},
	{
		name: 'arrow',
		visible: false,
		attributes: {
			size: 4,
			line_style: get_line_style(),
		},
	},
	{
		name: 'rectangle',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
			radius: {
				value: 0,
				min: 0,
			},
			square: false,
		},
	},
	{
		name: 'ellipse',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
			circle: false,
		},
	},
	{
		name: 'media',
		title: 'Search Images',
		on_activate: 'on_activate',
		attributes: {
			size: 30,
		},
	},
	{
		name: 'triangle',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'right_triangle',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'romb',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'parallelogram',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'trapezoid',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'plus',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'pentagon',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'hexagon',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'star',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			corners: 5,
			inner_radius: 40,
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'heart',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'cylinder',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'human',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'tear',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'cog',
		visible: false,
		attributes: {
			fill_color: '#555555',
		},
	},
	{
		name: 'bezier_curve',
		visible: false,
		attributes: {
			size: 4,
			line_style: get_line_style(),
		},
	},
	{
		name: 'moon',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'callout',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'pie',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			angle: {
				value: 270,
				min: 1,
				max: 360,
			},
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
	{
		name: 'text',
		on_update: 'on_params_update',
		attributes: {
			font: {
				value: 'Arial',
				values() {
					const user_font_names = Object.keys(config.user_fonts);
					return ['', '[Add Font...]', ...Array.from(new Set([...config.FONTS, ...user_font_names].sort()))];
				}
			},
			size: 40,
			bold: {
				value: false,
				icon: `bold.svg`
			},
			italic: {
				value: false,
				icon: `italic.svg`
			},
			underline: {
				value: false,
				icon: `underline.svg`
			},
			strikethrough: {
				value: false,
				icon: `strikethrough.svg`
			},
			fill: '#008800',
			stroke: '#000000',
			stroke_size: {
				value: 0,
				min: 0,
				step: 0.1
			},
			kerning: {
				value: 0,
				min: -999,
				max: 999,
				step: 1
			},
			leading: {
				value: 0,
				min: -999,
				max: 999,
				step: 1
			}
		},
	},
	{
		name: 'gradient',
		attributes: {
			color_1: '#008000',
			color_2: '#ffffff',
			alpha: 0,
			radial: false,
			radial_power: 50,
		},
	},
	{
		name: 'clone',
		attributes: {
			size: 30,
			hardness: {
				value: 30,
				min: 0,
				max: 100,
			},
			pressure: false,
			source_layer: {
				value: 'Current',
				values: ['Current', 'Previous'],
			},
		},
	},
	{
		name: 'remove',
		title: 'Remove Tool',
		attributes: {
			size: 40,
			pressure: false,
			method: {
				value: 'AI',
				values: ['AI', 'Classic'],
			},
		},
	},
	{
		name: 'heal',
		title: 'Healing Brush Tool',
		attributes: {
			size: 30,
			pressure: false,
			source: {
				value: 'Automatic',
				values: ['Automatic', 'Sampled'],
			},
		},
	},
	{
		name: 'transform',
		title: 'Free Transform',
		on_activate: 'on_activate',
		on_update: 'on_params_update',
		on_leave: 'on_leave',
		attributes: {
			mode: {
				value: 'Free',
				values: ['Free', 'Distort', 'Perspective', 'Warp'],
			},
			//position, size and rotation of transformed box
			x: { value: 0, min: -99999, max: 99999, step: 1 },
			y: { value: 0, min: -99999, max: 99999, step: 1 },
			width: { value: 1, min: 1, max: 99999, step: 1 },
			height: { value: 1, min: 1, max: 99999, step: 1 },
			angle: { value: 0, min: -360, max: 360, step: 0.1 },
			apply: true,
			reset: true,
		},
	},
	{
		name: 'crop',
		on_update: 'on_params_update',
		on_leave: 'on_leave',
		attributes: {
			crop: true,
		},
	},
	{
		name: 'blur',
		attributes: {
			size: 30,
			hardness: {
				value: 50,
				min: 0,
				max: 100,
			},
			strength: {
				value: 1,
				min: 1,
				max: 150,
			},
			pressure: false,
		},
	},
	{
		name: 'sharpen',
		attributes: {
			size: 30,
			hardness: {
				value: 50,
				min: 0,
				max: 100,
			},
			strength: {
				value: 50,
				min: 1,
				max: 100,
			},
			pressure: false,
		},
	},
	{
		name: 'smudge',
		title: 'Smudge Tool',
		attributes: {
			size: 30,
			hardness: {
				value: 50,
				min: 0,
				max: 100,
			},
			strength: {
				value: 50,
				min: 1,
				max: 100,
			},
			pressure: false,
		},
	},
	{
		name: 'dodge_burn',
		title: 'Dodge/Burn Tool',
		attributes: {
			size: 50,
			hardness: {
				value: 0,
				min: 0,
				max: 100,
			},
			mode: {
				value: 'Dodge',
				values: ['Dodge', 'Burn'],
			},
			range: {
				value: 'Midtones',
				values: ['Shadows', 'Midtones', 'Highlights'],
			},
			exposure: {
				value: 50,
				min: 1,
				max: 100,
			},
			pressure: false,
		},
	},
	{
		name: 'desaturate',
		attributes: {
			size: 50,
			hardness: {
				value: 80,
				min: 0,
				max: 100,
			},
			pressure: false,
		},
	},
	{
		name: 'bulge_pinch',
		title: 'Bulge/Pinch Tool',
		attributes: {
			size: 80,
			mode: {
				value: 'Bulge',
				values: ['Bulge', 'Pinch'],
			},
			strength: {
				value: 50,
				min: 1,
				max: 100,
			},
			pressure: false,
		},
	},
	{
		name: 'animation',
		on_activate: 'on_activate',
		on_update: 'on_params_update',
		on_leave: 'on_leave',
		attributes: {
			play: false,
			delay: 400,
		},
	},
	{
		name: 'polygon',
		visible: false,
		attributes: {
			border_size: 4,
			line_style: get_line_style(),
			border: true,
			fill: true,
			border_color: '#555555',
			fill_color: '#aaaaaa',
		},
	},
];

//link to active tool
config.TOOL = config.TOOLS.find((tool) => tool.name == 'brush');
	
export default config;