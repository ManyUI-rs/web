<!--
SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
SPDX-License-Identifier: MIT
-->

# Golden declarations

`tests/declarations.test.mjs` compares each `dist/js/*.d.ts` that `scripts/build-ts.sh` generates with its copy here, byte for byte, so that a change to the public API of `engine`, `component`, `app` or `instruments`, or to how tsc writes it, shows in review. After a deliberate change, rewrite them and review the diff:

```sh
sh scripts/build-ts.sh
MANYUI_UPDATE_GOLDEN=1 node --test tests/declarations.test.mjs
git diff tests/golden-dts
```

They are tsc's output; the sources' `/*! */` licence header is kept in them, as in the modules.
