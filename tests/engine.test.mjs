// Run after `cargo build --release --target wasm32-unknown-unknown` and
// `sh scripts/build-ts.sh` (the module is the built dist/js/engine.js):
// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { init, ManyUI } from "../dist/js/engine.js";

const wasm = new URL(
  "../target/wasm32-unknown-unknown/release/manyui_web.wasm",
  import.meta.url,
);

const document = (revision, selected) => ({
  version: "manyui-document/1",
  screen_id: "usage",
  title: "Disk usage — é",
  revision,
  root: {
    type: "group", id: "g", label: "",
    children: [
      {
        type: "tiles", id: "map", equivalent: "tree", selected,
        tiles: [
          { id: "/home", x: 0, y: 0, w: 10000, h: 10000, tone: "neutral", depth: 0, frame: true, label: "home" },
          { id: "/home/a", x: 0, y: 1000, w: 5000, h: 9000, tone: { category: 0 }, depth: 1, frame: false, label: "a" },
          { id: "/home/b", x: 5000, y: 1000, w: 5000, h: 9000, tone: { category: 1 }, depth: 1, frame: false, label: "b" },
        ],
      },
      {
        type: "table", id: "tree",
        columns: [{ header: "Name", align: "start" }],
        rows: ["/home", "/home/a", "/home/b"].map((id) => ({ id, cells: [id] })),
      },
    ],
  },
});

test("the module needs no import and drives an engine", async () => {
  const manyui = await init(await readFile(wasm));
  const engine = manyui.engine();
  let answer = engine.show(document(1, "/home/a"));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.focus.map, "/home/a");
  answer = engine.call({ op: "key", widget: "map", key: "right" });
  assert.deepEqual(answer.event.action, { type: "select", item: "/home/b" });
  assert.equal(engine.call({ op: "key", widget: "map", key: "activate" }).event, null);
  engine.call({ op: "shown" });
  answer = engine.call({ op: "key", widget: "map", key: "activate" });
  assert.deepEqual(answer.event.action, { type: "activate", item: "/home/b" });
  assert.equal(answer.event.revision, 1);
  engine.drop();
  engine.drop();
  assert.throws(() => engine.show(document(1)));
});

test("refusals carry codes, never text, and engines are separate", async () => {
  const manyui = await init(await readFile(wasm));
  const one = manyui.engine();
  const two = manyui.engine();
  one.show(document(1));
  const answer = two.show('{"version":"manyui-document/1","title":"secret');
  assert.equal(answer.ok, false);
  assert.equal(answer.error.code, "json.syntax");
  assert.ok(!JSON.stringify(answer).includes("secret"));
  assert.equal(one.call({ op: "key", widget: "map", key: "down" }).ok, true);
  // A large document crosses memory growth intact.
  const big = document(2);
  big.root.children[1].rows = Array.from({ length: 4096 }, (_, i) => ({ id: `r${i}`, cells: ["x".repeat(200)] }));
  big.root.children[0].tiles = big.root.children[0].tiles.slice(0, 1);
  big.root.children[0].equivalent = "tree";
  assert.equal(one.show(big).ok, true);
  one.drop();
  two.drop();
});

test("links, filters and pagers give checked intents; untrusted text comes escaped", async () => {
  const manyui = await init(await readFile(wasm));
  const engine = manyui.engine();
  const answer = engine.show({
    version: "manyui-document/1",
    screen_id: "node",
    title: "Node",
    revision: 4,
    root: {
      type: "group", id: "g", label: "",
      children: [
        { type: "link", id: "back", label: "Nodes", target: { route: "nodes" } },
        { type: "filter", id: "kind", applies_to: "events", label: "Kind", options: [{ id: "all", label: "All" }] },
        {
          type: "table", id: "events",
          columns: [{ header: "Message", align: "start" }],
          rows: [{ id: "e1", cells: ["\u202Eevil"] }],
        },
        { type: "pager", id: "pages", applies_to: "events", label: "1 to 1", previous: false, next: true },
        { type: "untrusted", id: "log", label: "Log", lines: ["<x>\n"] },
        { type: "text_entry", id: "host", label: "Host", value: "n", caret: 1, max_length: 8, enabled: true },
      ],
    },
    untrusted_columns: [{ widget: "events", column: 0 }],
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(answer.untrusted, {
    events: { columns: { 0: ["<U+202E>evil"] } },
    log: { lines: ["<<x><LF>"] },
  });
  const item = (request) => engine.call(request).event;
  assert.deepEqual(item({ op: "follow", widget: "back" }).action, { type: "follow" });
  assert.equal(item({ op: "follow", widget: "back" }).revision, 4);
  assert.deepEqual(item({ op: "filter", widget: "kind", option: "all" }).action, { type: "filter", option: "all" });
  assert.deepEqual(item({ op: "page", widget: "pages", step: "next" }).action, { type: "page", step: "next" });
  assert.equal(engine.call({ op: "page", widget: "pages", step: "previous" }).error.code, "no-action");
  // A text entry is not a collection; it takes edits, which give entry
  // intents (MUI-048), and holds the other intents until they are answered.
  assert.equal(engine.call({ op: "key", widget: "host", key: "left" }).error.code, "unknown-widget");
  const edit = engine.call({ op: "edit", widget: "host", edit: { insert: "é" }, revision: 4 }).event;
  assert.deepEqual(edit, {
    type: "entry", version: "manyui-intent/1", screen_id: "node", revision: 4, widget: "host", edit: { insert: "é" },
  });
  assert.equal(engine.call({ op: "paste", widget: "host", text: "a\nb" }).event.edit.insert, "a b");
  assert.deepEqual(engine.call({ op: "press", widget: "host", at: 0 }).event.edit, { caret: { to: 0 } });
  assert.equal(engine.call({ op: "edit", widget: "host", edit: { insert: "\u0007" } }).error.code, "invalid-text");
  const held = engine.call({ op: "follow", widget: "back" });
  assert.equal(held.held, true);
  assert.equal(held.event, null);
  engine.drop();
});

test("the module gives the instrument contract version that manyui-core pins", async () => {
  const manyui = await init(await readFile(wasm));
  // MUI-056: a host's contract.json must have this same version.
  assert.equal(manyui.instrumentContract(), "0.1.0.dev0");
  // It needs no engine, and leaves an engine's answers alone.
  const engine = manyui.engine();
  assert.equal(engine.show(document(1)).ok, true);
  assert.equal(manyui.instrumentContract(), "0.1.0.dev0");
  assert.equal(engine.call({ op: "key", widget: "map", key: "down" }).ok, true);
  engine.drop();
  // A module built without it gives null.
  assert.equal(new ManyUI({}).instrumentContract(), null);
});
