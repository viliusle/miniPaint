# CLAUDE.md

miniPaint: browser-only image editor, plain ES modules + jQuery, webpack. All client-side.

## Commands

`npm run server` (dev) · `npm run build` · `npm test` (Playwright: every menu item and tool, JS errors + exact undo/redo; ~30 min) · `npm run test:changed` (only tests related to changes, `-- --dry` to see them) · `npm run lint` · `npm run licenses` (after changes of packages or copied code, `-- --write` updates `THIRD-PARTY-LICENSES.txt`; no GPL) · `npm run bench`

Run lint and tests after core/module changes. Add `SKIP`/`ALLOWED_ALERTS` only with a reason. Commit `dist/` only in releases (`version x.y.z`), and then all of it.

## Architecture

- **Registry:** core singletons on `app.js` (`app.Layers`, `app.State`, `app.Selection`...); global state in `config.js` (`config.layer` = active layer).
- **Modules/tools** are auto-loaded from `modules/` and `tools/` (`export default` class). Menu: `config-menu.js` targets `"path.method"`. Toolbar: `config.TOOLS`. Layer object documented in `core/base-layers.js`; each layer is drawn by its tool's `render(ctx, layer)`.
- **Undo:** every undoable change goes through `app.State.do_action(...)` (`actions/`, `Bundle_action`), each with a readable name (History panel).
- **Immutable:** `layer.link`, `layer.mask`, `layer.data` of adjustment layers, `layer.styles`, brush stroke arrays. Assign new objects; change pixels only with `Update_layer_image_action`. If a non-active layer's look changes another way, call `app.Layers.invalidate_render_cache()`; new image-look properties go into `render_filtered()` key and `get_layer_signature()` (`core/layers/`: drawing, filters, styles and masks of `app.Layers`).
- **Pixels to edit:** `app.Layers.get_pixel_source(layer)` (mask edit aware), check `has_pixels()`, never assume `layer.link`. Geometry of those pixels: `app.Layers.get_pixel_layer()` (masks of text/vector/group have own position). Geometry changes: `{ target: 'link' }` + `get_mask_transform_action()`, and add `app.Selection.get_transform_action()` / `get_layer_transform_action()` to the bundle.
- **Selection** (`libs/selection-mask.js`): change only via `Set_selection_mask_action` / `app.Selection`. Applied centrally by `Update_layer_image_action` (`{ selection: false }` to opt out).
- **Effects** (`modules/effects/abstract/`): method named as file returns `this.start()`; never read the whole layer, use `apply_filter_to_layer()` / `apply_pixel_effect_to_layer()` / `apply_effect_to_layer()` with `margin`/`place`. Add to `EFFECTS` in `tests/smoke/effect-area.spec.js`.
- **Several selected layers:** `get_selected_top_layers()` (Ctrl/Shift+click in panel); actions on "the layer" should handle all of them.
- **Groups:** never sort by `order`; use `get_sorted_layers()`, `get_siblings()`, `Move_layer_action`. Group geometry is `null`. Use `get_composition()`, `is_layer_visible()`.
- **Layers panel** (`core/gui/gui-layers.js`): collapsed state (`params.collapsed` of group, `layer.effects_collapsed`) is not undoable, but saved in JSON. Thumbnails are cached by `layer.link`. Icons are css masks, so they have color of text.
- **Composition:** draw layers with `app.Layers.render_composed()` / `draw_composed()`, never set `globalCompositeOperation` from `layer.composition`: canvas silently ignores `CUSTOM_BLEND_MODES` (Linear burn, Divide...).
- **Clipping:** `layer.clipped`, separate from `composition` (blend mode of clipped layer, blended only inside of its clip group). `source-atop` is only in old files, `Insert_layer_action` converts it.
- **Styles:** wrap in `app.Layers.without_styles()` when rendered output becomes the layer's own pixels.
- **Brushes** extend `Base_brush_class` (`stroke_start/move/end`); no own mouse/touch listeners; don't mix `config.mouse` with stroke points.
- **Keep CPU and GPU versions in sync:** `adjustments(-gl)`, `distance-field`, `transform-mesh` / `transform-gl`.
- **Pending tool changes:** implement `finish_changes()`; menu and shortcuts wait for it.
- **Top bar** (`core/gui/gui-object.js`): edits selected object (`GUI_object.get_target()`), or attributes of the next one when a shape tool has nothing selected. Never change layer from attributes of shape tool in other way. New layer properties get a field there; opacity and composition are in layers panel. Fields: `attribute-fields.js`.
- **Shapes** (`core/base-shape.js`): drawn shape stays selected; own handles with `get_points()` / `move_point()`. Toolbar button and menu of shapes: `tools/shape.js` (new shape needs only its file and `config.TOOLS`). Border or line is drawn with `libs/line-style.js` (dashes), own `draw()` should call `fit_*()` when its outline is simple. Keys everywhere: Shift - ratio / 45°, Alt - from center, Ctrl - no snapping. Attributes are remembered, fill/border/line style are shared by all shapes (`core/shape-attributes.js`).
- **Gradients** (`libs/gradient.js`): stops are `[position 0-1, '#rrggbb', opacity 0-100]`, immutable; editor is `core/components/gradient-editor.js` (also Gradient Map, which has own format). `Insert_layer_action` converts gradient layers of old files. Fill layers of PSD: gradient is gradient layer (both directions), pattern is opened as image.
- **Pen** (`tools/pen.js`, `libs/path.js`): path is vector layer, `layer.data` is `{closed, points: [{x, y, cp1, cp2, smooth}]}`, immutable. Each point is own history step, so "drawing now" is state of tool (`is_adding()`), not `layer.status`. It is shape tool with own button and `own_style`. Path to selection: `modules/edit/selection.js`.
- **Shortcuts:** only in `config-shortcuts.js`; no `keydown` listeners in modules, no keys in titles.
- **Document file:** code replacing the document bundles `Set_document_file_action`; files open via `File_open_class.open_files()`, images are added with `add_image_layer()` (empty document gets image size, otherwise image is centered and fitted); read `DataTransfer` before the first `await`. PSD: new layer properties go into `libs/psd/`, or `warn()` with a fixed string.
- **Autosave** (`core/base-autosave.js`): copy of unsaved document in IndexedDB (`libs/document-store.js`, also Quick Save), started by history changes. Saves `FileSave.get_document_data()`, same data as JSON file; only new `layer.link` / `layer.mask` objects are encoded. Offered on start only after crash and once, otherwise in File > Recover Unsaved Work. Off in iframe.
- **Batch** (`modules/file/batch.js`, `libs/batch.js`, `libs/zip.js`): works on files, never uses the current document. Recorded actions, PSD and JSON run in second miniPaint in hidden iframe (`libs/batch-window.js`, `process_document()`): its cookies and `localStorage` are copies in memory, nothing is rendered on screen there (`pause_render()`), so modules must not wait for `requestAnimationFrame`.
- **Recorded actions** (`core/base-actions.js` = `app.Recorder`, Actions panel; not history actions): menu commands with values of dialogs, played by the same module code without dialog. New command that others may repeat goes into `COMMANDS`; it must `return` result of `do_action()`, also from `on_finish`, and not need a visible dialog there. Values that depend on settings or image size: `on_record` / `on_play` of dialog. Playing must not change settings (`is_playing()`). Dialog with own data returns it from `on_record` as `data`, checked by `get_valid_data()` (`libs/adjustments.js`); dialog shown after `await` needs `keep_command()`. Selecting layers (by place) and crop (keeps ratio) are steps without menu item: `OTHER_STEPS`, `record_change()`. Download of AI models is asked before playing: `COMMAND_MODELS`.
- **AI** (`libs/ai/`): local only, use `run_with_progress()`, re-check layer afterwards. Object Select (`tools/object_select.js`): model has 2 files (`decoder` in `models.js`), result of the slow one is kept in worker by `image_id`; object that Shift / Alt correct is found by its selection mask object.
- **Panels** may float: don't select through `.sidebar_right`; call `update_canvas()` on size changes.
- **Touch** (`core/base-touch.js`): gets touches of canvas first and sends them to tools a bit later, two fingers (zoom, pan) never reach them. Handles need larger area when `config.mouse.is_touch`. Small screens (`GUI_panels.is_small_screen()`): drawers, menu with one button; sizes for fingers are in `@media (pointer: coarse)`.
- **Notifications:** `libs/notify.js` (`error/warning/success/message`), content is HTML: escape names of files and texts of errors with `Helper.escapeHtml()`.
- **Translations:** English text is the key (`languages/*.json`, file name is standard language code: `en-gb` is English (UK), filled by hand); `//no-translate BEGIN/END`; To update translations, run: `npm run i18n:extract`.

## Conventions

Tabs; `Something_class`; snake_case methods; `*.js.ignore` is git-ignored.
