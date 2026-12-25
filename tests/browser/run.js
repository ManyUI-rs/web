// Runs in the page; writes `{passed, failed: [...]}` into #result.
import { init } from "/js/engine.js";
import { mount } from "/js/component.js";

const results = { passed: [], failed: [] };
const frames = (n = 3) =>
  new Promise((resolve) => {
    const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
    step();
  });
function check(name, condition, detail = "") {
  (condition ? results.passed : results.failed).push(condition ? name : `${name} ${detail}`);
}

const doc = (revision, selected, extra = []) => ({
  version: "manyui-document/1",
  screen_id: "usage",
  title: "Disk usage",
  revision,
  root: {
    type: "group", id: "g", label: "Home",
    children: [
      {
        type: "tiles", id: "map", equivalent: "list", selected, shading: "cushion",
        fallback: "Treemap; the same entries are listed below",
        tiles: [
          { id: "/home", x: 0, y: 0, w: 10000, h: 10000, tone: "neutral", depth: 0, frame: true, label: "home" },
          { id: "/home/a", x: 0, y: 1000, w: 5000, h: 9000, tone: { category: 0 }, depth: 1, frame: false, label: "a.bin", detail: "4 GiB" },
          { id: "/home/b", x: 5000, y: 1000, w: 4999, h: 9000, tone: { category: 11 }, depth: 1, frame: false, label: "b.iso" },
          { id: "/home/c", x: 9999, y: 1000, w: 1, h: 9000, tone: { category: 3 }, depth: 1, frame: false, label: "a-very-long-name.tar.gz", detail: "1 KiB" },
        ],
      },
      {
        type: "table", id: "list",
        columns: [{ header: "Name", align: "start" }, { header: "Size", align: "end" }],
        sort: { column: 1, direction: "descending" },
        rows: [["/home/a", "4 GiB"], ["/home/b", "2 GiB"], ["/home/c", "1 KiB"]].map(([id, size]) => ({ id, cells: [id, size] })),
      },
      ...extra,
    ],
  },
});

try {
  const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
  const host = document.getElementById("host");
  const intents = [];
  const sizes = [];
  const errors = [];
  const component = mount(host, {
    manyui,
    onIntent: (event) => intents.push(event),
    onSize: (size) => sizes.push(size),
    onError: (error) => errors.push(error),
  });
  check("size reported on mount", sizes.length >= 1 && sizes[0].tiles.width === 600 && sizes[0].tiles.height === 300, JSON.stringify(sizes));
  check("tilesSize", component.tilesSize().height === 300);
  // A resize is reported in the next frame, never within the observer's
  // callback, so that a redraw cannot change the size it observes.
  const reported = sizes.length;
  host.style.width = "580px";
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  check("a resize is reported once, in a later frame", sizes.length === reported + 1 && sizes.at(-1).width === 580, JSON.stringify(sizes.slice(reported)));
  host.style.width = "";
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => requestAnimationFrame(resolve));

  check("render", component.render(doc(1, "/home/a", [{ type: "choice", id: "rescan", label: "Rescan", enabled: true }])));
  await frames();
  const map = host.querySelector('[data-widget="map"]');
  // The 1-unit tile rounds to no pixel: left undrawn, listed in the table.
  check("tiles drawn", host.querySelectorAll("g[data-item]").length === 3, host.querySelectorAll("g[data-item]").length);
  check("an empty tile is not drawn", !host.querySelector('g[data-item="/home/c"]'));
  check("probe follows the element", component.tilesSize().width === 600, JSON.stringify(component.tilesSize()));
  check("tone from CSS", getComputedStyle(host.querySelector('g[data-item="/home/b"] rect')).fill === "rgb(212, 166, 200)",
    getComputedStyle(host.querySelector('g[data-item="/home/b"] rect')).fill);
  check("label drawn where it fits", host.querySelector('g[data-item="/home/a"] text')?.textContent === "a.bin");
  check("selection outlined", host.querySelectorAll(".manyui-selected, .manyui-selected-inner").length === 2);
  check("fallback describes the drawing", document.getElementById(map.getAttribute("aria-describedby"))?.textContent.startsWith("Treemap"));
  check("equivalent controlled", map.getAttribute("aria-controls").endsWith("-list"));
  check("selection announced", map.querySelector("[aria-live]").textContent === "a.bin, 4 GiB");
  check("no tile name line when drawn", map.querySelector(".manyui-tile-name").hidden);
  const grid = host.querySelector('table[role="grid"]');
  check("table as grid", grid && grid.querySelector("th[aria-sort]")?.getAttribute("aria-sort") === "descending");

  // A click selects; Enter before the draw waits for it, then activates
  // what was drawn (MUI-029), never dropped.
  host.querySelector('g[data-item="/home/b"] rect').dispatchEvent(new MouseEvent("click", { bubbles: true }));
  check("click selects", intents.at(-1)?.action?.type === "select" && intents.at(-1).action.item === "/home/b", JSON.stringify(intents));
  const enter = () => host.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  const early = intents.length;
  enter();
  check("no activation before drawn", intents.length === early);
  await frames();
  check("an early Enter activates once drawn", intents.length === early + 1 && intents.at(-1)?.action?.type === "activate" && intents.at(-1).action.item === "/home/b", JSON.stringify(intents.slice(early)));
  // An early Enter followed by another move activates nothing.
  host.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  enter();
  host.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  const moved = intents.length;
  await frames();
  check("an early Enter is dropped by a later move", intents.length === moved, JSON.stringify(intents.slice(moved)));
  const before = intents.length;
  // Neither an input method's Enter nor a held one activates.
  const map2 = host.querySelector('[data-widget="map"]');
  map2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
  map2.dispatchEvent(new KeyboardEvent("keydown", { key: "Process", bubbles: true }));
  map2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true }));
  check("no activation while composing or held", intents.length === before, JSON.stringify(intents.slice(before)));
  const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
  host.querySelector('[data-choice="rescan"]').dispatchEvent(held);
  check("a held Enter does not click a choice", held.defaultPrevented);
  enter();
  check("activation once drawn", intents.at(-1)?.action?.type === "activate" && intents.at(-1).action.item === "/home/b", JSON.stringify(intents.at(-1)));

  // A double click on another tile: select, then activate after the draw.
  const target = host.querySelector('g[data-item="/home/a"] rect');
  target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await frames();
  check("double click activates after the draw", intents.at(-1)?.action?.type === "activate" && intents.at(-1).action.item === "/home/a", JSON.stringify(intents.slice(-3)));

  // A tiny tile selected: named on the same screen.
  host.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  host.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await frames();
  check("arrows reach the tiny tile", intents.at(-1)?.action?.item === "/home/c", JSON.stringify(intents.at(-1)));
  check("tiny selection named", host.querySelector(".manyui-tile-name")?.textContent === "a-very-long-name.tar.gz  1 KiB");

  // Ctrl+wheel over the tiles goes back, and is taken from the page.
  const wheel = new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true });
  host.querySelector('[data-widget="map"]').dispatchEvent(wheel);
  check("ctrl+wheel down is back", intents.at(-1)?.action?.type === "back" && wheel.defaultPrevented);
  const plain = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
  host.querySelector('[data-widget="map"]').dispatchEvent(plain);
  check("plain wheel left to the page", !plain.defaultPrevented);

  // Table keys and a choice.
  const list = host.querySelector('[data-widget="list"]');
  list.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  check("table key", intents.at(-1)?.widget === "list" && intents.at(-1).action.item === "/home/c");
  host.querySelector('[data-choice="rescan"]').click();
  check("choice", intents.at(-1)?.type === "choice" && intents.at(-1).choice === "rescan");

  // A new revision keeps drawing; a refused one leaves nothing.
  check("next revision", component.render(doc(2, "/home/b")));
  check("refused", !component.render(doc(3, "/nowhere")) && errors.at(-1)?.code === "collection.selection" && errors.at(-1).widget === "map");
  check("nothing drawn after a refusal", host.querySelector(".manyui").children.length === 0);
  check("slot refused", !component.render({ ...doc(4), root: { type: "slot", id: "key" } }) && errors.at(-1).code === "on-screen-only");

  component.unmount();
  component.unmount();
  check("unmount removes everything", host.children.length === 0);
  check("render after unmount is ignored", component.render(doc(5)) === false);

  // Single-click activation, chosen by the host.
  const clicked = [];
  const single = mount(host, { manyui, activateOn: "click", onIntent: (event) => clicked.push(event) });
  single.render(doc(1, "/home/a"));
  await frames();
  host.querySelector('g[data-item="/home/b"] rect').dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  check("single click selects at once", clicked.at(-1)?.action?.type === "select" && clicked.at(-1).action.item === "/home/b");
  await frames();
  check("single click activates once drawn", clicked.at(-1)?.action?.type === "activate" && clicked.at(-1).action.item === "/home/b", JSON.stringify(clicked));
  const count = clicked.length;
  host.querySelector('g[data-item="/home/b"] rect').dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
  host.querySelector('g[data-item="/home/b"] rect').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await frames();
  check("a double click activates no more", clicked.length === count, JSON.stringify(clicked.slice(count)));
  single.unmount();

  // A tree: the expander toggles its row.
  const toggled = [];
  const treeView = mount(host, { manyui, onIntent: (event) => toggled.push(event) });
  treeView.render({
    version: "manyui-document/1", screen_id: "t", title: "Tree", revision: 1,
    root: { type: "tree", id: "tree", columns: [{ header: "Name", align: "start" }], rows: [
      { id: "/", depth: 0, expandable: true, expanded: true, cells: ["/"] },
      { id: "/etc", depth: 1, expandable: true, expanded: false, cells: ["etc"] },
    ] },
  });
  await frames();
  check("treegrid", host.querySelector('table[role="treegrid"] tr[aria-level="2"]')?.getAttribute("aria-expanded") === "false");
  host.querySelector('tr[data-item="/etc"] .manyui-expander').dispatchEvent(new MouseEvent("click", { bubbles: true }));
  check("expander selects then toggles", toggled.map((e) => e.action.type).join() === "select,toggle" && toggled.at(-1).action.item === "/etc", JSON.stringify(toggled));
  host.querySelector('tr[data-item="/"] td').dispatchEvent(new MouseEvent("click", { bubbles: true }));
  check("a click on the name only selects", toggled.at(-1).action.type === "select" && toggled.length === 3);
  treeView.unmount();

  // A tree with single-click activation: a click on a row activates it once
  // drawn; the expander only toggles; a click with Ctrl only selects.
  const opened = [];
  const singleTree = mount(host, { manyui, activateOn: "click", onIntent: (event) => opened.push(event) });
  const tree = (revision) => ({
    version: "manyui-document/1", screen_id: "tags", title: "Tags", revision,
    root: { type: "tree", id: "tags", columns: [{ header: "Tag", align: "start" }, { header: "Notes", align: "end" }], rows: [
      { id: "projects", depth: 0, expandable: true, expanded: false, cells: ["projects", "12"] },
      { id: "reading", depth: 0, expandable: false, expanded: false, cells: ["reading", "3"] },
    ] },
  });
  singleTree.render(tree(1));
  await frames();
  host.querySelector('tr[data-item="reading"] td').dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  await frames();
  check("single click on a tree row activates once drawn", opened.at(-1)?.action?.type === "activate" && opened.at(-1).action.item === "reading", JSON.stringify(opened));
  const afterRow = opened.length;
  host.querySelector('tr[data-item="reading"] td').dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
  host.querySelector('tr[data-item="reading"] td').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await frames();
  check("a double click on a tree row activates no more", opened.length === afterRow, JSON.stringify(opened.slice(afterRow)));
  host.querySelector('tr[data-item="projects"] .manyui-expander').dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  await frames();
  check("the expander only selects and toggles", opened.slice(afterRow).map((e) => e.action.type).join() === "select,toggle", JSON.stringify(opened.slice(afterRow)));
  singleTree.render(tree(2));
  await frames();
  const beforeCtrl = opened.length;
  host.querySelector('tr[data-item="reading"] td').dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, ctrlKey: true }));
  await frames();
  check("a click with Ctrl only selects", opened.slice(beforeCtrl).map((e) => e.action.type).join() === "select", JSON.stringify(opened.slice(beforeCtrl)));
  singleTree.unmount();

  // A hidden title is still there for screen readers.
  const untitled = mount(host, { manyui, showTitle: false });
  untitled.render(doc(1));
  const heading = host.querySelector(".manyui-title");
  check("showTitle: false hides the title visually", heading?.textContent === "Disk usage" && heading.classList.contains("manyui-hidden") && heading.getBoundingClientRect().width <= 1);
  untitled.unmount();
  let refusedOption = false;
  try { mount(host, { manyui, showTitle: "no" }); } catch { refusedOption = true; }
  check("showTitle must be a boolean", refusedOption && host.children.length === 0);

  // Compact density: tighter rows and indent, a tinted focused row.
  const compact = mount(host, { manyui, density: "compact" });
  compact.render({
    version: "manyui-document/1", screen_id: "t", title: "Tree", revision: 1,
    root: { type: "tree", id: "tree", columns: [{ header: "Name", align: "start" }], rows: [
      { id: "/", depth: 0, expandable: true, expanded: true, cells: ["/"] },
      { id: "/etc", depth: 1, expandable: false, expanded: false, cells: ["etc"] },
    ] },
  });
  await frames();
  const rootEl = host.querySelector(".manyui");
  // The cell's own font size: its padding in em resolves against it.
  const deep = host.querySelector('tr[data-item="/etc"] td');
  const fontSize = parseFloat(getComputedStyle(deep).fontSize);
  const indent = parseFloat(getComputedStyle(deep).paddingInlineStart);
  check("compact density is marked", rootEl.dataset.density === "compact");
  check("compact indent is 0.75em a level", Math.abs(indent - fontSize) < 1, `${indent} ${fontSize}`);
  const focusedRow = host.querySelector(".manyui-focused");
  check("compact focus is tinted, not outlined", focusedRow && getComputedStyle(focusedRow).outlineStyle === "none" && getComputedStyle(focusedRow).backgroundColor !== "rgba(0, 0, 0, 0)", focusedRow && getComputedStyle(focusedRow).backgroundColor);
  compact.unmount();
  const normal = mount(host, { manyui });
  normal.render({
    version: "manyui-document/1", screen_id: "t", title: "Tree", revision: 1,
    root: { type: "tree", id: "tree", columns: [{ header: "Name", align: "start" }], rows: [
      { id: "/", depth: 0, expandable: true, expanded: true, cells: ["/"] },
      { id: "/etc", depth: 1, expandable: false, expanded: false, cells: ["etc"] },
    ] },
  });
  await frames();
  const normalCell = getComputedStyle(host.querySelector('tr[data-item="/etc"] td'));
  const normalIndent = parseFloat(normalCell.paddingInlineStart);
  check("normal density keeps its indent and marks nothing", !host.querySelector(".manyui").dataset.density && Math.abs(normalIndent - 1.5 * parseFloat(normalCell.fontSize)) < 1, `${normalIndent}`);
  normal.unmount();
  let refusedDensity = false;
  try { mount(host, { manyui, density: "tight" }); } catch { refusedDensity = true; }
  check("density is normal or compact", refusedDensity && host.children.length === 0);

  // StrictMode: mount, unmount, mount again.
  const again = mount(host, { manyui });
  again.unmount();
  const third = mount(host, { manyui });
  check("remount", third.render(doc(1)));
  third.unmount();
} catch (error) {
  results.failed.push(`exception ${error?.stack ?? error}`);
}
document.getElementById("result").textContent = JSON.stringify(results);
