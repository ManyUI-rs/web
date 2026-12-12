# Changelog

## [Unreleased]

### Added

- The component: `mount` / `render` / `unmount` draws documents in the DOM, with tiles in SVG and their equivalent as an ARIA grid or treegrid. Keys, clicks, double clicks and Ctrl+wheel go through the engine; activation happens only after the selection is painted, and a selection whose label is not drawn is named on screen. It works under a strict CSP, has no dependencies, and has 31 checks in headless Chromium. Assisted-by: AI.
- The engine: `manyui_web.wasm` validates `manyui-document/1` documents with `manyui-core` and runs the document controller (keys, pointers, choices, revisions, activation only after `shown`), answering in JSON with `manyui-intent/1` events. It imports nothing; release build 103 KiB gzipped. `js/engine.js` (no dependencies, types in `engine.d.ts`) loads it from a URL the host gives. Assisted-by: AI.
- Document the intended component boundary and licence. Assisted-by: AI.
