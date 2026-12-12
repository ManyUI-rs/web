# ManyUI-rs Web adapter

Status: **engine only**, created on 2026-12-12 at the owner's request. The WebAssembly engine (validation and controller) and its JavaScript loader work; nothing is drawn yet.

The intended adapter draws ManyUI documents graphically in a web page, as an embeddable component sized by its container. Its first use is the ClusterConsole console's treemaps (`Tiles` with an accessible `Tree` or `Table` equivalent), which would replace ClusterConsole's own drawing code once the adapter can.

Boundaries, from the draft requirements MUI-032 to MUI-036 in the shared [specification](../specification):

- It runs in the page, on documents the host already holds. It opens no network connection, provides no service and keeps nothing in storage. Remote use is out of scope until a transport, authentication and authorization design exists.
- Documents are validated, and keys handled, by `manyui-core` compiled to WebAssembly, the same code as the terminal and graphical adapters. Invalid documents are refused and nothing is drawn.
- Every intent (select, zoom in, zoom out, …) goes to a host callback and executes nothing. On-screen-only content (MUI-018) is never accepted.
- Tones come from CSS custom properties, and all text from the host. Colour is never the only cue, and nothing is available on hover only.
- Layout stays with the host (for example `diskmap-layout`).

## Layout

- `src/`: the engine, `manyui-core` and `manyui-json` pinned by revision, built to `manyui_web.wasm`.
  - The module imports nothing. The page passes JSON in its memory: a `manyui-document/1` document to `manyui_show`, and requests (a key, a pointer, a choice, `shown` after each draw) to `manyui_call`. Answers are JSON with the focus to draw and a `manyui-intent/1` event for the host, or a refusal carrying a stable code and IDs, never document text.
- `js/engine.js` and `js/engine.d.ts`: an ES module with no dependencies.
  - `init(url | Response | bytes | Module)` loads the module from where the host serves it; nothing is fetched implicitly.
  - `engine()` gives one engine per component, with `show`, `call` and `drop`.

## Build and test

```sh
cargo test                                            # the engine, natively
cargo build --release --target wasm32-unknown-unknown # target/wasm32-unknown-unknown/release/manyui_web.wasm
node --test tests/*.test.mjs                          # the module through js/engine.js
```

Fetching the pinned crates over SSH needs `CARGO_NET_GIT_FETCH_WITH_CLI=true`.

Licence: MIT; see [LICENSE](LICENSE).
