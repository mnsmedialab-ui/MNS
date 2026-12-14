# Lumora Studio

An offline AI photo editor for portrait and event photography (weddings, graduations, church events), built for Windows with Electron.
Photos never leave the computer, and originals are never changed: every edit is stored as settings and applied when you export.

## What it does

- **Portrait retouching for each person:** finds every face (group shots included) and retouches each one on its own. It covers skin smoothing that keeps pores, blemishes, even tone, redness, shine, face lighting, under-eyes, eyes, teeth, face shape and spot healing.
- **Body:** waist, arms, shoulders, legs, leg length and posture (from body pose), plus clothing recolouring that keeps folds and texture.
- **Background:** lens-like depth blur, colour or image replacement, removal with transparent PNG output, ground shadows, subject blending and a refine brush.
- **Colour and tone:** auto light (face-aware), auto white balance (ignores skin), recovery of clipped areas with a clipping overlay and histogram, noise reduction, sharpening, split toning, 14 profiles, your own looks, "learn my style" and colour matching between photos.
- **Workflow:**
  - culling suggestions (focus, blinks, exposure, best shot of each burst), stars, picks and rejects, filters
  - grouping by part of the day, people, indoor or outdoor, date and camera
  - sync with preview, and whole-shoot face retouching
  - hot-folder tethering, projects with autosave
- **Export:** JPEG, TIFF or PNG; size presets; output sharpening for screen or print; text or logo watermark; file naming patterns; camera metadata; a background queue; a 100% full-resolution check.
- **RAW:** Canon CR3/CR2, Sony ARW, Nikon NEF, DNG, Fuji RAF and more (via LibRaw).

AI runs locally with MediaPipe models (face landmarks, person and hair/skin/clothes segmentation, body pose) on the graphics card when it can.

## Run from source

```
npm install
npm start
```

## Build the Windows installer

`npm run dist` builds `dist/win-unpacked` and an NSIS installer.
On Linux without Wine, build `dist/win-unpacked` first, then run `makensis installer/lumora.nsi`. Copy `build/icon.ico` to `dist/win-unpacked/lumora.ico` before running it.

## Layout

- `main.js`: the window, the safe file access (only files and folders you pick), and the tether folder watcher.
- `preload.js`: the small bridge the page may call.
- `app/js/engine.js`: the image engine, shared by the preview and the full-resolution export worker.
- `app/js/ai.js`: face, person and pose analysis.
- `app/js/io.js`: decoding (JPEG, PNG, TIFF, RAW) and metadata.
- `app/js/export.js`, `app/js/export-worker.js`: the export queue.
- `app/js/app.js`: the editor interface.
- `app/vendor`, `app/models`: bundled libraries and AI models, so nothing is downloaded at run time.
