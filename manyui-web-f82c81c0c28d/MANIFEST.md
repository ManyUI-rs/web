# manyui-web-f82c81c0c28d

ManyUI-rs web adapter, built by scripts/package.sh (MUI-036). MIT; see LICENSE.

| Source | Revision |
|---|---|
| ManyUI-rs/web | `f82c81c0c28dad856d5d456c0b34904a4766d5b8` |
| manyui-core, manyui-json | `ebb59d91b0ab3d66ae9f3dfce0bd0bab42a13c24` |
| rustc | `rustc 1.100.1 (20ddd0171 2026-11-25) (built from a source tarball)` |
| bun | `1.4.5` |
| tsc | `7.0.2` |
| nixpkgs (nix/pins.json) | `c6886d43ba48ee635b6fdd0959ce725b4d72efd2` |
| anywidget-instruments-industrial (instruments/) | `aea871f9e9fb7b33a368b49752ca15300edb28fc` |
| anywidget-instruments, its core | `516d3967f186a5bbc03f54454e44656a8288a5be` |
| trait contract version | `0.1.0.dev0` |
| node, npm (instruments/) | `v26.15.1`, `11.21.3` |

Module size: 589015 bytes; 158988 with gzip -9; 121786 with brotli -q 11 (budget 256 KiB compressed).

Load it with `init(new URL("./manyui_web-f82c81c0c28d-core-ebb59d91b0ab.wasm", import.meta.url))` from engine.js, served from your own origin.

`instruments/` holds the anywidget-instruments-industrial bundle for `mount`'s `instruments` option: `index.js`, `index.css` and `contract.json`, under the BSD 3-Clause License (`instruments/LICENSE`, `instruments/LICENSE.anywidget-instruments`, `instruments/NOTICE`), not part of ManyUI-rs. Serve it from your own origin and pass `{module, css, contract, isolation: "page"}`.

| File | Bytes | SHA-256 |
|---|---|---|
| `LICENSE` | 1079 | `1b09b2e0f7ac54d9c92396fead7f06ad658f224fd65bd5d3b1edf59c9d4c4403` |
| `app.d.ts` | 4626 | `df332035c846d2f057e127b901cc0ea38fec8b93ff03e643201aaa5b4b62cbef` |
| `app.js` | 17533 | `b4411ab81677930a9d377ca4f867f627f3e58d3221f621d22443a02a56c380de` |
| `component.d.ts` | 4751 | `ddaa8a60c64d85bcea608f0a77bea68b0e2775a1b8f44c1c9d19e7028193d36a` |
| `component.js` | 42964 | `3d9070677bbd664ff650aa574f7a341003fd0ff0600dae498ba67d2d28beb827` |
| `engine.d.ts` | 6220 | `28352a478ecf05c430958436527101531bbc93a06fcf6cd7622a300fb4cdf387` |
| `engine.js` | 2332 | `1d46a56795e12eea1e6780f1562045f13b6e891fad1487c1473fbe25f56b281a` |
| `instruments.d.ts` | 5369 | `4d041f2af2b5da17dc15e76471d98c46b2eecd3bff072dad11557650a15c1b01` |
| `instruments.js` | 11605 | `9de971143a6ba7cf5ef4c750419ca7836da712bc6f49290854fb4f8d56f330cf` |
| `instruments/LICENSE` | 1504 | `0db333ddd2c2dd1ee2cf7efcf8b2788bcf8d3f70f3895ae0683e0fe4aee42095` |
| `instruments/LICENSE.anywidget-instruments` | 1504 | `0db333ddd2c2dd1ee2cf7efcf8b2788bcf8d3f70f3895ae0683e0fe4aee42095` |
| `instruments/NOTICE` | 1263 | `10d1e5a3f8a3ed6360b57be8d511036bc0b7e0319e3bed5981ce1260d2a0fe55` |
| `instruments/contract.json` | 506722 | `258737ca570f9505b8bf446cf9623b4efe97cdbdc699d5ec43024a932acd24c6` |
| `instruments/contract.json.license` | 86 | `1aa197552e613bddbab0f259c45b8237554e3ac7f30df7ff67c2b85c2e926570` |
| `instruments/index.css` | 55309 | `3adaae9f1042908565da467e3c35854c5478f0f87ee50b9914966eb9468b7488` |
| `instruments/index.css.license` | 86 | `1aa197552e613bddbab0f259c45b8237554e3ac7f30df7ff67c2b85c2e926570` |
| `instruments/index.js` | 815134 | `7c71a801e9b2c606bb352ba0a61e26b90d76557820b47e0acbc21f826a304a4a` |
| `instruments/index.js.license` | 86 | `1aa197552e613bddbab0f259c45b8237554e3ac7f30df7ff67c2b85c2e926570` |
| `manyui-web.css` | 11777 | `46ab02a74e4ffdd99c8304cd4b574cc8c1b27c516aeac4ac1b0e934f46fef777` |
| `manyui_web-f82c81c0c28d-core-ebb59d91b0ab.wasm` | 589015 | `71b145503fc6136c2797d2b1eee6d2f7fcc2225ffba6dff144ed19b55d48d313` |
