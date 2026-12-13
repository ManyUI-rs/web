# Changelog

## [Unreleased]

### Added

- Packages (MUI-036): `scripts/package.sh` builds the .wasm, named by its own and `manyui-core`'s revisions, with the modules, the stylesheet and a manifest of SHA-256 sums and compressed sizes (103 KiB gzip, 83 KiB brotli, under the 256 KiB budget). Build paths are remapped: the module no longer holds the builder's home directory, and two checkouts give the same bytes. Packages are published by revision on the `packages` branch. A Nix build is still to come. Assisted-by: AI.
- A key the person did not mean for this screen never activates. Keys of an input method's composition (`isComposing`, `keyCode` 229, "Process") are ignored, and so is a held Enter (`repeat`), which would otherwise go on to activate the next screen. This includes the choice buttons (Installer's review). Assisted-by: AI.
- `activateOn: "click"`: single-click activation for tiles, chosen by the host (MUI-034), still only once the selection is drawn. A double click activates only once. A click on a tree row's expander selects and toggles the row. Assisted-by: AI.
- A focus move updates only the selection and the focused rows, with no full redraw: 3 ms of script with 8,000 tiles (`node tests/perf.mjs`). Labels are measured only when a rough bound cannot decide. Assisted-by: AI.
- The component: `mount` / `render` / `unmount` draws documents in the DOM, with tiles in SVG and their equivalent as an ARIA grid or treegrid. Keys, clicks, double clicks and Ctrl+wheel go through the engine; activation happens only after the selection is painted, and a selection whose label is not drawn is named on screen. It works under a strict CSP, has no dependencies, and has 31 checks in headless Chromium. Assisted-by: AI.
- The engine: `manyui_web.wasm` validates `manyui-document/1` documents with `manyui-core` and runs the document controller (keys, pointers, choices, revisions, activation only after `shown`), answering in JSON with `manyui-intent/1` events. It imports nothing; release build 103 KiB gzipped. `js/engine.js` (no dependencies, types in `engine.d.ts`) loads it from a URL the host gives. Assisted-by: AI.
- Document the intended component boundary and licence. Assisted-by: AI.
