/**
 * Default keyboard shortcuts, command => list of keys. First key is shown in menu and tooltips.
 * User changes are saved in browser, see core/base-shortcuts.js.
 *
 * Commands: target of menu item (config-menu.js), "tool/<name>" (config.TOOLS) or command from base-shortcuts.js.
 * Keys follow Photoshop. Modifiers are always in this order: Ctrl+Alt+Shift+Key, Ctrl is also Cmd on Mac.
 */
const shortcutsDefinition = {
	//tools
	'tool/select': ['V'],
	'tool/selection': ['M'],
	'tool/lasso': ['L'],
	'tool/magic_wand': ['W'],
	'tool/object_select': ['Shift+W'],
	'tool/brush': ['B'],
	'tool/pencil': ['Shift+B'],
	'tool/pick_color': ['I'],
	'tool/erase': ['E'],
	'tool/magic_erase': ['Shift+E'],
	'tool/gradient': ['G'],
	'tool/fill': ['Shift+G'],
	'tool/shape': ['U'],
	'tool/pen': ['P'],
	'tool/text': ['T'],
	'tool/clone': ['S'],
	'tool/heal': ['J'],
	'tool/remove': ['Shift+J'],
	'tool/crop': ['C'],
	'tool/dodge_burn': ['O'],
	'tool/size_down': ['['],
	'tool/size_up': [']'],
	'tool/hardness_down': ['Shift+['],
	'tool/hardness_up': ['Shift+]'],
	'tool/default_color': ['D'],

	//file
	'file/new.new': ['Ctrl+Alt+N', 'Ctrl+N'],
	'file/open.open_file': ['Ctrl+O'],
	'file/save.save_file': ['Ctrl+S'],
	'file/save.save': ['Ctrl+Shift+S', 'Shift+S'],
	'file/save.export': ['Ctrl+Alt+Shift+S'],
	'file/print.print': ['Ctrl+P'],
	'file/quicksave.quicksave': ['F9'],
	'file/quickload.quickload': ['F10'],

	//edit
	'edit/undo.undo': ['Ctrl+Z', 'Ctrl+Alt+Z'],
	'edit/redo.redo': ['Ctrl+Shift+Z', 'Ctrl+Y'],
	'edit/copy.cut': ['Ctrl+X'],
	'edit/copy.copy_to_clipboard': ['Ctrl+C'],
	'edit/fill.fill': ['Alt+Delete', 'Alt+Backspace'],

	//select
	'edit/selection.select_all': ['Ctrl+A'],
	'edit/selection.deselect': ['Ctrl+D'],
	'edit/selection.reselect': ['Ctrl+Shift+D'],
	'edit/selection.invert': ['Ctrl+Shift+I'],
	'edit/selection.feather': ['Shift+F6'],
	'edit/selection.quick_mask': ['Q'],
	'edit/selection.path_to_selection(replace)': ['Ctrl+Enter'],

	//view
	'view/zoom.in': ['Ctrl+='],
	'view/zoom.out': ['Ctrl+-'],
	'view/zoom.original': ['Ctrl+1'],
	'view/zoom.auto': ['Ctrl+0'],
	'view/grid.grid': ['Ctrl+\''],
	'view/guides.toggle': ['Ctrl+;'],
	'view/ruler.ruler': ['Ctrl+R'],
	'view/full_screen.fs': ['F'],
	'view/panels.toggle(colors)': ['F6'],
	'view/panels.toggle(layers)': ['F7'],
	'view/status_bar.status_bar': ['F8'],
	'view/panels.toggle_all': ['Tab'],

	//image
	'image/information.information': ['Ctrl+Alt+Shift+I'],
	'image/size.size': ['Ctrl+Alt+C'],
	'image/trim.trim': ['Ctrl+Alt+T'],
	'image/resize.resize': ['Ctrl+Alt+I', 'R'],
	'image/rotate.left': ['Ctrl+Alt+['],
	'image/rotate.right': ['Ctrl+Alt+]'],
	'image/transform.transform': ['Alt+T', 'Ctrl+T'],
	'image/adjust.levels': ['Ctrl+L'],
	'image/adjust.curves': ['Ctrl+M'],
	'image/auto_adjust.auto_adjust': ['Ctrl+Shift+L'],
	'image/auto_adjust.auto_contrast': ['Ctrl+Alt+Shift+L'],

	//layer
	'layer/new.new': ['N', 'Ctrl+Alt+Shift+N'],
	'layer/duplicate.via_copy': ['Ctrl+J'],
	'layer/duplicate.via_cut': ['Ctrl+Shift+J'],
	'layer/visibility.toggle': ['Ctrl+,'],
	'layer/move.up': ['Ctrl+]'],
	'layer/move.down': ['Ctrl+['],
	'layer/move.top': ['Ctrl+Shift+]'],
	'layer/move.bottom': ['Ctrl+Shift+['],
	'layer/adjustment.hue_saturation': ['Ctrl+U'],
	'layer/adjustment.color_balance': ['Ctrl+B'],
	'layer/clip.clip': ['Ctrl+Alt+G'],
	'layer/group.group': ['Ctrl+G'],
	'layer/group.ungroup': ['Ctrl+Shift+G'],
	'layer/mask.edit': ['\\'],
	'layer/merge.merge': ['Ctrl+E'],
	'layer/flatten.flatten': ['Ctrl+Shift+E'],

	//effects
	'effects/common/invert.invert': ['Ctrl+I'],
	'effects/black_and_white.black_and_white': ['Ctrl+Alt+Shift+B'],

	//tools menu, help
	'tools/search.search': ['F3', 'Ctrl+F'],
	'tools/settings.settings': ['Ctrl+K'],
	'help/shortcuts.shortcuts': ['Ctrl+Alt+Shift+K'],
};

/**
 * Keys that can not be changed: their meaning depends on active tool, or browser handles them. Only shown to user.
 */
const fixedShortcuts = {
	'edit/selection.delete': 'Del',
	'edit/paste.paste': 'Ctrl+V',
};

export { fixedShortcuts };
export default shortcutsDefinition;
