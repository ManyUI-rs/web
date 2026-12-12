// Times a render and a selection move with 8,000 tiles (MUI-034).
import { init } from "/js/engine.js";
import { mount } from "/js/component.js";
const n = 8000;
const side = Math.ceil(Math.sqrt(n));
const cell = Math.floor(10000 / side);
const tiles = [{ id: "root", x: 0, y: 0, w: 10000, h: 10000, tone: "neutral", depth: 0, frame: true, label: "root" }];
const rows = [{ id: "root", depth: 0, expandable: true, expanded: true, cells: ["root"] }];
for (let i = 0; i < n; i++) {
  const id = `f${i}`;
  tiles.push({ id, x: (i % side) * cell, y: Math.floor(i / side) * cell, w: cell, h: cell, tone: { category: i % 12 }, depth: 1, frame: false, label: id });
  rows.push({ id, depth: 1, expandable: false, expanded: false, cells: [id] });
}
const doc = { version: "manyui-document/1", screen_id: "p", title: "Perf", revision: 1,
  root: { type: "group", id: "g", label: "", children: [
    { type: "tiles", id: "map", equivalent: "tree", tiles, selected: "f0", shading: "cushion" },
    { type: "tree", id: "tree", columns: [{ header: "Name", align: "start" }], rows: rows.slice(0, 4096), window: { offset: 0, total: rows.length } },
  ] } };
const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
const component = mount(document.getElementById("host"), { manyui });
const paint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
let t = performance.now();
const ok = component.render(doc);
await paint();
const first = performance.now() - t;
t = performance.now();
document.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
const handled = performance.now() - t;
await paint();
const move = performance.now() - t;
t = performance.now();
await paint();
const idle = performance.now() - t;
document.getElementById("result").textContent = JSON.stringify({ ok, first: Math.round(first), handled: Math.round(handled), move: Math.round(move), idlePaint: Math.round(idle) });
