// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// The instrument host's parts that need no page (MUI-056): the contract
// check, the traits a model gets, and the AFM model itself. Run after
// `sh scripts/build-ts.sh` (the module is the built dist/js/instruments.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { InstrumentModel, instrumentTraits, readContract, stackLightSize } from "../dist/js/instruments.js";

const contract = (extra = {}) => ({
  format: 1,
  version: "0.1.0.dev0",
  widgets: {
    Instrument: { kind: "", abstract: true, traits: { label: { default: "" } } },
    Gauge: { kind: "gauge", abstract: false, traits: { value: { default: 0 }, ranges: { default: [] }, size: { default: [160, 160] } } },
    Tank: { kind: "tank", abstract: false, traits: { value: { default: 0 }, unit: { default: "" } } },
  },
  ...extra,
});

test("a contract of format 1 and the pinned version gives its concrete kinds", () => {
  const read = readContract(contract(), "0.1.0.dev0");
  assert.equal(read.ok, true);
  assert.deepEqual([...read.kinds.keys()], ["gauge", "tank"]);
  assert.deepEqual(read.kinds.get("gauge"), { kind: "gauge", defaults: { value: 0, ranges: [], size: [160, 160] } });
});

test("any other contract is refused by code", () => {
  const code = (json) => readContract(json, "0.1.0.dev0").code;
  assert.equal(code(contract({ version: "0.2.0" })), "instruments.version");
  assert.equal(code(contract({ format: 2 })), "instruments.contract");
  assert.equal(code(contract({ format: "1" })), "instruments.contract");
  assert.equal(code(contract({ widgets: [] })), "instruments.contract");
  assert.equal(code(contract({ widgets: { Instrument: { kind: "", abstract: true, traits: {} } } })), "instruments.contract");
  assert.equal(code(null), "instruments.contract");
  assert.equal(code("contract"), "instruments.contract");
  // A format other than 1 is refused before its version is read.
  assert.equal(code(contract({ format: 2, version: "9" })), "instruments.contract");
  // A widget that does not say it is concrete is left out.
  const unsure = contract();
  delete unsure.widgets.Tank.abstract;
  assert.deepEqual([...readContract(unsure, "0.1.0.dev0").kinds.keys()], ["gauge"]);
});

const colours = { normal: "#4e79a7", warning: "#a15c00", alarm: "#e15759" };
const kinds = readContract(contract(), "0.1.0.dev0").kinds;

test("a model's traits: the document's, then the host's", () => {
  const widget = {
    type: "instrument", id: "p", kind: "gauge", name: "Inlet pressure", text: "4.2 bar",
    ranges: [{ from: 0, to: 8, role: "normal" }, { from: 8, to: 9, role: "warning" }, { from: 9, to: 10, role: "alarm" }],
    traits: { value: 4.2, unit: "bar" },
  };
  assert.deepEqual(instrumentTraits(widget, kinds.get("gauge"), colours), {
    value: 4.2, unit: "bar", _kind: "gauge", label: "Inlet pressure", mode: "indicator", _heartbeat: 0, _session: "",
    ranges: [
      { from: 0, to: 8, color: "#4e79a7" }, { from: 8, to: 9, color: "#a15c00" }, { from: 9, to: 10, color: "#e15759" },
    ],
  });
  // No colour for a role: the range as the library draws one.
  assert.deepEqual(instrumentTraits(widget, kinds.get("gauge"), { ...colours, warning: "" }).ranges[1], { from: 8, to: 9 });
  // A kind without a ranges trait gets none; no ranges, an empty one.
  assert.equal("ranges" in instrumentTraits({ ...widget, kind: "tank" }, kinds.get("tank"), colours), false);
  assert.deepEqual(instrumentTraits({ ...widget, ranges: undefined }, kinds.get("gauge"), colours).ranges, []);
  // The host's traits win, whatever the document held.
  const traits = instrumentTraits({ ...widget, traits: { label: "x", mode: "control", _heartbeat: 1, _session: "s" } }, kinds.get("gauge"), colours);
  assert.equal(traits.label, "Inlet pressure");
  assert.equal(traits.mode, "indicator");
  assert.equal(traits._heartbeat, 0);
  assert.equal(traits._session, "");
});

test("a stack light is made wide enough for its rows, never the document", () => {
  const stack = { kind: "stacklight", defaults: { size: [120, 200], tiers: ["red", "amber", "green"], labels: [], buzzer: false } };
  // Each character 6 px wide: the widest row is its label in the widest
  // state, beside the 54 px of the column, with an 8 px margin.
  const width = (text) => [...text].length * 6;
  const widget = {
    type: "instrument", id: "lamp", kind: "stacklight", name: "Stack light", text: "Red on",
    traits: { tiers: ["red", "amber"], labels: ["Stopped or aborted", "Held"], value: ["on", "off"] },
  };
  const row = (label) => 54 + width(`\u25d0 ${label}: BLINK`) + 8;
  assert.deepEqual(instrumentTraits(widget, stack, colours, width).size, [row("Stopped or aborted"), 200]);
  // Rows without a label are named by their colour; short ones keep the
  // contract's width; the default tiers when the document gives none.
  assert.deepEqual(stackLightSize({ tiers: ["red"] }, stack, (text) => 4 * [...text].length), [120, 200]);
  assert.deepEqual(stackLightSize({ labels: ["", "", "A label for the green tier"] }, stack, width), [row("A label for the green tier"), 200]);
  // The buzzer's word, in a row of its own.
  assert.deepEqual(stackLightSize({ tiers: ["red"], buzzer: true }, stack, (text) => (text.includes("BUZZER") ? 100 : 10)), [172, 200]);
  // Never wider than 1024 px: a longer row scrolls.
  assert.deepEqual(stackLightSize({ tiers: ["red"], labels: ["x".repeat(1000)] }, stack, width), [1024, 200]);
  // A document's size is replaced, as layout stays with the renderer.
  assert.deepEqual(instrumentTraits({ ...widget, traits: { ...widget.traits, size: [10, 10] } }, stack, colours, width).size, [row("Stopped or aborted"), 200]);
  // Another kind gets no size.
  assert.equal("size" in instrumentTraits({ ...widget, kind: "tank", traits: { value: 1 } }, kinds.get("tank"), colours, width), false);
});

test("the model reads, and writes nothing", () => {
  const model = new InstrumentModel({ value: 1, _heartbeat: 0, _session: "" }, { value: 0, size: [120, 200] });
  assert.equal(model.get("value"), 1);
  assert.deepEqual(model.get("size"), [120, 200]);
  assert.equal(model.get("missing"), undefined);
  assert.equal(model.get("_heartbeat"), 0);
  assert.equal(model.get("_session"), "");
  assert.ok("widget_manager" in model);
  assert.equal(model.widget_manager, undefined);
  let fired = 0;
  model.on("change:value", () => fired++);
  model.set("value", 5);
  model.save_changes();
  model.send({ type: "ack" }, null, [new ArrayBuffer(1)]);
  model.send();
  assert.equal(model.get("value"), 1);
  assert.equal(fired, 0);
  assert.deepEqual(Object.keys(model), ["widget_manager"]);
  // Each model has its own copy of the defaults.
  const other = new InstrumentModel({}, { size: [120, 200] });
  other.get("size").push(1);
  assert.deepEqual(new InstrumentModel({}, { size: [120, 200] }).get("size"), [120, 200]);
});

test("a revision fires the change events of what changed, once each", () => {
  const ranges = [{ from: 0, to: 1, color: "#000" }];
  const model = new InstrumentModel({ value: 1, unit: "m", ranges }, { unit: "" });
  const events = [];
  model.on("change:value", (source, value) => events.push(["value", source === model, value]));
  model.on("change:unit", (_source, value) => events.push(["unit", value]));
  model.on("change:ranges", () => events.push(["ranges"]));
  model.on("change", (source) => events.push(["change", source === model]));
  assert.deepEqual(model.update({ value: 2, ranges: [{ from: 0, to: 1, color: "#000" }] }), ["value", "unit"]);
  assert.deepEqual(events, [["value", true, 2], ["unit", ""], ["change", true]]);
  // An unchanged trait keeps its value, the same object.
  assert.equal(model.get("ranges"), ranges);
  events.length = 0;
  assert.deepEqual(model.update({ value: 2, ranges: [{ from: 0, to: 1, color: "#000" }] }), []);
  assert.deepEqual(events, []);
  assert.deepEqual(model.update({ value: 2, ranges: [{ from: 0, to: 2, color: "#000" }] }), ["ranges"]);
  assert.deepEqual(events, [["ranges"], ["change", true]]);
});

test("on and off as AFM modules use them", () => {
  const model = new InstrumentModel({ a: 1, b: 1 });
  const seen = [];
  const one = (_m, value) => seen.push(["one", value]);
  const two = (_m, value) => seen.push(["two", value]);
  model.on("change:a change:b", one);
  model.on("change:a", two);
  model.update({ a: 2, b: 2 });
  assert.deepEqual(seen, [["one", 2], ["two", 2], ["one", 2]]);
  seen.length = 0;
  model.off("change:a", one);
  model.update({ a: 3, b: 3 });
  assert.deepEqual(seen, [["two", 3], ["one", 3]]);
  seen.length = 0;
  model.off(null, one);
  model.update({ a: 4, b: 4 });
  assert.deepEqual(seen, [["two", 4]]);
  seen.length = 0;
  model.off("change:a");
  model.update({ a: 5, b: 5 });
  assert.deepEqual(seen, []);
  model.on("change:a", one);
  model.on("change:b", two);
  model.off();
  model.update({ a: 6, b: 6 });
  assert.deepEqual(seen, []);
  // A listener that removes itself, or throws, never stops the others; the
  // error is reported as an uncaught one would be.
  const reported = [];
  const reportError = globalThis.reportError;
  globalThis.reportError = (error) => reported.push(error.message);
  const once = () => {
    seen.push("once");
    model.off("change:a", once);
  };
  model.on("change:a", once);
  model.on("change:a", () => {
    throw new Error("a module's mistake");
  });
  model.on("change:a", () => seen.push("after"));
  try {
    model.update({ a: 7, b: 6 });
    model.update({ a: 8, b: 6 });
  } finally {
    globalThis.reportError = reportError;
  }
  assert.deepEqual(seen, ["once", "after", "after"]);
  assert.deepEqual(reported, ["a module's mistake", "a module's mistake"]);
  // Not a function, nothing; close drops every listener.
  model.on("change:a", "nothing");
  model.close();
  model.update({ a: 9, b: 6 });
  assert.deepEqual(seen, ["once", "after", "after"]);
});
