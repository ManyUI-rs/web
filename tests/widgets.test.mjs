// The widgets added with manyui-core c61a68e (links, status, filters,
// pagers, untrusted text, secret and text entries, drawing areas and
// instruments) drawn by the component in headless Chromium, under a strict
// CSP. Needs the built page code and the release .wasm:
//   sh scripts/build-ts.sh
//   cargo build --release --target wasm32-unknown-unknown
import { test } from "node:test";
import assert from "node:assert/strict";
import { chrome, run, serve } from "./harness.mjs";

test("the new widgets in a browser, under a strict CSP", async (t) => {
  const binary = await chrome();
  if (!binary) {
    t.skip("no Chromium headless shell");
    return;
  }
  const server = await serve();
  try {
    const url = `http://127.0.0.1:${server.address().port}/tests/browser/widgets.html`;
    const results = JSON.parse(await run(binary, url, 'document.getElementById("result").textContent'));
    assert.deepEqual(results.failed, [], `passed: ${results.passed.length}`);
    assert.ok(results.passed.length >= 40, `only ${results.passed.length} checks ran`);
  } finally {
    server.close();
  }
});
