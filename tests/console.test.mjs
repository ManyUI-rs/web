// The console host (ts/app.ts, built to dist/js/app.js) with the demo
// engine, in headless Chromium, against a fake API on the same origin.
// Needs the built page code and both release .wasm files:
//   sh scripts/build-ts.sh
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
  const busy = [];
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
      return json(200, JSON.stringify("drained")), true;
    }
    // Refused by the host: not JSON, and over the body cap.
    if (url.pathname === "/api/plain") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<p>a login page</p>");
      return true;
    }
    if (url.pathname === "/api/busy") {
      busy.push(Date.now());
      if (busy.length <= 2) {
        response.writeHead(429, { "content-type": "application/json", "retry-after": busy.length === 1 ? "3" : "0" });
        response.end("{}");
        return true;
      }
      return json(401, { error: "sign in" }), true;
    }
    if (url.pathname === "/api/latin1") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(Buffer.from([0x22, 0xe9, 0x22]));
      return true;
    }
    if (url.pathname === "/api/huge") return json(200, "x".repeat(70000)), true;
    if (url.pathname === "/api/watch") {
      if (url.searchParams.get("since") !== "0") {
        // Resumed: nothing new; 204 stops the stream.
        response.writeHead(204).end();
        return true;
      }
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      // As clusterd: a named event, no id, the revision in the data.
      response.end('event: watch\ndata: {"revision": 7, "node": ["n3", "Ready"]}\n\n: keep-alive\n\n');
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
    // The stream resumed from the revision the engine read, never from the start.
    assert.ok(seen.includes("GET /api/watch?since=0"), seen.join("; "));
    assert.ok(seen.includes("GET /api/watch?since=7"), seen.join("; "));
    assert.ok(seen.includes("POST /api/drain"), seen.join("; "));
    // A poll waits as Retry-After says after a 429 (but at least its
    // period after "0"), and stops on 401.
    assert.equal(busy.length, 3, `polled ${busy.length} times`);
    assert.ok(busy[1] - busy[0] >= 2900, `polled again after ${busy[1] - busy[0]} ms`);
    assert.ok(busy[2] - busy[1] >= 900, `polled a third time after ${busy[2] - busy[1]} ms`);
    // Hostile routes and paths never reach the server.
    assert.ok(!seen.some((line) => line.includes("evil") || line.includes("..")), seen.join("; "));
  } finally {
    server.close();
  }
});
