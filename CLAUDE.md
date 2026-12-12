# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

miniPaint is a browser-only image editor (layers, filters, tools) written in plain ES modules + jQuery, bundled with webpack/Babel. Everything runs client-side; nothing is sent to a server. `index.html` loads `dist/bundle.js`.

## Commands

- `npm run server` — webpack dev server (serves repo root, opens browser, live rebuild)
- `npm run dev` — development build to `dist/`
- `npm run build` — production build to `dist/bundle.js` plus lazy loaded chunks (`dist/*.bundle.js`, language files, encoders)
- `npm test` — Playwright smoke tests: every menu target and every tool is run and checked for JS errors and exact undo/redo (`tests/README.md`). Uses locally installed Chrome.
- `npm run bench` — performance benchmark on a production build, compared with the previous run

There is no linter. Run `npm test` after changes to core or modules. New menu items and tools are covered automatically; add `SKIP`/`ALLOWED_ALERTS` entries in the spec files only with a reason. `dist/` is committed and is only rebuilt for releases (commits titled `version x.y.z` / `x.y.z`), so don't commit rebuilt `dist/` files with ordinary changes unless asked. A release must commit all files in `dist/`, not only `bundle.js`, because chunks are loaded on demand.

## Architecture

**Entry and singletons.** `src/js/main.js` creates the core singletons (`Base_layers_class`, `Base_tools_class`, `Base_gui_class`, `Base_state_class`, `File_open`, `File_save`, `Base_search`) and registers them on `src/js/app.js`, the shared registry (`app.Layers`, `app.GUI`, `app.State`, `app.Actions`, ...). A few are also exposed on `window` for external or embed use. The core classes in `src/js/core/` follow a singleton pattern: their constructor returns the existing `instance`, so `new Base_layers_class()` anywhere gives back the same object.

**Global mutable state** lives in `src/js/config.js` (`config.layers`, `config.layer` = the active layer, `config.WIDTH/HEIGHT`, `config.ZOOM`, `config.COLOR`, `config.TOOL`, `config.need_render`, ...). Most code imports `config` and reads or writes it directly.

**Menu → modules.** `src/js/config-menu.js` defines the menu tree. Each item's `target` is `"<module path>.<method>"`, e.g. `file/open.open_file`. `Base_gui_class.load_modules()` uses `require.context` to auto-load every file under `src/js/modules/` and keys each one by its path without `.js` (`image/resize`, `effects/instagram/...`). The menu calls `modules[path][method](parameter)`. To add a menu feature, add a module class (default export) and a menu entry; no extra registration is needed.

**Tools.** Every file under `src/js/tools/` (including `tools/shapes/`) is auto-loaded by `GUI_tools.load_plugins()` via `require.context`. Each one is keyed by its file name and constructed with the main canvas ctx; `load()` is called once to attach events. Tools extend `Base_tools_class` (`src/js/core/base-tools.js`), which provides mouse info, snapping and the shared shape drawing flow (`shape_mousedown/move/up`). For a tool to appear in the toolbar it also needs an entry in `config.TOOLS` (name, attributes shown in the tool settings bar, optional `on_activate`/`on_leave` hooks).

**Layers and rendering.** `Base_layers_class` (`src/js/core/base-layers.js`) owns `config.layers`. Its header comment documents the layer object (`type`, `x/y/width/height`, `params`, `data`, `filters`, `render_function`, `is_vector`, ...). Rendering is pull-based: `render()` with no arguments only sets `config.need_render = true`, and a loop does the actual draw later. Each layer is drawn by the tool named in its `type` or `render_function`, by calling that tool object's `render(ctx, layer)`. So vector or shape layers stay editable, and each tool is responsible for drawing its own layer type.

**Image layer pixels.** `layer.link` of an image layer is a canvas (an `<img>` only until its first edit) and is read only: never draw on it, use `Update_layer_image_action`, which assigns a new canvas, so a kept reference can be compared to detect changes. `Insert_layer_action` accepts a canvas as `data` (copied immediately), so don't encode with `toDataURL()` just to insert a layer. Undo history keeps only the changed rectangle (`libs/layer-image.js`, `Image_patch`), compressed to PNG blobs in the background when over `config.history_raw_budget`.

**Render cache.** The main canvas draws layers below and above the active one from screen-size caches (`Base_layers_class.render_main`), validated by per-layer signatures (properties, filters, identity of `link`/`data`). Changing a layer's properties or replacing `data` invalidates it automatically; if code changes how a non-active layer renders without that (e.g. mutating `layer.data` in place), call `app.Layers.invalidate_render_cache()`.

**Pixel selection.** The document selection is an 8-bit alpha mask in document coordinates (`libs/selection-mask.js`, immutable, `null` = nothing selected), held by `app.Selection` (`core/base-selection-mask.js`). Change it only through `Set_selection_mask_action` or the `app.Selection` helpers. Use `app.Selection.get_layer_mask(layer)` to get it in a layer's pixel space. Selection tools are `tools/selection.js` (rectangle/ellipse, also global selection shortcuts), `tools/lasso.js` and `tools/magic_wand.js`. Quick mask mode is a top image layer with `params.quick_mask` (its existence is the mode). Tools and effects respect the selection centrally: `Update_layer_image_action` applies new pixels through the selection mask (opt out with `{ selection: false }` for geometry changes), tool previews in `layer.link_canvas` are rendered through it, and brush/pencil/gradient turn their draft layer into pixels inside the selection (`Base_tools_class.apply_draft_through_selection`). The pixel selection is unrelated to `Base_selection_class` (`core/base-selection.js`), which draws the handles of the selected object.

**Layer masks.** An image or adjustment layer can have `layer.mask`: a canvas of the layer's pixel size whose alpha is the mask (`libs/layer-mask.js`), immutable like `layer.link`, plus `layer.mask_enabled`. When the user edits the mask (`app.Layers.is_mask_edit(layer)`), tools and effects work on its gray view: read the pixels to edit with `app.Layers.get_pixel_source(layer)` (or `convert_layer_to_canvas(id, true)`), never `layer.link` directly, and `Update_layer_image_action` saves the result into the mask. Geometry changes (flip, crop, resize...) must change pixels with `{ target: 'link' }` and the mask with `app.Layers.get_mask_transform_action()`. Brush, pencil and gradient go through `Base_tools_class.start_draft()` / `apply_draft()`.

**Adjustment layers.** A layer with `type: 'adjustment'` (Levels, Curves, Hue / Saturation, Exposure, Color Balance) has no pixels: rendering it changes the colors already drawn on the context canvas. Its values are in `layer.data` (`{kind, ...}`, immutable: assign a new object). Math is in `libs/adjustments.js` (CPU reference) and the same formulas in a shader in `libs/adjustments-gl.js`; keep both in sync. `composition: 'source-atop'` clips it to the nearest layer below, other compositions are blend modes. Without a mask its `x/y/width/height` are `null`. It can have a layer mask, which is then always the edit target, so in tools and effects check `app.Layers.has_pixels()` instead of `layer.type == 'image'`, and never assume `layer.link` exists.

**Layer groups.** A layer with `type: 'group'` contains layers whose `parent_id` is its id (`0` = not in a group); helpers are in `libs/layer-groups.js`. `order` is compared only between layers of the same group, so never sort `config.layers` by `order` yourself: use `app.Layers.get_sorted_layers()` (group directly before its layers), `get_siblings()`, `get_group_layers()`, `get_position_above()` / `get_position_beside()` / `get_position_inside()`, and `Move_layer_action` to change place. `x/y/width/height/rotate` of a group are `null`, so skip groups in geometry loops over `config.layers`. Composition `'pass-through'` (default) blends its layers with everything below; any other one (or a filter on the group) renders the group as one object. Use `app.Layers.get_composition(layer)` for `globalCompositeOperation`, and `is_layer_visible(layer)` when a hidden group matters. `Insert_layer_action` puts a new layer into the active group or the group of the active layer unless `parent_id` is given, and `Delete_layer_action` also deletes the layers of a group.

**Layer styles.** `layer.styles` is `null` or `{stroke, outer_glow, color_overlay}` (any subset, sizes in document pixels), immutable like `layer.data` of adjustment layers: assign a new object. Values and drawing are in `libs/layer-styles.js`, areas around the layer shape come from `libs/distance-field.js` (WebGL2 and CPU versions, keep both in sync). All layers except adjustment layers can have them; styles on a group render it as one object. They are drawn in `Base_layers_class.render_styled()`, so anything rendered with `render_object()` / `convert_layer_to_canvas()` includes them: when the rendered result becomes pixels of the same layer, or the position of its pixels is needed, wrap the code in `app.Layers.without_styles(() => ...)`.

**Undo/redo via actions.** Every change to state that the user can undo must go through `app.State.do_action(new app.Actions.X_action(...))`. Actions live in `src/js/actions/`, extend `Base_action` (`do`, `undo`, `free`) and are exported from `actions/index.js`. Group several changes into one history step with `Bundle_action(id, description, [actions])`. Common ones: `Insert_layer_action`, `Update_layer_action`, `Update_layer_image_action`, `Delete_layer_action`, `Update_config_action`. Don't mutate layers directly when the change should be undoable. Wiki: https://github.com/viliusle/miniPaint/wiki/Undo-Redo-system

**GUI.** `src/js/core/gui/` holds the panels (menu, tools, colors, layers, details, preview, information). `src/js/core/components/` holds custom widget components such as color, number and range inputs. Dialogs use `src/js/libs/popup.js`, and notifications use alertifyjs.

**Translations.** UI strings are English in the source and are translated at runtime with `src/js/languages/*.json` (loaded by `modules/tools/translate.js`). Wrap strings that must not be translated in `//no-translate BEGIN` / `//no-translate END` comments, as done in `config.js`. `tools/translator/` is a separate PHP helper for generating and auto-translating language files. It is not part of the build.

## Conventions

- Tabs for indentation; classes are named `Something_class` (snake_case + `_class`); methods are snake_case.
- Modules and tools must `export default` a class: the `require.context` loaders instantiate `default`.
- Files ending in `.js.ignore` are excluded from git.
