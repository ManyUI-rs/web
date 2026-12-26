// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// Instruments drawn by the host's AFM module (MUI-056) in headless
// Chromium, under the strict CSP of harness.mjs, with no
// securitypolicyviolation: the stand-in module of tests/browser/instruments/
// and the pinned anywidget-instruments-industrial bundle, then the text
// equivalents in the accessibility tree and the drawings out of it. Needs
// the built page code, the release .wasm and the bundle:
//   sh scripts/build-ts.sh
//   cargo build --release --target wasm32-unknown-unknown
//   sh scripts/build-instruments.sh
// Without dist/instruments/ this test fails, since the pinned bundle is
// what hosts serve; MANYUI_SKIP_INSTRUMENTS=1 runs it with the stand-in
// module only, knowingly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { chrome, run, serve } from "./harness.mjs";

const built = new URL("../dist/instruments/index.js", import.meta.url);

test("instruments drawn by the host's module, under a strict CSP", async (t) => {
  const binary = await chrome();
  if (!binary) {
    t.skip("no Chromium headless shell");
    return;
  }
  const bundle = await access(built).then(() => true, () => false);
  if (!bundle) {
    assert.equal(
      process.env.MANYUI_SKIP_INSTRUMENTS,
      "1",
      "dist/instruments/ is missing: run sh scripts/build-instruments.sh, or set MANYUI_SKIP_INSTRUMENTS=1 to test with the stand-in module only",
    );
  }
  const server = await serve();
  try {
    const url = `http://127.0.0.1:${server.address().port}/tests/browser/instruments.html${bundle ? "?bundle=1" : ""}`;
    const { value, tree } = await run(binary, url, 'document.getElementById("result").textContent', { accessibility: true });
    const results = JSON.parse(value);
    assert.deepEqual(results.failed, [], `passed: ${results.passed.length}`);
    assert.equal(results.bundle, bundle);
    assert.ok(results.passed.length >= (bundle ? 135 : 110), `only ${results.passed.length} checks ran`);

    // What assistive technology gets of the instruments kept drawn: their
    // text equivalents (`name: text`, each text its own node), and nothing
    // of the module's drawings, whose own roles and names are left out.
    const exposed = tree.filter((node) => !node.ignored);
    const names = new Set(exposed.map((node) => node.name?.value).filter(Boolean));
    for (const text of ["Level", "1.2 m (low 0.5 m, high 4.5 m)", "Inlet pressure", "4.2 bar, normal", "Pump", "running"]) {
      assert.ok(names.has(text), `"${text}" is not in the accessibility tree`);
    }
    assert.ok(!exposed.some((node) => ["meter", "slider", "img", "switch"].includes(node.role?.value)),
      "a drawing's role is in the accessibility tree");
    for (const { name } of results.hidden) {
      if (name) assert.ok(!names.has(name), `the drawing's "${name}" is in the accessibility tree`);
    }
  } finally {
    server.close();
  }
});
