// Times rendering with 4,000 and 8,000 tiles (MUI-034): the first paint, a
// new revision, and a selection move.
import { init } from "/js/engine.js";
import { mount } from "/js/component.js";

const documentOf = (n, revision) => {
  const side = Math.ceil(Math.sqrt(n));
  const cell = Math.floor(10000 / side);
  const tiles = [{ id: "root", x: 0, y: 0, w: 10000, h: 10000, tone: "neutral", depth: 0, frame: true, label: "root" }];
  const rows = [{ id: "root", depth: 0, expandable: true, expanded: true, cells: ["root", ""] }];
  for (let i = 0; i < n; i++) {
    const id = `f${i}`;
    tiles.push({ id, x: (i % side) * cell, y: Math.floor(i / side) * cell, w: cell, h: cell, tone: { category: i % 12 }, depth: 1, frame: false, label: `file-${i}.bin`, detail: "1 MiB" });
    rows.push({ id, depth: 1, expandable: false, expanded: false, cells: [`file-${i}.bin`, "1 MiB"] });
  }
  return {
    version: "manyui-document/1", screen_id: "p", title: "Perf", revision,
    root: { type: "group", id: "g", label: "", children: [
      { type: "tiles", id: "map", equivalent: "tree", tiles, selected: "f0", shading: "cushion" },
      { type: "tree", id: "tree", columns: [{ header: "Name", align: "start" }, { header: "Size", align: "end" }],
        rows: rows.slice(0, 4096), window: { offset: 0, total: rows.length } },
    ] },
  };
};

const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
const paint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const results = {};
for (const n of [4000, 8000]) {
  const host = document.getElementById("host");
  const component = mount(host, { manyui });
  await paint();
  let t = performance.now();
  component.render(documentOf(n, 1));
  await paint();
  const first = performance.now() - t;
  t = performance.now();
  component.render(documentOf(n, 2));
  await paint();
  const revision = performance.now() - t;
  t = performance.now();
  host.querySelector('[data-widget="map"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  const script = performance.now() - t;
  await paint();
  const move = performance.now() - t;
  results[n] = { first: Math.round(first), revision: Math.round(revision), moveScript: Math.round(script), move: Math.round(move) };
  component.unmount();
}
document.getElementById("result").textContent = JSON.stringify(results);
