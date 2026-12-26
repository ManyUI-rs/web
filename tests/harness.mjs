// Headless Chromium driven over the DevTools protocol, and a static server
// with a strict CSP (MUI-036), for the browser tests; no dependency.
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json",
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = join(homedir(), ".cache", "ms-playwright");
  const shells = (await readdir(cache).catch(() => [])).filter((name) => name.startsWith("chromium_headless_shell-")).sort();
  if (!shells.length) return null;
  const dir = join(cache, shells.at(-1));
  const sub = (await readdir(dir)).find((name) => name.startsWith("chrome-"));
  return sub ? join(dir, sub, "chrome-headless-shell") : null;
}

const csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'";

/**
 * Serve the repository with a strict CSP. `api(request, response, url)`,
 * if given, answers first and returns true when it did; `fallback` maps a
 * path prefix to the file served under it (a single-page app's routes).
 * `/js/` is the built page code, `dist/js/` (scripts/build-ts.sh), and
 * `/instruments/` the pinned anywidget-instruments bundle,
 * `dist/instruments/` (scripts/build-instruments.sh), as a host serves the
 * package's files.
 */
export function serve(api = null, fallback = {}) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://x");
    if (api && (await api(request, response, url))) return;
    const prefix = Object.keys(fallback).find((start) => url.pathname.startsWith(start));
    const asked = prefix ? fallback[prefix] : decodeURIComponent(url.pathname);
    const file = asked.startsWith("/js/") || asked.startsWith("/instruments/") ? `/dist${asked}` : asked;
    const path = normalize(join(root, file));
    if (!path.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(path);
      response.writeHead(200, {
        "content-type": types[extname(path)] ?? "application/octet-stream",
        "content-security-policy": csp,
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/**
 * Open `url` in a headless browser and poll `expression` until done. With
 * `accessibility`, gives `{value, tree}`: the value and the page's full
 * accessibility tree, as Chromium computes it, once the page is done. With
 * `colorScheme` ("light" or "dark"), the page's `prefers-color-scheme` is
 * emulated as that.
 */
export async function run(binary, url, expression, { accessibility = false, colorScheme = null } = {}) {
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
    // A headless page has no window focus, so it fires no focus events: as
    // if focused, so that the checks see what a person's browser does.
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    if (colorScheme) {
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: colorScheme }] });
    }
    await send("Page.navigate", { url });
    try {
      for (let i = 0; i < 300; i++) {
        await sleep(100);
        const value = (await send("Runtime.evaluate", { expression })).result?.result?.value;
        if (value && value !== "running") {
          if (!accessibility) return value;
          await send("Accessibility.enable");
          const tree = (await send("Accessibility.getFullAXTree")).result?.nodes ?? [];
          return { value, tree };
        }
      }
      throw new Error(`the page did not finish: ${console.join("; ")}`);
    } finally {
      socket.close();
    }
  } finally {
    // Wait for the browser to exit before removing its profile, which it
    // may still be writing; retry, since a full Chromium writes more there
    // than chrome-headless-shell.
    if (browser.exitCode === null && browser.signalCode === null) {
      const gone = new Promise((resolve) => browser.once("exit", resolve));
      browser.kill();
      await gone;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

