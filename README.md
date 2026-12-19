# miniPaint

Free, open source image editor that runs in your browser. Layers, masks, adjustment layers, layer styles, PSD files, AI background removal and upscaling: a fast-loading Photoshop alternative with no install, no account and no ads.

Everything happens on your computer. Images are never uploaded to a server, and AI models run locally in the browser.

**Open the editor: https://viliusle.github.io/miniPaint/**

![miniPaint](https://raw.githubusercontent.com/viliusle/miniPaint/master/images/preview.avif)

## miniPaint 5

Version 5 is the biggest update in miniPaint's history: much of the editor has been rewritten.

- **Non-destructive editing**: layer masks, adjustment layers (Levels, Curves, Hue/Saturation, Exposure, Color Balance), clipping, layer groups with their own blend mode and opacity.
- **Layer styles**: drop shadow, inner shadow, outer and inner glow, bevel and emboss, stroke, color and gradient overlay, copy and paste of styles.
- **Real selections**: rectangle, ellipse, lasso, polygonal lasso, magic wand, color range, select subject (AI), with add / subtract / intersect, feather, border, smooth, expand, contract and quick mask. Every tool and filter respects the selection.
- **AI that runs locally**: remove background, select subject, AI upscale (x4) and AI object removal. No uploads, WebGPU when available.
- **Professional tools**: brush engine with hardness, spacing, smoothing, presets and pen pressure; healing brush, dodge/burn, smudge, gradient; free transform with perspective and warp.
- **Photoshop files**: open and save PSD with layers.
- **New workspace**: dark theme, dockable and floating panels, history panel, rulers and draggable guides, customizable shortcuts, multi-layer selection with align and distribute.
- **Faster**: heavy filters run off the main thread, render caching, big modules load only when used.

**Change log:** [releases](https://github.com/viliusle/miniPaint/releases)

## Features

**Files**: open images, directories, URLs, data URLs, webcam, drag and drop, paste (Ctrl+V), Photoshop files (PSD open and save, with layers), save to the same file (Ctrl+S, in browsers with File System Access API), quick save/load, export to PNG, JPG, AVIF, WEBP, BMP, TIFF, animated GIF, JSON (layers data), print. Free image search.

**Edit**: undo/redo with history panel, cut, copy, paste, fill.

**Select**: rectangle, ellipse, lasso, polygonal lasso, magic wand, color range, subject (AI), invert, border, smooth, feather, expand, contract, quick mask.

**Image**: information, EXIF, canvas size, trim, resize (Lanczos, basic), AI upscale, rotate, free transform, skew, flip, remove background (AI), levels, curves, vibrance, automatic color adjustment, decrease color depth, color palette, histogram.

**Layers**: unlimited layers, groups, masks, adjustment layers, clipping, layer styles, blend modes, opacity, lock, multi-selection, align and distribute, raster/text/vector layers, merge, flatten, differences.

**Effects**: effect browser with previews and search. Blur and sharpen: gaussian blur, zoom blur, tilt shift, sharpen. Noise: add noise, denoise. Color: brightness, contrast, saturate, hue rotate, grayscale, sepia, negative, black and white, heatmap. Stylize: edge, emboss, pencil, blueprint, solarize, oil, mosaic, dot screen. Photo filters: 1977, aden, clarendon, gingham, inkwell, lo-fi, toaster, valencia, x-pro ii, vintage, vignette.

**Tools**: move/select, selection tools, brush, pencil, eraser, magic eraser, fill, gradient, color picker, text (with right-to-left support), 20+ shapes (line, arrow, rectangle, ellipse, polygon, star, bezier curve, callout...) with dashed lines, clone, healing brush, remove (AI), free transform, crop, blur, sharpen, smudge, dodge/burn, desaturate, bulge/pinch, animation preview, sprites, extend edges, color to alpha, replace color.

**View**: zoom, grid, rulers, guides, status bar, dockable panels (preview, colors, history, layers), full screen, dark and light themes.

**Help**: customizable keyboard shortcuts, 16 languages.

## Browser support

Any modern browser: Chrome, Edge, Firefox, Safari, Opera. Some features use newer browser APIs when available: File System Access (save to the same file), WebGPU (faster AI).

## Embed

To embed this app on another page, use the following HTML code:

    <iframe style="box-sizing:border-box; width:100%; height:100vh;" id="miniPaint" src="https://viliusle.github.io/miniPaint/" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>

To open images from your page and get them back after the user saves, host miniPaint on the same domain as your page and use `miniPaint` object of the iframe:

```js
const editor = document.getElementById('miniPaint').contentWindow.miniPaint; // after iframe is loaded
editor.on_save = async ({ blob, name }) => {                  // user pressed Ctrl+S or File > Save
	await fetch('/upload', { method: 'POST', body: blob });   // reject to show error to the user
};
await editor.open(image, { name: 'photo.jpg' });              // URL, Blob, File, <img>, canvas. Replaces document
const blob = await editor.export({ type: 'JPG', quality: 90 }); // PNG, JPG, WEBP, AVIF, TIFF, JSON (layers), PSD
```

Full example: [examples/open-edit-save.html](examples/open-edit-save.html)

## Development

```
npm install
npm run server   # development server
npm run build    # production build into dist/
npm run lint
npm test         # Playwright tests: every menu item and tool, JS errors, undo/redo
```

More: [Wiki > Build instructions](https://github.com/viliusle/miniPaint/wiki/Build-instructions), [Wiki](https://github.com/viliusle/miniPaint/wiki)

## Contributors
<a align="center" href="https://github.com/viliusle/miniPaint/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=viliusle/miniPaint" />
</a>

## License
MIT License. AI models have their own licenses, see `src/js/libs/ai/models.js`.

## Support
Please use the GitHub issues for support, feature requests and bug reports, or contact us by sending an email to www.viliusl@gmail.com.
