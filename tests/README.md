# Tests

Uses [Playwright](https://playwright.dev/) with locally installed Google Chrome (no browser download needed).
To use Playwright's own Chromium instead: `npx playwright install chromium` and set `SMOKE_BROWSER=chromium`.

## Smoke tests: `npm test`

Makes a development build in `tests/smoke/.build/`, serves it on port 8123 and runs `tests/smoke/`.
To use a server that is already running on this port (e.g. `npx webpack serve --mode development --port 8123`), set `SMOKE_REUSE=1`.

Each worker (its own Chrome) needs up to 1 GB of memory, so their count (1 - 4) is chosen by memory that is free at start.
If a run is stopped because of low memory, use `npm test -- --workers=1`.

## Tests of changed files: `npm run test:changed`

`tests/changed.js` selects tests related to uncommitted changes and new files (rules are at the top of the file):
menu tests of changed modules, `tool: name` tests of changed tools, spec files that use them, specs named like the
changed file, specs that mention a changed lib. Everything runs in one Playwright call, so there is one build.
Changes in core, test setup, webpack or `config.js`, or a lib used by core, run the full suite.
It is a guess: run `npm test` before a release.

- `npm run test:changed -- --dry` - only print selected tests and why,
- `npm run test:changed -- --no-full` - never fall back to the full suite,
- `npm run test:changed -- --base master` - compare with another git ref,
- other arguments go to Playwright, e.g. `--list`, `--workers=1`.

Spec files:

- **menu.spec.js** - every item with `target` in `src/js/config-menu.js`: opens app with 2 test image layers,
  runs the menu target, confirms dialogs with default values, then checks:
  no JS errors, no error notifications, and if history changed - undo restores the document exactly
  and redo restores the result.
- **tools.spec.js** - every tool in `config.TOOLS`: activate, drag on canvas, same checks.
- **language.spec.js** - language dictionaries are loaded on demand.
- **render.spec.js** - main canvas rendered with layer cache (`Layers.render_main`) matches direct rendering.
- **clipping.spec.js** - layers clipped to layer below: same result as one layer with opacity, composition and shadow of the
  bottom one, on screen and in saved image. Merge, old files, clipped layers as frames of GIF and animation, cache of shadow and mask.
- **gif.spec.js** - saved GIF, decoded by browser: colors and transparency of its frames.
- **filter-cache.spec.js** - layer filters (blur, shadow...) run only when a layer changes, not on every frame, and the cached
  result matches direct rendering: moving, zoom, opacity, composition, clipping, styles, groups, tool previews.
- **history.spec.js** - undo/redo of image layers from compressed history patches (`config.history_raw_budget = 0`).
- **selection.spec.js** - selection mask operations (combine, color, expand, contract, feather, smooth, transform) and
  outline against per-pixel reference, selection tools (rectangle, ellipse, lasso, polygonal lasso, magic wand) and magic
  eraser, with modes, dragging the outline, Select menu commands (also border, smooth), quick mask, marching ants,
  delete/copy through selection with undo/redo, selection following flip, crop, rotate and resize.
  Document state of all tests includes the selection.
- **selection-apply.spec.js** - tools and effects respect the selection: every effect menu target (and other pixel
  modules) and painting tools with a rectangle selection change nothing outside of it (exact pixel compare, also
  during a stroke), with undo/redo; brush strokes go into the active image layer or a new one; soft selection on a
  scaled and rotated layer.
- **mask.spec.js** - layer masks: Layer > Mask commands (exact mask values), every painting tool and some effects
  editing the mask leave layer pixels unchanged, brush live preview equals result, selection respected, geometry
  changes transform the mask, JSON save/open, duplicate, merge, render cache. Document state of all tests
  includes layer masks.
- **adjustment.spec.js** - adjustment layers: formulas, WebGL result against CPU reference for every kind and blend mode,
  dialogs with live preview and one history step, masks, clipping to layer below, merge, flatten, render cache, JSON,
  LUT files (.cube).
  Also Image > Levels / Curves on pixels of a layer, and their live histogram.
- **blend-modes.spec.js** - blend modes that canvas does not have (Linear burn, Divide...): layers, groups, clipping and
  styles against per-pixel reference, render cache, dialog, merge.
- **retouch.spec.js** - healing brush, dodge / burn, smudge: pixel math, rotated and resized layers, automatic and sampled source.
- **transform.spec.js** - free transform: geometry, WebGL result against CPU reference, all modes with mouse and keyboard,
  preview equals result, layer mask and style, pending changes are applied by other tools, layers, menu items and shortcuts,
  groups and layers selected with Ctrl + click, selected pixels (selection follows), vector layers kept editable or converted
  after question (shape, text, line, brush), mask of adjustment layer, number fields, snapping.
- **text.spec.js** - text tool: style of next, selected and all letters, IME, emoji, click on rotated text, undo while typing, layers
  without text, default size, right to left text against text drawn by browser.
- **group.spec.js** - layer groups: rendering against plain canvas reference (pass through, opacity, composition, clipping,
  adjustment layers, filters, nested), render cache, group / ungroup / move / duplicate / delete / merge, drag and drop in
  layers panel, JSON, and menu commands run with a group as active layer.
- **style.spec.js** - layer styles: stroke against exact geometry and CPU distances, WebGL result against CPU fallback, drop
  shadow, inner shadow and glows, bevel lighting, gradient overlay styles, overlay blend modes, zoom, masks, filters, groups,
  clipping, render cache, dialogs and layers panel, copy and paste to selected layers, resize, trim, JSON.
- **brush.spec.js** - brush engine: math of smoothing, spacing and pressure, pen pressure in every painting tool (simulated pen),
  events between frames, two fingers, soft and dotted brush (preview, undo, saved file), old brush layers, presets, erase, clone.
- **psd.spec.js** - PSD files: saved document is read with ag-psd directly and opened again in app (same image and settings:
  groups, clipping, masks, adjustment layers, all layer styles, old shadow filter, text, guides), unsupported features with warnings, flat and
  broken files, undo, open together with an image, save dialog.
- **file.spec.js** - file of document: Save writes to the opened file, Save As, unsaved changes (title, question on exit),
  questions before something is lost, errors, download in browsers without file access, drop and paste. Browser file dialogs
  are replaced with files in private storage of browser; all other tests run without them (`open_app`), so files are downloaded.
- **batch.spec.js** - File > Batch Process: size, type, transparency and names of files, ZIP (read by its directory, with CRC), folder,
  broken files, cancel, recorded actions (same result as in opened document, failed steps), PSD and JSON, current document and
  settings do not change.
- **actions.spec.js** - recorded actions: every command of `COMMANDS` in `core/base-actions.js` is recorded, played on new document and
  gives the same document, with undo/redo. Undo and cancel while recording, not recorded changes, units, failed step, wrong files,
  settings of adjustments and styles, LUT, selected layers, crop in document of other size. AI commands are in ai.spec.js.
- **autosave.spec.js** - documents saved in browser (IndexedDB): Quick Save / Quick Load, autosave, restoring after tab was closed,
  several tabs, full storage.
- **sample.spec.js** - sample document (Help > Open Sample Image, `images/sample.json`) and JSON saved by version 4.7.1
  (`fixtures/legacy-4.7.1.json`): opened without errors, old layer types migrated, JSON save + open keeps them exactly.
- **embed.spec.js** - API for pages that show miniPaint in iframe (`window.miniPaint`), with values created in the parent page, and
  `examples/open-edit-save.html`.
- **touch.spec.js** - phones: pinch zoom and pan in every tool, one finger painting, tap outside of opened panels, header buttons
  and menu of small screens, handles and size of controls.
- **layout.spec.js** - keyboard shortcuts (defaults, Photoshop keys of tools, other keyboard layouts, inputs and dialogs, changing them in
  Help > Keyboard Shortcuts), History panel, panels (collapse, order, floating, hidden, width, remembered layout), preview (proportions, navigation, zoom), status bar, themes.
- **colors.spec.js** - colors panel and color picker dialog: hex input, alpha, exact slider values, swatches, recent colors.
- **ai.spec.js** - remove background, select subject (with a tiny model made in the test, nothing is downloaded), AI upscale with the
  real model: masks, selection, moved and rotated layers, download errors, cancel, changes while running, CPU without WebGPU,
  recorded actions and batch with AI. Object Select tool: clicks, corrections with Shift and Alt, modes.
- **filters.spec.js** - effects running in workers equal the main thread result exactly, also with a selection
  (only selected part is computed).
- **results.spec.js** - exact results of older tools and modules: fill (colors, contiguous, layers bigger than document, rotated,
  selection), Image > Resize (size and position of every layer), Valencia, Auto Adjust Colors,
  Decrease Color Depth, Histogram, Color to Alpha, Bulge / Pinch.
- **gradient.spec.js** - Gradient tool: layers of older versions look the same, styles, editor of colors, undo, wrong data.
- **pen.spec.js** - Pen tool: drawing, undo of each point, editing of points and handles, path to selection, resize, transform, JSON.
- **shapes.spec.js** - shape tools: place of layer after drag, Ctrl key, dragging points of polygon and bezier curve.
- **effect-area.spec.js** - effects process only the selection: same result there as from the whole layer, other pixels
  do not change. Without selection whole layer is changed, also outside of document.

New menu items and tools are tested automatically. Tests use only the module contract
(`window.Layers`, `window.State`, `window.AppConfig`, GUI modules, menu dispatch), so they keep working while
core internals change.

When something can not run unattended, or a module is intentionally broken during a core rewrite,
add it to `SKIP` with a reason. Expected error notifications go to `ALLOWED_ALERTS`.
Tools doing async work should set `this.busy = true` while working, so tests wait for them.

Useful options: `npx playwright test -g "Effects"` (filter by name), `--headed`, `--workers=1`.
Traces of failed tests: `npx playwright show-trace tests/smoke/.results/<test>/trace.zip`.

## Benchmark: `npm run bench`

Builds production bundle to `tests/bench/.build/`, serves it on port 8124 and measures bundle size, cold load,
24 MP image insert / effect / undo, compositing of 10 large layers and brush frame times.
Results are printed together with change against the previous run and saved to `tests/bench/.results/`.
Timings vary between runs by about 10%, so compare bigger differences only.
