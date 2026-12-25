// Runs tests/browser in headless Chromium driven over the DevTools
// protocol, served by node with a strict CSP (MUI-036); no dependency.
// Needs the built page code (sh scripts/build-ts.sh), the release .wasm
// and a Chromium headless shell:
// CHROME=/path/to/chrome-headless-shell, else Playwright's cache is tried.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chrome, run, serve } from "./harness.mjs";
test("the component in a browser, under a strict CSP", async (t) => {
  const binary = await chrome();
  if (!binary) {
    t.skip("no Chromium headless shell");
    return;
  }
  const server = await serve();
  try {
    const url = `http://127.0.0.1:${server.address().port}/tests/browser/index.html`;
    const results = JSON.parse(await run(binary, url, 'document.getElementById("result").textContent'));
    assert.deepEqual(results.failed, [], `passed: ${results.passed.length}`);
    assert.ok(results.passed.length >= 25, `only ${results.passed.length} checks ran`);
  } finally {
    server.close();
  }
});
