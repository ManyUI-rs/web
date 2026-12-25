# ManyUI-rs Web adapter

Status: **first component**, created on 2026-12-12 at the owner's request. The WebAssembly engine (validation and controller), its loader and a DOM component that draws documents work and are tested in a browser. Prebuilt packages are published by revision (see Packages). Pinch gestures, a canvas renderer for very large treemaps, typing into a text entry, graphical instruments and drawing areas, and a Nix build of the package are not done yet.

The intended adapter draws ManyUI documents graphically in a web page, as an embeddable component sized by its container. Its first use is the ClusterConsole console's treemaps (`Tiles` with an accessible `Tree` or `Table` equivalent), which would replace ClusterConsole's own drawing code once the adapter can.

Boundaries, from the draft requirements MUI-032 to MUI-036 in the shared [specification](../specification):

- It runs in the page, on documents the host already holds. It opens no network connection, provides no service and keeps nothing in storage. Remote use is out of scope until a transport, authentication and authorization design exists.
- Documents are validated, and keys handled, by `manyui-core` compiled to WebAssembly, the same code as the terminal and graphical adapters. Invalid documents are refused and nothing is drawn.
- Every intent (select, zoom in, zoom out, …) goes to a host callback and executes nothing. On-screen-only content (MUI-018) is never accepted.
- Tones come from CSS custom properties, and all text from the host. Colour is never the only cue, and nothing is available on hover only.
- Layout stays with the host (for example `diskmap-layout`).

## Layout

- `src/`: the engine, `manyui-core` and `manyui-json` pinned by revision (manyui-rs `00f0f47`, branch `unicode-text`), built to `manyui_web.wasm`.
  - The module imports nothing. The page passes JSON in its memory: a `manyui-document/1` document to `manyui_show`, and requests (a key, a pointer, a choice, a link followed, a filter's option, a pager's move, `shown` after each draw) to `manyui_call`. Answers are JSON with the focus to draw and a `manyui-intent/1` event for the host, or a refusal carrying a stable code and IDs (and the trait name, for an instrument), never document text.
  - A document holding untrusted text gets it back in `untrusted`, escaped by `manyui-core`'s `escape_untrusted`, for the page to draw as it is.
  - Public text holds any character (MUI-057). A document holding a control (C0, C1, U+2028, U+2029) or literal text gets back `display`: the same document, with each such text escaped by `manyui-core` (`escape_controls`, or `escape_untrusted` for literal text), for the page to draw instead. Any other document's answer has no `display`.
- `js/engine.js` and `js/engine.d.ts`: an ES module with no dependencies.
  - `init(url | Response | bytes | Module)` loads the module from where the host serves it; nothing is fetched implicitly.
  - `engine()` gives one engine per component, with `show`, `call` and `drop`.

- `js/component.js`, `js/component.d.ts` and `js/manyui-web.css`: the component.
  - `mount(element, {manyui, onIntent, onSize, onError, labels, activateOn, externalOrigins, showTitle, density})` returns `render(document)`, which can be called again for each revision, `tilesSize()` and `unmount()`, which is idempotent so React StrictMode can mount twice.
  - Tiles are drawn in SVG, with tones from `--manyui-tone-*` and the selection outlined and dashed. Their equivalent is an ARIA grid or treegrid; the fallback is the drawing's description and the selection is announced. A selection whose label is not drawn whole is named below the tiles.
  - It draws every widget of `manyui-document/1`, with the text `manyui-core` gives the terminal renderers, from the host's `labels` (the separator, the tone words, the untrusted mark, as `Labels`):
    - text, muted text, warnings, fields, checks, steps, elapsed times, progress and choices;
    - trees and tables as ARIA treegrids and grids, and tiles in SVG;
    - links (MUI-046): a route gives the `follow` intent; an external URL opens in a new tab only if its origin is in `externalOrigins`, and is otherwise shown as text; either way `label <target>` is shown;
    - a status, `label: value`, with `(caution)` or `(critical)` and a tone token, `--manyui-tone-positive`, `--manyui-tone-caution` or `--manyui-tone-critical`, so colour is never the only cue;
    - a filter, one button per option, the chosen one marked `[x]`, giving the `filter` intent; a pager, `<` and `>` for the moves that exist, giving the `page` intent;
    - untrusted text and untrusted columns of trees and tables, apart (dashed), labelled `(unverified)`, escaped by the engine and always set as text;
    - a secret entry as its mask only (`Passphrase (1/2): ***_`), with its spoken form for screen readers;
    - a text entry read-only: its label, the value with its caret, and the error as a warning. Typing into it is a later stage;
    - a drawing area and an instrument as their text equivalent, `name: text`, as the TUI draws them.
  - Text in both directions (MUI-057): each text of the document is drawn in its own `<bdi dir="auto">`, an isolate in the direction of its first strong character, so that a right-to-left name or an override never reorders a label, a separator or another text. The root carries the document's `dir` and `lang` when it sets them. Controls are shown as their escape (`<U+0007>`), never raw.
  - Keys go through the engine.
  - A click selects. A double click, Enter or Ctrl+wheel up activates once the selection is drawn, and so does a single click on a tile, a tree row or a table row with `activateOn: "click"` (a click with Ctrl, Shift, Alt or Meta only selects). Escape, Backspace, Alt+Left or Ctrl+wheel down goes back. Ctrl+wheel is taken only over the tiles. A click on a tree row's expander selects and toggles the row, and never activates it.
  - It works under `script-src 'self' 'wasm-unsafe-eval'; style-src 'self'`.

## A product console

`js/app.js` hosts a product's console engine (MUI-038 to MUI-044). The engine is a Rust crate implementing `manyui_app::Engine`, exported with `manyui_app::export_engine!` and built for `wasm32-unknown-unknown`.

`mountConsole(element, {manyui, engine, apiBase, consoleBase, webBase, writeHeaders, onSignIn})`:
- runs the engine's requests with `fetch` on the page's own origin, with the product's session cookie, and with `writeHeaders` (the product's CSRF header) on everything but GET;
- follows no redirect, caches nothing, and refuses any path or URL that would leave the API base (`checkPath`, `apiUrl`);
- gives the engine only UTF-8 JSON bodies up to `maxBodyBytes` (4 MiB by default); anything else reaches it as status 0;
- runs its polls one request at a time, paused while the page is hidden, slower on 429, 5xx and network errors (as `Retry-After` says, else doubling; never below the period nor above 5 minutes, showing the stale notice while it waits), and stops them on 401 and 403;
- runs its event streams, resuming from the last event ID or from the point the engine read in the data (`resumeAt`), backing off up to 30 s. The product must answer its streams without redirects: `EventSource` cannot refuse one;
- keeps the route in the URL (`consoleBase` + route), so that deep links, reload, and back and forward work. Routes from the engine and from the URL are checked as manyui-app's `Route` is (`checkRoute`): relative, no dot segment or encoded separator, no control, bidirectional character, raw space (`%20` is allowed), backslash or `#`; a refused URL opens `initialRoute`;
- follows a hand-off only in answer to what the person just did, and only under `webBase`, outside `consoleBase`;
- stops, and says the view cannot be shown, if the engine traps;
- draws each view with the component, under a navigation that fits the width.

Bases are absolute paths that start and end with `/`.

Widths (MUI-044):
- **compact**, below 600 px: a 44 px menu button opens the navigation over the view;
- **medium**: a narrow rail;
- **expanded**, from 960 px: a sidebar.

Targets are at least 44 px, and the page never scrolls sideways. The product's API decides everything; the host and the engine decide nothing.

`tests/demo-engine` is a small engine for the browser test, which runs it against a fake API at 800 px and at 360 px.

## Build and test

```sh
cargo test                                            # the engine, natively
cargo build --release --target wasm32-unknown-unknown # target/wasm32-unknown-unknown/release/manyui_web.wasm
(cd tests/demo-engine && cargo build --release --target wasm32-unknown-unknown) # the demo console engine
node --test tests/*.test.mjs                          # the module, the component, its widgets and the console in headless Chromium (CDP, strict CSP)
node tests/perf.mjs                                   # timings with 4,000 and 8,000 tiles
```

Fetching the pinned crates over SSH needs `CARGO_NET_GIT_FETCH_WITH_CLI=true`.

## Packages

`scripts/package.sh`, run on a clean commit, builds `dist/manyui-web-<revision>/` (MUI-036):
- `manyui_web-<revision>-core-<manyui-core revision>.wasm`;
- the ES modules, their types and `manyui-web.css`;
- `LICENSE`;
- `MANIFEST.md`, with the source revisions, the rustc version, the compressed sizes and a SHA-256 per file.

Build paths are remapped, so the module names no directory or account, and the same rustc gives the same bytes on any machine. A host copies that directory, serves it from its own origin and checks it against the manifest; it needs no Rust toolchain. Packages are published on the `packages` branch, one directory per revision, so a host fetches one by revision from the forge and records its SHA-256, as it does for any vendored file.

Licence: MIT; see [LICENSE](LICENSE).
