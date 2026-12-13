// The console host (js/app.js) with the demo engine, in headless Chromium,
// against a fake API on the same origin. Needs both release .wasm files:
//   cargo build --release --target wasm32-unknown-unknown
//   (cd tests/demo-engine && cargo build --release --target wasm32-unknown-unknown)
import { test } from "node:test";
import assert from "node:assert/strict";
import { chrome, run, serve } from "./harness.mjs";

test("a console engine in a page, on a computer and a phone", async (t) => {
  const binary = await chrome();
  if (!binary) {
    t.skip("no Chromium headless shell");
    return;
  }
  const seen = [];
  const api = async (request, response, url) => {
    if (!url.pathname.startsWith("/api/")) return false;
    seen.push(`${request.method} ${url.pathname}${url.search}`);
    const json = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (url.pathname === "/api/nodes") return json(200, [["n1", "Ready"], ["n2", "Draining"]]), true;
    if (url.pathname === "/api/events") return json(401, { error: "sign in" }), true;
    if (url.pathname === "/api/drain") {
      if (request.method !== "POST" || request.headers["x-test-csrf"] !== "1") return json(403, "no"), true;
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("drained");
      return true;
    }
    if (url.pathname === "/api/watch") {
      if (url.searchParams.get("since") !== "0") {
        // Resumed: nothing new; 204 stops the stream.
        response.writeHead(204).end();
        return true;
      }
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      response.end('id: 7\ndata: ["n3", "Ready"]\n\n');
      return true;
    }
    return json(404, "none"), true;
  };
  const server = await serve(api, { "/console/": "tests/browser/console.html" });
  try {
    const url = `http://127.0.0.1:${server.address().port}/console/nodes`;
    const results = JSON.parse(await run(binary, url, 'document.getElementById("result").textContent'));
    assert.deepEqual(results.failed, [], `passed: ${results.passed.length}`);
    assert.ok(results.passed.length >= 30, `only ${results.passed.length} checks ran`);
    // The stream resumed from its last event ID, never from the start.
    assert.ok(seen.includes("GET /api/watch?since=0"), seen.join("; "));
    assert.ok(seen.includes("GET /api/watch?since=7"), seen.join("; "));
    assert.ok(seen.includes("POST /api/drain"), seen.join("; "));
  } finally {
    server.close();
  }
});
