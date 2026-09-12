# Thumbnail Studio implementation plan

## Goal

Add a local-first YouTube thumbnail workspace to Voicy. Creators can build a layered thumbnail, retain every project locally, choose titles from a script, upload and position assets, make a reaction pack from their own face, and export PNGs.

## Delivered foundation

- `Thumbnail` is a new workspace in the application navigation, tray menu, and app menu.
- The UI follows the approved modular dashboard concept: project rail, draggable canvas, template strip, asset dock, and right-side inspector.
- Session state is stored locally in `thumbnail-session.sqlite` in the app data directory. Projects, scripts, titles, dimensions, and image data remain after restarting until the creator deletes a project.
- An OpenAI API key is accepted only by the desktop process and persisted encrypted with Electron `safeStorage`; the renderer receives only its configured/not-configured status.
- A `.txt` script can be imported or pasted, then used to make ten selectable thumbnail-title options with either the offline local generator or the configured LM Studio model.
- Multiple image assets can be uploaded and positioned by dragging on the canvas. A simple local flat-background removal tool is available for selected images.
- Face studio accepts a reference portrait and uses the saved OpenAI API key with the Image Edits endpoint to produce six selectable upper-body emotional reactions. Generated variants are placed in the project layer list for choice and reuse.
- The current canvas composition exports at 1280×720, 1920×1080, or any entered custom size as a PNG; it can also be copied to the clipboard.
- Headline layers default to Montserrat and can switch to common installed font families or load a pasted Google Fonts stylesheet URL.

## Architecture

```text
renderer/pages/thumbnail
  model/     Zustand UI-only selection state
  lib/       image import, simple local removal, canvas PNG composition
  ui/        project rail, canvas, Face studio (SCSS modules)
main/thumbnails
  thumbnailSessionStore.ts      SQLite persistence + encrypted secrets
  openAiThumbnailGenerator.ts  title suggestions + face image edits
preload
  minimal typed thumbnail IPC surface
```

TanStack Query owns server-like IPC data (projects and credentials), while Zustand only stores transient selection and modal state. This avoids duplicated project state and keeps layers stable during navigation.

## Next implementation slices

1. Replace the simple flat-background remover with a bundled local `rembg`/BiRefNet worker, with GPU detection and a transparent-PNG validation pass.
2. Add native font discovery for Windows and macOS, plus Google-font URL download/cache and a font-picker preview. Montserrat remains the default.
3. Add canvas resize/rotation handles, layer ordering, visibility toggles, undo/redo, snapping, and template JSON files with preview assets.
4. Add OpenAI-backed title generation as an optional provider alongside the current local and LM Studio generators, with model choice and explicit per-generation cost/status messaging.
5. Move image data out of SQLite rows into an app-data asset directory; retain SQLite metadata and use content hashes to de-duplicate assets.
6. Add dedicated unit tests for SQLite migrations, secure credential status, title suggestions, and PNG composition; add an Electron smoke test for project persistence.

## Privacy and credential boundary

- Local project data stays on-device by default.
- Creating face reactions sends the chosen reference image and prompt to the OpenAI image API only after a creator has saved their own key and clicked Generate.
- The key is never returned to the renderer, list API, or persisted in project JSON. The UI masks it by default.
