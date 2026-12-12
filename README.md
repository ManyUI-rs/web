# ManyUI-rs Web adapter

Status: **documentation-only initial repository**, created on 2026-12-12 at the owner's request. Nothing is implemented yet.

The intended adapter draws ManyUI documents graphically in a web page, as an embeddable component sized by its container. Its first use is the ClusterConsole console's treemaps (`Tiles` with an accessible `Tree` or `Table` equivalent), which would replace ClusterConsole's own drawing code once the adapter can.

Boundaries, from the draft requirements MUI-032 to MUI-036 in the shared [specification](../specification):

- It runs in the page, on documents the host already holds. It opens no network connection, provides no service and keeps nothing in storage. Remote use is out of scope until a transport, authentication and authorization design exists.
- Documents are validated, and keys handled, by `manyui-core` compiled to WebAssembly, the same code as the terminal and graphical adapters. Invalid documents are refused and nothing is drawn.
- Every intent (select, zoom in, zoom out, …) goes to a host callback and executes nothing. On-screen-only content (MUI-018) is never accepted.
- Tones come from CSS custom properties, and all text from the host. Colour is never the only cue, and nothing is available on hover only.
- Layout stays with the host (for example `diskmap-layout`).

Licence: MIT; see [LICENSE](LICENSE).
