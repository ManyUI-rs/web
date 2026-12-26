# manyui-web-06da67da6a47

ManyUI-rs web adapter, built by scripts/package.sh (MUI-036). MIT; see LICENSE.

| Source | Revision |
|---|---|
| ManyUI-rs/web | `06da67da6a47d38c8b18f4072aaf8a8178107e44` |
| manyui-core, manyui-json | `ebb59d91b0ab3d66ae9f3dfce0bd0bab42a13c24` |
| rustc | `rustc 1.100.1 (20ddd0171 2026-11-25) (built from a source tarball)` |
| bun | `1.4.5` |
| tsc | `7.0.2` |
| nixpkgs (nix/pins.json) | `c6886d43ba48ee635b6fdd0959ce725b4d72efd2` |
| anywidget-instruments-industrial (instruments/) | `aea871f9e9fb7b33a368b49752ca15300edb28fc` |
| anywidget-instruments, its core | `516d3967f186a5bbc03f54454e44656a8288a5be` |
| trait contract version | `0.1.0.dev0` |
| node, npm (instruments/) | `v26.15.1`, `11.21.3` |

Module size: 592146 bytes; 159838 with gzip -9; 122596 with brotli -q 11 (budget 256 KiB compressed).

Load it with `init(new URL("./manyui_web-06da67da6a47-core-ebb59d91b0ab.wasm", import.meta.url))` from engine.js, served from your own origin.

`instruments/` holds the anywidget-instruments-industrial bundle for `mount`'s `instruments` option: `index.js`, `index.css` and `contract.json`, under the BSD 3-Clause License (`instruments/LICENSE`, `instruments/LICENSE.anywidget-instruments`, `instruments/NOTICE`), not part of ManyUI-rs. Serve it from your own origin and pass `{module, css, contract, isolation: "page"}`.

| File | Bytes | SHA-256 |
|---|---|---|
| `LICENSE` | 1079 | `1b09b2e0f7ac54d9c92396fead7f06ad658f224fd65bd5d3b1edf59c9d4c4403` |
| `app.d.ts` | 4762 | `dbcfc39382f032abc4057212a8137ccd9326949ebb94ce0d05b00acd0a865275` |
| `app.js` | 17561 | `f4fa141d855c0bd8c16809e4de5a59b2cbf8a229d4b08239e82cbeb79be30ccd` |
| `component.d.ts` | 6106 | `5463b08dc1d8428e6f3e72e1cb3ff78ec5aa0b586cc0c3770c9f91669ff2ac4e` |
| `component.js` | 47533 | `ee6217789f846cd361a9b66f9efbf0b037a5056ce630c86b3ca2976602a102ca` |
| `engine.d.ts` | 6862 | `1318005ef4ae132407657815c0810f88c08e62603c245231e6356c062d951438` |
| `engine.js` | 2332 | `1d46a56795e12eea1e6780f1562045f13b6e891fad1487c1473fbe25f56b281a` |
| `instruments.d.ts` | 6516 | `6c7fa73421c3dd4a9b6fd1d2210bcdf05cb9dd9040a3f108f48900ce139f0524` |
| `instruments.js` | 13927 | `d6d80b4cd773db0f528526e0f35740dc2850cddbd665e0c64d55eff41376585f` |
| `instruments/LICENSE` | 1504 | `0db333ddd2c2dd1ee2cf7efcf8b2788bcf8d3f70f3895ae0683e0fe4aee42095` |
| `instruments/LICENSE.anywidget-instruments` | 1504 | `0db333ddd2c2dd1ee2cf7efcf8b2788bcf8d3f70f3895ae0683e0fe4aee42095` |
| `instruments/NOTICE` | 1263 | `10d1e5a3f8a3ed6360b57be8d511036bc0b7e0319e3bed5981ce1260d2a0fe55` |
| `instruments/contract.json` | 506722 | `258737ca570f9505b8bf446cf9623b4efe97cdbdc699d5ec43024a932acd24c6` |
| `instruments/contract.json.license` | 86 | `1aa197552e613bddbab0f259c45b8237554e3ac7f30df7ff67c2b85c2e926570` |
| `instruments/index.css` | 55309 | `3adaae9f1042908565da467e3c35854c5478f0f87ee50b9914966eb9468b7488` |
| `instruments/index.css.license` | 86 | `1aa197552e613bddbab0f259c45b8237554e3ac7f30df7ff67c2b85c2e926570` |
| `instruments/index.js` | 815134 | `7c71a801e9b2c606bb352ba0a61e26b90d76557820b47e0acbc21f826a304a4a` |
| `instruments/index.js.license` | 86 | `1aa197552e613bddbab0f259c45b8237554e3ac7f30df7ff67c2b85c2e926570` |
| `manyui-web.css` | 18741 | `666d84db75a2e57644af64f9a3623a01f6ee1dd6ec4a4b4ff462ddfd25255829` |
| `manyui_web-06da67da6a47-core-ebb59d91b0ab.wasm` | 592146 | `a0bd65b6d3157f8deb17dc7cc9eb5fbd4f5bf46306db13b7756f5f6a79a3dd2a` |
