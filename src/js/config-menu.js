const menuDefinition = [
	{
		name: 'File',
		children: [
			{
				name: 'New',
				target: 'file/new.new'
			},
			{
				divider: true
			},
			{
				name: 'Open',
				children: [
					{
						name: 'Open File',
						ellipsis: true,
						target: 'file/open.open_file'
					},
					{
						name: 'Open Directory',
						ellipsis: true,
						target: 'file/open.open_dir'
					},
					{
						name: 'Open from Webcam',
						target: 'file/open.open_webcam'
					},
					{
						name: 'Open URL',
						ellipsis: true,
						target: 'file/open.open_url'
					},
					{
						name: 'Open data URL',
						ellipsis: true,
						target: 'file/open.open_data_url'
					}
				]
			},
			{
				name: 'Search Images',
				ellipsis: true,
				target: 'file/open.search'
			},
			{
				divider: true
			},
			{
				name: 'Save',
				target: 'file/save.save_file'
			},
			{
				name: 'Export',
				ellipsis: true,
				target: 'file/save.export'
			},
			{
				name: 'Save as',
				ellipsis: true,
				target: 'file/save.save'
			},
			{
				name: 'Save As Data URL',
				ellipsis: true,
				target: 'file/save.save_data_url'
			},
			{
				name: 'Print',
				ellipsis: true,
				target: 'file/print.print'
			},
			{
				name: 'Batch Process',
				ellipsis: true,
				target: 'file/batch.batch'
			},
			{
				divider: true
			},
			{
				name: 'Quick Save',
				target: 'file/quicksave.quicksave'
			},
			{
				name: 'Quick Load',
				target: 'file/quickload.quickload'
			},
			{
				name: 'Recover Unsaved Work',
				target: 'file/recover.recover'
			}
		]
	},
	{
		name: 'Edit',
		children: [
			{
				name: 'Undo',
				target: 'edit/undo.undo'
			},
			{
				name: 'Redo',
				target: 'edit/redo.redo'
			},
			{
				divider: true
			},
			{
				name: 'Delete Selection',
				target: 'edit/selection.delete'
			},
			{
				name: 'Cut',
				target: 'edit/copy.cut'
			},
			{
				name: 'Copy to clipboard',
				target: 'edit/copy.copy_to_clipboard'
			},
			{
				name: 'Paste',
				target: 'edit/paste.paste'
			},
			{
				divider: true
			},
			{
				name: 'Fill with Color',
				target: 'edit/fill.fill'
			}
		]
	},
	{
		name: 'Select',
		children: [
			{
				name: 'Select All',
				target: 'edit/selection.select_all'
			},
			{
				name: 'Deselect',
				target: 'edit/selection.deselect'
			},
			{
				name: 'Reselect',
				target: 'edit/selection.reselect'
			},
			{
				name: 'Invert Selection',
				target: 'edit/selection.invert'
			},
			{
				divider: true
			},
			{
				name: 'Subject',
				target: 'image/remove_background.select_subject'
			},
			{
				name: 'Color Range',
				ellipsis: true,
				target: 'edit/selection.color_range'
			},
			{
				name: 'Path to Selection',
				children: [
					{
						name: 'New Selection',
						target: 'edit/selection.path_to_selection',
						parameter: 'replace'
					},
					{
						name: 'Add to Selection',
						target: 'edit/selection.path_to_selection',
						parameter: 'add'
					},
					{
						name: 'Subtract from Selection',
						target: 'edit/selection.path_to_selection',
						parameter: 'subtract'
					},
					{
						name: 'Intersect with Selection',
						target: 'edit/selection.path_to_selection',
						parameter: 'intersect'
					}
				]
			},
			{
				name: 'Modify',
				children: [
					{
						name: 'Border',
						ellipsis: true,
						target: 'edit/selection.border'
					},
					{
						name: 'Smooth',
						ellipsis: true,
						target: 'edit/selection.smooth'
					},
					{
						name: 'Feather',
						ellipsis: true,
						target: 'edit/selection.feather'
					},
					{
						name: 'Expand',
						ellipsis: true,
						target: 'edit/selection.expand'
					},
					{
						name: 'Contract',
						ellipsis: true,
						target: 'edit/selection.contract'
					}
				]
			},
			{
				divider: true
			},
			{
				name: 'Quick Mask',
				target: 'edit/selection.quick_mask'
			}
		]
	},
	{
		name: 'View',
		children: [
			{
				name: 'Zoom',
				children: [
					{
						name: 'Zoom in',
						target: 'view/zoom.in'
					},
					{
						name: 'Zoom out',
						target: 'view/zoom.out'
					},
					{
						divider: true
					},
					{
						name: 'Original size',
						target: 'view/zoom.original'
					},
					{
						name: 'Fit window',
						target: 'view/zoom.auto'
					}
				]
			},
			{
				name: 'Grid',
				children: [
					{
						name: 'Show / Hide',
						target: 'view/grid.grid'
					},
					{
						name: 'Settings',
						ellipsis: true,
						target: 'view/grid.settings'
					}
				]
			},
			{
				name: 'Guides',
				children: [
					{
						name: 'Show / Hide',
						target: 'view/guides.toggle'
					},
					{
						name: 'Insert',
						ellipsis: true,
						target: 'view/guides.insert'
					},
					{
						name: 'Update',
						target: 'view/guides.update'
					},
					{
						name: 'Remove all',
						target: 'view/guides.remove'
					}
				]
			},
			{
				name: 'Ruler',
				target: 'view/ruler.ruler',
				checkable: true
			},
			{
				name: 'Status Bar',
				target: 'view/status_bar.status_bar',
				checkable: true
			},
			{
				divider: true
			},
			{
				name: 'Panels',
				children: [
					{
						name: 'Preview',
						target: 'view/panels.toggle',
						parameter: 'preview',
						checkable: true
					},
					{
						name: 'Colors',
						target: 'view/panels.toggle',
						parameter: 'colors',
						checkable: true
					},
					{
						name: 'History',
						target: 'view/panels.toggle',
						parameter: 'history',
						checkable: true
					},
					{
						name: 'Layers',
						target: 'view/panels.toggle',
						parameter: 'layers',
						checkable: true
					},
					{
						name: 'Actions',
						target: 'view/panels.toggle',
						parameter: 'actions',
						checkable: true
					},
					{
						divider: true
					},
					{
						name: 'Show / Hide All Panels',
						target: 'view/panels.toggle_all'
					},
					{
						name: 'Reset Panels',
						target: 'view/panels.reset'
					}
				]
			},
			{
				name: 'Full Screen',
				target: 'view/full_screen.fs'
			}
		]
	},
	{
		name: 'Image',
		children: [
			{
				name: 'Information',
				ellipsis: true,
				target: 'image/information.information'
			},
			{
				name: 'Canvas Size',
				ellipsis: true,
				target: 'image/size.size'
			},
			{
				name: 'Trim',
				ellipsis: true,
				target: 'image/trim.trim'
			},
			{
				divider: true
			},
			{
				name: 'Resize',
				ellipsis: true,
				target: 'image/resize.resize'
			},
			{
				name: 'AI Upscale',
				ellipsis: true,
				target: 'image/upscale.upscale'
			},
			{
				name: 'Rotate',
				ellipsis: true,
				target: 'image/rotate.rotate'
			},
			{
				name: 'Free Transform',
				target: 'image/transform.transform'
			},
			{
				name: 'Skew',
				ellipsis: true,
				target: 'image/skew.skew'
			},
			{
				name: 'Flip',
				children: [
					{
						name: 'Vertical',
						target: 'image/flip.vertical'
					},
					{
						name: 'Horizontal',
						target: 'image/flip.horizontal'
					}
				]
			},
			{
				divider: true
			},
			{
				name: 'Remove Background',
				target: 'image/remove_background.remove_background'
			},
			{
				divider: true
			},
			{
				name: 'Levels',
				ellipsis: true,
				target: 'image/adjust.levels'
			},
			{
				name: 'Curves',
				ellipsis: true,
				target: 'image/adjust.curves'
			},
			{
				name: 'Vibrance',
				ellipsis: true,
				target: 'image/vibrance.vibrance'
			},
			{
				name: 'Auto Adjust Colors',
				target: 'image/auto_adjust.auto_adjust'
			},
			{
				name: 'Auto Contrast',
				target: 'image/auto_adjust.auto_contrast'
			},
			{
				name: 'Decrease Color Depth',
				ellipsis: true,
				target: 'image/decrease_colors.decrease_colors'
			},
			{
				name: 'Color Palette',
				ellipsis: true,
				target: 'image/palette.palette'
			},
			{
				divider: true
			},
			{
				name: 'Histogram',
				ellipsis: true,
				target: 'image/histogram.histogram'
			}
		]
	},
	{
		name: 'Layer',
		children: [
			{
				name: 'New',
				target: 'layer/new.new'
			},
			{
				name: 'New from Selection',
				target: 'layer/new.new_selection'
			},
			{
				divider: true
			},
			{
				name: 'Duplicate',
				target: 'layer/duplicate.duplicate'
			},
			{
				name: 'Layer via Copy',
				target: 'layer/duplicate.via_copy'
			},
			{
				name: 'Layer via Cut',
				target: 'layer/duplicate.via_cut'
			},
			{
				name: 'Show / Hide',
				target: 'layer/visibility.toggle'
			},
			{
				name: 'Lock / Unlock',
				target: 'layer/lock.toggle'
			},
			{
				name: 'Delete',
				target: 'layer/delete.delete'
			},
			{
				name: 'Convert to Raster',
				target: 'layer/raster.raster'
			},
			{
				divider: true
			},
			{
				name: 'Move',
				children: [
					{
						name: 'Up',
						target: 'layer/move.up'
					},
					{
						name: 'Down',
						target: 'layer/move.down'
					},
					{
						name: 'To Top',
						target: 'layer/move.top'
					},
					{
						name: 'To Bottom',
						target: 'layer/move.bottom'
					}
				]
			},
			{
				name: 'Align',
				children: [
					{
						name: 'Left Edges',
						target: 'layer/align.left'
					},
					{
						name: 'Horizontal Centers',
						target: 'layer/align.center'
					},
					{
						name: 'Right Edges',
						target: 'layer/align.right'
					},
					{
						name: 'Top Edges',
						target: 'layer/align.top'
					},
					{
						name: 'Vertical Centers',
						target: 'layer/align.middle'
					},
					{
						name: 'Bottom Edges',
						target: 'layer/align.bottom'
					}
				]
			},
			{
				name: 'Distribute',
				children: [
					{
						name: 'Left Edges',
						target: 'layer/align.distribute_left'
					},
					{
						name: 'Horizontal Centers',
						target: 'layer/align.distribute_center'
					},
					{
						name: 'Right Edges',
						target: 'layer/align.distribute_right'
					},
					{
						name: 'Top Edges',
						target: 'layer/align.distribute_top'
					},
					{
						name: 'Vertical Centers',
						target: 'layer/align.distribute_middle'
					},
					{
						name: 'Bottom Edges',
						target: 'layer/align.distribute_bottom'
					},
					{
						name: 'Horizontal Spacing',
						target: 'layer/align.distribute_horizontal'
					},
					{
						name: 'Vertical Spacing',
						target: 'layer/align.distribute_vertical'
					}
				]
			},
			{
				name: 'Composition',
				ellipsis: true,
				target: 'layer/composition.composition'
			},
			{
				name: 'Clip to layer below',
				target: 'layer/clip.clip'
			},
			{
				name: 'Rename',
				ellipsis: true,
				target: 'layer/rename.rename'
			},
			{
				name: 'Clear',
				target: 'layer/clear.clear'
			},
			{
				divider: true
			},
			{
				name: 'Adjustment Layer',
				children: [
					{
						name: 'Brightness / Contrast',
						ellipsis: true,
						target: 'layer/adjustment.brightness_contrast'
					},
					{
						name: 'Levels',
						ellipsis: true,
						target: 'layer/adjustment.levels'
					},
					{
						name: 'Curves',
						ellipsis: true,
						target: 'layer/adjustment.curves'
					},
					{
						name: 'Exposure',
						ellipsis: true,
						target: 'layer/adjustment.exposure'
					},
					{
						divider: true
					},
					{
						name: 'Vibrance',
						ellipsis: true,
						target: 'layer/adjustment.vibrance'
					},
					{
						name: 'Hue / Saturation',
						ellipsis: true,
						target: 'layer/adjustment.hue_saturation'
					},
					{
						name: 'Color Balance',
						ellipsis: true,
						target: 'layer/adjustment.color_balance'
					},
					{
						name: 'Black and White',
						ellipsis: true,
						target: 'layer/adjustment.black_white'
					},
					{
						name: 'Channel Mixer',
						ellipsis: true,
						target: 'layer/adjustment.channel_mixer'
					},
					{
						name: 'Selective Color',
						ellipsis: true,
						target: 'layer/adjustment.selective_color'
					},
					{
						divider: true
					},
					{
						name: 'Gradient Map',
						ellipsis: true,
						target: 'layer/adjustment.gradient_map'
					},
					{
						name: 'Color Lookup (LUT)',
						ellipsis: true,
						target: 'layer/adjustment.color_lookup'
					},
					{
						divider: true
					},
					{
						name: 'Edit Adjustment',
						ellipsis: true,
						target: 'layer/adjustment.edit'
					}
				]
			},
			{
				name: 'Layer Style',
				children: [
					{
						name: 'Drop Shadow',
						ellipsis: true,
						target: 'layer/style.drop_shadow'
					},
					{
						name: 'Inner Shadow',
						ellipsis: true,
						target: 'layer/style.inner_shadow'
					},
					{
						name: 'Outer Glow',
						ellipsis: true,
						target: 'layer/style.outer_glow'
					},
					{
						name: 'Inner Glow',
						ellipsis: true,
						target: 'layer/style.inner_glow'
					},
					{
						name: 'Bevel and Emboss',
						ellipsis: true,
						target: 'layer/style.bevel'
					},
					{
						name: 'Stroke',
						ellipsis: true,
						target: 'layer/style.stroke'
					},
					{
						name: 'Color Overlay',
						ellipsis: true,
						target: 'layer/style.color_overlay'
					},
					{
						name: 'Gradient Overlay',
						ellipsis: true,
						target: 'layer/style.gradient_overlay'
					},
					{
						divider: true
					},
					{
						name: 'Copy Layer Style',
						target: 'layer/style.copy'
					},
					{
						name: 'Paste Layer Style',
						target: 'layer/style.paste'
					},
					{
						name: 'Clear Layer Style',
						target: 'layer/style.clear'
					}
				]
			},
			{
				name: 'Group',
				children: [
					{
						name: 'New group',
						target: 'layer/group.new'
					},
					{
						name: 'Group Layer',
						target: 'layer/group.group'
					},
					{
						name: 'Ungroup',
						target: 'layer/group.ungroup'
					}
				]
			},
			{
				name: 'Mask',
				children: [
					{
						name: 'Add Mask',
						target: 'layer/mask.add'
					},
					{
						name: 'Add Mask: Hide',
						target: 'layer/mask.add_hidden'
					},
					{
						name: 'Edit Mask',
						target: 'layer/mask.edit'
					},
					{
						name: 'Disable / Enable Mask',
						target: 'layer/mask.toggle_enabled'
					},
					{
						name: 'Invert Mask',
						target: 'layer/mask.invert'
					},
					{
						name: 'Apply Mask',
						target: 'layer/mask.apply'
					},
					{
						name: 'Delete Mask',
						target: 'layer/mask.delete'
					}
				]
			},
			{
				divider: true
			},
			{
				name: 'Differences Down',
				target: 'layer/differences.differences'
			},
			{
				name: 'Merge Down',
				target: 'layer/merge.merge'
			},
			{
				name: 'Flatten Image',
				target: 'layer/flatten.flatten'
			}
		]
	},
	{
		name: 'Effects',
		children: [
			{
				name: 'Effect browser',
				ellipsis: true,
				target: 'effects/browser.browser'
			},
			{
				divider: true
			},
			{
				name: 'Blur and Sharpen',
				children: [
					{
						name: 'Gaussian Blur',
						ellipsis: true,
						target: 'effects/common/blur.blur'
					},
					{
						name: 'Lens Blur',
						ellipsis: true,
						target: 'effects/lens_blur.lens_blur'
					},
					{
						name: 'Motion Blur',
						ellipsis: true,
						target: 'effects/motion_blur.motion_blur'
					},
					{
						name: 'Zoom Blur',
						ellipsis: true,
						target: 'effects/zoom_blur.zoom_blur'
					},
					{
						name: 'Tilt Shift',
						ellipsis: true,
						target: 'effects/tilt_shift.tilt_shift'
					},
					{
						divider: true
					},
					{
						name: 'Sharpen',
						ellipsis: true,
						target: 'effects/sharpen.sharpen'
					},
					{
						name: 'Unsharp Mask',
						ellipsis: true,
						target: 'effects/unsharp_mask.unsharp_mask'
					},
				]
			},
			{
				name: 'Noise',
				children: [
					{
						name: 'Add Noise',
						ellipsis: true,
						target: 'effects/grains.grains'
					},
					{
						name: 'Denoise',
						ellipsis: true,
						target: 'effects/denoise.denoise'
					},
				]
			},
			{
				name: 'Color',
				children: [
					{
						name: 'Brightness',
						ellipsis: true,
						target: 'effects/common/brightness.brightness'
					},
					{
						name: 'Contrast',
						ellipsis: true,
						target: 'effects/common/contrast.contrast'
					},
					{
						name: 'Saturate',
						ellipsis: true,
						target: 'effects/common/saturate.saturate'
					},
					{
						name: 'Hue rotate',
						ellipsis: true,
						target: 'effects/common/hue-rotate.hue_rotate'
					},
					{
						name: 'Grayscale',
						ellipsis: true,
						target: 'effects/common/grayscale.grayscale'
					},
					{
						name: 'Sepia',
						ellipsis: true,
						target: 'effects/common/sepia.sepia'
					},
					{
						name: 'Negative',
						ellipsis: true,
						target: 'effects/common/invert.invert'
					},
					{
						divider: true
					},
					{
						name: 'Black and White',
						ellipsis: true,
						target: 'effects/black_and_white.black_and_white'
					},
					{
						name: 'Gradient Map',
						ellipsis: true,
						target: 'effects/gradient_map.gradient_map'
					},
					{
						name: 'Heatmap',
						target: 'effects/heatmap.heatmap'
					},
				]
			},
			{
				name: 'Stylize',
				children: [
					{
						name: 'Edge',
						target: 'effects/edge.edge'
					},
					{
						name: 'Emboss',
						target: 'effects/emboss.emboss'
					},
					{
						name: 'Pencil',
						target: 'effects/pencil.pencil'
					},
					{
						name: 'Blueprint',
						target: 'effects/blueprint.blueprint'
					},
					{
						name: 'Solarize',
						target: 'effects/solarize.solarize'
					},
					{
						divider: true
					},
					{
						name: 'Oil',
						ellipsis: true,
						target: 'effects/oil.oil'
					},
					{
						name: 'Swirl',
						ellipsis: true,
						target: 'effects/swirl.swirl'
					},
					{
						name: 'Mosaic',
						ellipsis: true,
						target: 'effects/mosaic.mosaic'
					},
					{
						name: 'Hexagonal Pixelate',
						ellipsis: true,
						target: 'effects/hexagonal_pixelate.hexagonal_pixelate'
					},
					{
						name: 'Dot Screen',
						ellipsis: true,
						target: 'effects/dot_screen.dot_screen'
					},
					{
						name: 'Scribble',
						ellipsis: true,
						target: 'effects/scribble.scribble'
					},
				]
			},
			{
				name: 'Photo Filters',
				children: [
					{
						name: '1977',
						target: 'effects/instagram/1977.1977'
					},
					{
						name: 'Aden',
						target: 'effects/instagram/aden.aden'
					},
					{
						name: 'Clarendon',
						target: 'effects/instagram/clarendon.clarendon'
					},
					{
						name: 'Gingham',
						target: 'effects/instagram/gingham.gingham'
					},
					{
						name: 'Inkwell',
						target: 'effects/instagram/inkwell.inkwell'
					},
					{
						name: 'Lo-fi',
						target: 'effects/instagram/lofi.lofi'
					},
					{
						name: 'Toaster',
						target: 'effects/instagram/toaster.toaster'
					},
					{
						name: 'Valencia',
						target: 'effects/instagram/valencia.valencia'
					},
					{
						name: 'X-Pro II',
						target: 'effects/instagram/xpro2.xpro2'
					},
					{
						divider: true
					},
					{
						name: 'Vintage',
						ellipsis: true,
						target: 'effects/vintage.vintage'
					},
					{
						name: 'Vignette',
						ellipsis: true,
						target: 'effects/vignette.vignette'
					},
				]
			}
		]
	},
	{
		name: 'Tools',
		children: [
			{
				name: 'Record Action',
				target: 'tools/record_action.record_action',
				checkable: true
			},
			{
				divider: true
			},
			{
				name: 'Sprites',
				target: 'tools/sprites.sprites'
			},
			{
				name: 'Extend edges',
				ellipsis: true,
				target: 'tools/content_fill.content_fill'
			},
			{
				divider: true
			},
			{
				name: 'Color to Alpha',
				ellipsis: true,
				target: 'tools/color_to_alpha.color_to_alpha'
			},
			{
				name: 'Replace Color',
				ellipsis: true,
				target: 'tools/replace_color.replace_color'
			},
			{
				name: 'External',
				children: [
					{
						name: 'TINYPNG - Compress PNG and JPEG',
						href: 'https://tinypng.com'
					},
					{
						name: 'REMOVE.BG - Remove Image Background',
						href: 'https://www.remove.bg'
					},
					{
						name: 'PNGTOSVG - Convert Image to SVG',
						href: 'https://www.pngtosvg.com'
					},
					{
						name: 'SQUOOSH - Compress and Compare Images',
						href: 'https://squoosh.app'
					},
					{
						name: 'OPENGRAPHICA - Image Editor',
						href: 'https://opengraphica.com'
					}
				]
			},
			{
				divider: true
			},
			{
				name: 'Language',
				children: [
					{
						name: 'English',
						target: 'tools/translate.translate',
						parameter: 'en',
					},
					{
						divider: true
					},
					{
						//Arabic
						name: 'عربي',
						target: 'tools/translate.translate',
						parameter: 'ar',
					},
					{
						//Chinese simplified
						name: '简体中文',
						target: 'tools/translate.translate',
						parameter: 'zh',
					},
					{
						name: 'Deutsch',
						target: 'tools/translate.translate',
						parameter: 'de',
					},
					{
						name: 'Dutch',
						target: 'tools/translate.translate',
						parameter: 'nl',
					},
					{
						name: 'English (UK)',
						target: 'tools/translate.translate',
						parameter: 'en-gb',
					},
					{
						name: 'Español',
						target: 'tools/translate.translate',
						parameter: 'es',
					},
					{
						name: 'Français',
						target: 'tools/translate.translate',
						parameter: 'fr',
					},
					{
						name: 'Greek',
						target: 'tools/translate.translate',
						parameter: 'el',
					},
					{
						name: 'Italiano',
						target: 'tools/translate.translate',
						parameter: 'it',
					},
					{
						//Japanese
						name: '日本語',
						target: 'tools/translate.translate',
						parameter: 'ja',
					},
					{
						//Korean
						name: '한국어',
						target: 'tools/translate.translate',
						parameter: 'ko',
					},
					{
						name: 'Lietuvių',
						target: 'tools/translate.translate',
						parameter: 'lt',
					},
					{
						name: 'Português',
						target: 'tools/translate.translate',
						parameter: 'pt',
					},
					{
						name: 'русский язык',
						target: 'tools/translate.translate',
						parameter: 'ru',
					},
					{
						name: 'Türkçe',
						target: 'tools/translate.translate',
						parameter: 'tr',
					}
				]
			},
			{
				name: 'Search',
				ellipsis: true,
				target: 'tools/search.search'
			},
			{
				name: 'Settings',
				ellipsis: true,
				target: 'tools/settings.settings'
			}
		]
	},
	{
		name: 'Help',
		children: [
			{
				name: 'Keyboard Shortcuts',
				ellipsis: true,
				target: 'help/shortcuts.shortcuts'
			},
			{
				name: 'Open Sample Image',
				target: 'file/open.open_sample'
			},
			{
				name: 'Report Issues',
				href: 'https://github.com/viliusle/miniPaint/issues'
			},
			{
				divider: true
			},
			{
				name: 'About',
				ellipsis: true,
				target: 'help/about.about'
			}
		]
	}
];


export default menuDefinition;