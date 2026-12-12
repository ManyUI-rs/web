// Runs tests/browser in headless Chromium driven over the DevTools
// protocol, served by node with a strict CSP (MUI-036); no dependency.
// Needs the release .wasm and a Chromium headless shell:
// CHROME=/path/to/chrome-headless-shell, else Playwright's cache is tried.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = join(homedir(), ".cache", "ms-playwright");
  const shells = (await readdir(cache).catch(() => [])).filter((name) => name.startsWith("chromium_headless_shell-")).sort();
  if (!shells.length) return null;
  const dir = join(cache, shells.at(-1));
  const sub = (await readdir(dir)).find((name) => name.startsWith("chrome-"));
  return sub ? join(dir, sub, "chrome-headless-shell") : null;
}

function serve() {
  const server = createServer(async (request, response) => {
    const path = normalize(join(root, decodeURIComponent(new URL(request.url, "http://x").pathname)));
    if (!path.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(path);
      response.writeHead(200, {
        "content-type": types[extname(path)] ?? "application/octet-stream",
        "content-security-policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'",
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** Open `url` in a headless browser and poll `expression` until done. */
async function run(binary, url, expression) {
  const profile = await mkdtemp(join(tmpdir(), "manyui-web-"));
  const browser = spawn(binary, ["--headless", "--no-sandbox", "--disable-gpu", "--window-size=800,900",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  try {
    let port = null;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100);
      port = await readFile(join(profile, "DevToolsActivePort"), "utf8").then((text) => text.split("\n")[0]).catch(() => null);
    }
    assert.ok(port, "the browser started");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const socket = new WebSocket(targets.find((target) => target.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve);
      socket.addEventListener("error", reject);
    });
    let id = 0;
    const waiting = new Map();
    const console = [];
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(message.data);
      if (data.method === "Runtime.exceptionThrown") console.push(data.params.exceptionDetails.text);
      if (data.method === "Log.entryAdded") console.push(data.params.entry.text);
      waiting.get(data.id)?.(data);
    });
    const send = (method, params = {}) =>
      new Promise((resolve) => {
        waiting.set(++id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Page.navigate", { url });
    try {
      for (let i = 0; i < 300; i++) {
        await sleep(100);
        const value = (await send("Runtime.evaluate", { expression })).result?.result?.value;
        if (value && value !== "running") return value;
      }
      throw new Error(`the page did not finish: ${console.join("; ")}`);
    } finally {
      socket.close();
    }
  } finally {
    browser.kill();
    await rm(profile, { recursive: true, force: true });
  }
}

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
