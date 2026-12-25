<!--
SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
SPDX-License-Identifier: MIT
-->

# Golden declarations

**Provisional: written by hand, not yet generated.** These files were written from the former hand-written `js/*.d.ts`, predicting what tsc 7.0 emits for `ts/*.ts`; no tsc ran when they were written. The build machine replaces them with the real output on its first run:

```sh
sh scripts/build-ts.sh
MANYUI_UPDATE_GOLDEN=1 node --test tests/declarations.test.mjs
git diff tests/golden-dts   # review: the public API, as tsc writes it
```

Once replaced and reviewed, remove the paragraph above.

`tests/declarations.test.mjs` compares each `dist/js/*.d.ts` that `scripts/build-ts.sh` generates with its copy here, byte for byte, so that a change to the public API of `engine`, `component` or `app`, or to how tsc writes it, shows in review. After a deliberate change, rewrite them with `MANYUI_UPDATE_GOLDEN=1` as above and review the diff.

They are tsc's output, without a licence header of their own: like the sources they come from, they are MIT (see `LICENSE`).
