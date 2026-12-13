// Runs in the page at /console/nodes; writes `{passed, failed}` into
// #result. The fake API is tests/console.test.mjs.
import { init } from "/js/engine.js";
import { apiUrl, checkPath, checkRoute, mountConsole, pollDelay, routeUrl, widthClass } from "/js/app.js";

const results = { passed: [], failed: [] };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function check(name, condition, detail = "") {
  (condition ? results.passed : results.failed).push(condition ? name : `${name} ${detail}`);
}
async function until(name, condition, detail = () => "") {
  for (let i = 0; i < 100; i++) {
    if (condition()) return check(name, true);
    await sleep(50);
  }
  check(name, false, detail());
}
const host = document.getElementById("host");
const text = () => host.textContent;
const links = () => [...host.querySelectorAll(".manyui-console-link")];

try {
  // Paths and URLs (MUI-039), without the engine.
  for (const good of ["/api/nodes", "/api/a%20b", "/api/n-1"]) check(`path ${good}`, checkPath(good));
  for (const bad of ["api", "//evil/x", "/a/../b", "/a/%2e%2e/b", "/a/..;x", "/a/%252e", "/a%2fb", "/a\\b", "/a?b", "/a b", "/a/%C2%80", "/a‮"]) {
    check(`path refused ${JSON.stringify(bad)}`, !checkPath(bad));
  }
  check("an API URL stays on this origin", apiUrl("/", "/api/nodes", [["since", "1 2"]])?.href === `${location.origin}/api/nodes?since=1+2`);
  check("another origin is refused", apiUrl("https://evil.example/", "/api/nodes") === null);
  check("the base prefix is kept", apiUrl("/product/", "/api/nodes")?.pathname === "/product/api/nodes");
  // Routes (MUI-040): relative to the console's base, as manyui-app's Route.
  for (const good of ["nodes", "nodes/n1", "events?since=3", "a%20b", "nodes/..x"]) check(`route ${good}`, checkRoute(good));
  for (const bad of ["", "/evil.example/x", "//evil.example/x", "..%2f", "../x", "a/./b", "a/%2E%2e/b", "a%2fb", "a%5cb", "a%252e", "a b", "a\\b", "a#b", "a\u0000", "a\u202e"]) {
    check(`route refused ${JSON.stringify(bad)}`, !checkRoute(bad));
  }
  check("a route stays under the console base", routeUrl("/console/", "nodes/n1")?.href === `${location.origin}/console/nodes/n1`);
  check("a hostile route has no URL", routeUrl("/console/", "/evil.example/x") === null && routeUrl("/console/", "..%2f") === null);
  // Poll pacing: never below the period, never above 5 minutes.
  check("an answer keeps the period", pollDelay(2000, 8000, false, 0) === 2000);
  check("Retry-After 0 waits the period", pollDelay(2000, 2000, true, 0) === 2000);
  check("a huge Retry-After is capped", pollDelay(2000, 2000, true, 1e12) === 300000);
  check("failures double, capped", pollDelay(2000, 4000, true) === 8000 && pollDelay(2000, 200000, true) === 300000);
  check("a long period is kept", pollDelay(600000, 600000, true, 0) === 600000);
  check("width classes", [widthClass(320), widthClass(599), widthClass(600), widthClass(959), widthClass(960)].join() === "compact,compact,medium,medium,expanded");

  const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
  let signIns = 0;
  const errors = [];
  const app = await mountConsole(host, {
    manyui,
    engine: "/tests/demo-engine/target/wasm32-unknown-unknown/release/manyui_demo_engine.wasm",
    apiBase: "/",
    consoleBase: "/console/",
    writeHeaders: { "X-Test-CSRF": "1" },
    maxBodyBytes: 65536,
    onSignIn: () => signIns++,
    onError: (error) => errors.push(error),
  });

  // The route in the URL opens the view: nodes from the API, then the
  // watch stream's node, resumed with `since`.
  await until("the nodes are drawn", () => text().includes("n1") && text().includes("Draining"), text);
  await until("the stream adds a node", () => text().includes("n3"), text);
  // The fake stream ends: the host reconnects after a second, resuming
  // from the revision the engine read in the data (the test checks
  // `since=7` on the server).
  await sleep(1500);
  check("navigation entries are links", links().map((a) => new URL(a.href).pathname).join() === "/console/nodes,/console/events", links().map((a) => a.href).join());
  check("the current section is marked", links()[0].getAttribute("aria-current") === "page" && !links()[1].hasAttribute("aria-current"));

  // A computer-width window: a sidebar, no menu button.
  check("an 800 px page is medium", app.widthClass() === "medium", app.widthClass());
  check("no menu button outside compact", host.querySelector(".manyui-console-menu").getClientRects().length === 0);

  // A phone: 360 px. The navigation hides behind a 44 px menu button.
  host.style.width = "360px";
  await until("a 360 px host is compact", () => app.widthClass() === "compact", app.widthClass);
  const menu = host.querySelector(".manyui-console-menu");
  const nav = host.querySelector(".manyui-console-nav");
  check("the navigation is hidden", getComputedStyle(nav).display === "none");
  const box = menu.getBoundingClientRect();
  check("the menu button is at least 44 px", box.width >= 44 && box.height >= 44, `${box.width}x${box.height}`);
  menu.click();
  check("the menu opens the navigation", getComputedStyle(nav).display !== "none" && menu.getAttribute("aria-expanded") === "true");
  const link = links()[0].getBoundingClientRect();
  check("links are at least 44 px high", link.height >= 44, `${link.height}`);
  check("the page does not scroll sideways", document.documentElement.scrollWidth <= innerWidth, `${document.documentElement.scrollWidth} > ${innerWidth}`);

  // Following a link: the URL changes, the engine opens the route, and the
  // product answers 401: the host asks to sign in.
  links()[1].click();
  await until("a 401 asks to sign in", () => signIns === 1, () => `${signIns}`);
  check("the URL follows the route", location.pathname === "/console/events", location.pathname);
  check("the menu closes after a choice", menu.getAttribute("aria-expanded") === "false");

  // Back: the history reopens the nodes.
  history.back();
  await until("back reopens the nodes", () => location.pathname === "/console/nodes" && text().includes("n1"), () => location.pathname);

  // A write carries the CSRF header (the fake API refuses it otherwise).
  app.open("drain/n1");
  await until("a POST carries the write headers", () => text().includes('200 "drained"'), text);

  // A body that is not JSON, or too large, never reaches the engine.
  app.open("show/plain");
  await until("a non-JSON body is refused", () => errors.some((e) => e.code === "content-type"), () => JSON.stringify(errors));
  app.open("show/huge");
  await until("a body over the cap is refused", () => errors.some((e) => e.code === "too-large"), () => JSON.stringify(errors));
  app.open("show/latin1");
  await until("a body that is not UTF-8 is refused", () => errors.some((e) => e.code === "encoding"), () => JSON.stringify(errors));
  check("refused bodies reach the engine as no answer", !text().includes("login page") && !text().includes("xxxx"), text);

  // A poll: 429 with Retry-After 3, then with 0, then 401, which stops it
  // (the server counts the requests). Backing off shows the stale notice.
  app.open("busy");
  await until("the poll page", () => text().includes("Polling."), text);
  await until("backing off says the view may be old", () => text().includes("not been updated"), text);
  await sleep(6000);

  // Hostile routes, from code or from the URL, are refused before the engine.
  const before = errors.length;
  app.open("/evil.example/x");
  app.open("..%2f");
  check("hostile routes are refused", errors.slice(before).filter((e) => e.code === "route").length === 2, JSON.stringify(errors));
  errors.length = 0;

  // Activating a row (Enter on the table) navigates to the node.
  app.open("nodes");
  await until("the nodes again", () => text().includes("n1") && !text().includes("drained"), text);
  const list = host.querySelector(".manyui-list");
  list.focus();
  list.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await sleep(100);
  list.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until("Enter on a row opens it", () => location.pathname.startsWith("/console/nodes/n"), () => location.pathname);
  check("no engine or path error", errors.length === 0, JSON.stringify(errors));

  app.unmount();
  check("unmount removes the console", !host.querySelector(".manyui-console"));
} catch (error) {
  results.failed.push(`exception ${error?.stack ?? error}`);
}
document.getElementById("result").textContent = JSON.stringify(results);
