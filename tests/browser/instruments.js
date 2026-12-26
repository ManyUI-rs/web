// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// Runs in the page; writes `{passed, failed: [...], bundle, hidden}` into
// #result. Instruments drawn by the host's AFM module (MUI-056), under the
// strict CSP of tests/harness.mjs: with the stand-in module of
// tests/browser/instruments/, always, then, with `?bundle=1`, with the
// pinned anywidget-instruments-industrial bundle that
// scripts/build-instruments.sh builds into dist/instruments/ (served at
// /instruments/). It ends with instruments drawn in #kept, for the
// accessibility tree that tests/instruments.test.mjs reads.
import { init } from "/js/engine.js";
import { mount } from "/js/component.js";

// Any violation of the page's policy, from here on, fails the run, but
// those of the stand-in module that is made to break it.
const violations = [];
document.addEventListener("securitypolicyviolation", (event) => {
  violations.push({ directive: event.violatedDirective, blocked: event.blockedURI, source: event.sourceFile });
});
const breaker = new URL("/tests/browser/instruments/violating.js", location.href).href;
const unexpected = () => violations.filter((violation) => violation.source !== breaker);

const bundle = new URLSearchParams(location.search).get("bundle") === "1";
const results = { passed: [], failed: [], bundle, hidden: [] };
const frames = (n = 3) =>
  new Promise((resolve) => {
    const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
    step();
  });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function check(name, condition, detail = "") {
  (condition ? results.passed : results.failed).push(condition ? name : `${name} ${detail}`);
}
async function until(condition, ms = 5000) {
  const start = performance.now();
  while (!condition()) {
    if (performance.now() - start > ms) return false;
    await frames(1);
  }
  return true;
}

// What outlives an instrument, as far as a page can see: intervals,
// intersection observers, media query listeners and document listeners
// started from here on. requestAnimationFrame is left out: the component
// and this page use it too.
const live = { intervals: new Set(), observers: new Set(), media: 0, listeners: [] };
{
  const setInterval = window.setInterval.bind(window);
  const clearInterval = window.clearInterval.bind(window);
  window.setInterval = (handler, timeout, ...args) => {
    const id = setInterval(handler, timeout, ...args);
    live.intervals.add(id);
    return id;
  };
  window.clearInterval = (id) => {
    live.intervals.delete(id);
    clearInterval(id);
  };
  const Observer = window.IntersectionObserver;
  window.IntersectionObserver = class extends Observer {
    constructor(...args) {
      super(...args);
      live.observers.add(this);
    }
    disconnect() {
      live.observers.delete(this);
      super.disconnect();
    }
  };
  const { addEventListener, removeEventListener } = MediaQueryList.prototype;
  MediaQueryList.prototype.addEventListener = function (type, listener, options) {
    if (type === "change") live.media++;
    return addEventListener.call(this, type, listener, options);
  };
  MediaQueryList.prototype.removeEventListener = function (type, listener, options) {
    if (type === "change") live.media--;
    return removeEventListener.call(this, type, listener, options);
  };
  const add = document.addEventListener.bind(document);
  const remove = document.removeEventListener.bind(document);
  document.addEventListener = (type, listener, options) => {
    if (!live.listeners.some(([t, l]) => t === type && l === listener)) live.listeners.push([type, listener]);
    return add(type, listener, options);
  };
  document.removeEventListener = (type, listener, options) => {
    live.listeners = live.listeners.filter(([t, l]) => !(t === type && l === listener));
    return remove(type, listener, options);
  };
}
const snapshot = () => JSON.stringify({
  intervals: live.intervals.size, observers: live.observers.size, media: live.media, listeners: live.listeners.length,
});

const plant = (revision, children) => ({
  version: "manyui-document/1",
  screen_id: "plant",
  title: "Pump station",
  revision,
  root: { type: "group", id: "g", label: "", children: [{ type: "text", id: "intro", text: "Station 1" }, ...children] },
});
const tank = (value, id = "level", unit = "m") => ({
  type: "instrument", id, kind: "tank", name: id === "level" ? "Level" : "Level 2",
  text: `${value} m (low 0.5 m, high 4.5 m)`, display: `${value} m`,
  ranges: [{ from: 0, to: 0.5, role: "alarm" }, { from: 4.5, to: 5, role: "warning" }],
  traits: { value, min: 0, max: 5, unit, lo: 0.5, hi: 4.5 },
});
const gauge = (value) => ({
  type: "instrument", id: "pressure", kind: "gauge", name: "Inlet pressure", text: `${value} bar, normal`,
  ranges: [{ from: 0, to: 8, role: "normal" }, { from: 8, to: 10, role: "alarm" }],
  traits: { value, min: 0, max: 10, unit: "bar" },
});
const led = (on) => ({
  type: "instrument", id: "pump", kind: "led", name: "Pump", text: on ? "running" : "stopped", traits: { value: on },
});
const thermometer = {
  type: "instrument", id: "temp", kind: "thermometer", name: "Temperature", text: "21 °C",
  traits: { value: 21, min: 0, max: 50, unit: "°C" },
};
const meter = {
  type: "instrument", id: "flow", kind: "meter", name: "Flow", text: "3 m³/h", traits: { value: 3, min: 0, max: 10 },
};
const STACK_LABELS = ["Stopped or aborted", "Held or suspended", "Execute", "Reset needed", "Idle"];
const stackLight = (value) => ({
  type: "instrument", id: "lamp", kind: "stacklight", name: "Stack light",
  text: value[0] === "on" ? "Red on (Stopped or aborted)" : "Green on (Execute)",
  traits: { tiers: ["red", "amber", "green", "blue", "white"], labels: STACK_LABELS, value },
});
const TEXTS = ["Level: 1.2 m (low 0.5 m, high 4.5 m)", "Inlet pressure: 4.2 bar, normal", "Pump: running"];

const fake = {
  module: "/tests/browser/instruments/fake.js",
  css: "/tests/browser/instruments/fake.css",
  contract: "/tests/browser/instruments/contract.json",
  isolation: "page",
};
const pinned = {
  module: "/instruments/index.js",
  css: "/instruments/index.css",
  contract: "/instruments/contract.json",
  isolation: "page",
};

try {
  const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
  const host = document.getElementById("host");
  // A root that is not drawn holds nothing.
  const $ = (selector, root = host) => root?.querySelector(selector) ?? null;
  const $$ = (selector, root = host) => [...(root?.querySelectorAll(selector) ?? [])];
  const view = (kind, root = host) => $(`.manyui-instrument-view[data-kind="${kind}"]`, root);

  // Without the option: the text equivalent, as before, and nothing loaded.
  {
    const plain = mount(host, { manyui });
    check("render without the option", plain.render(plant(1, [tank(1.2), gauge(4.2), led(true)])));
    await frames();
    check("without the option, the text equivalent", JSON.stringify($$(".manyui-instrument").map((p) => p.textContent)) === JSON.stringify(TEXTS)
      && !$(".manyui-instrument-view") && !$(".manyui-instrument.manyui-hidden"));
    check("without the option, no stylesheet", !$("link"));
    plain.unmount();
  }

  // The option's shape: a mistake throws, as for the other options.
  const throws = (instruments) => {
    try {
      mount(host, { manyui, instruments }).unmount();
      return false;
    } catch {
      return host.children.length === 0;
    }
  };
  check("isolation is required", throws({ module: fake.module, css: fake.css, contract: fake.contract }));
  check("an unknown isolation throws", throws({ ...fake, isolation: "worker" }));
  check("a URL that is not one throws", throws({ ...fake, module: 42 }));

  // The stand-in module: the model, updates, cleanups.
  const before = snapshot();
  const errors = [];
  const component = mount(host, { manyui, onError: (error) => errors.push(error), instruments: fake });
  check("render", component.render(plant(1, [tank(1.2), gauge(4.2), led(true)])), JSON.stringify(errors));
  check("the text equivalent until the bundle is loaded", $$(".manyui-instrument").length === 3 && !$(".manyui-instrument-view"));
  check("drawn by the module", await until(() => $$(".manyui-instrument-view").length === 3), JSON.stringify(errors));
  const log = globalThis.fakeAfm;
  check("initialize then render, once each", log?.initializes === 3 && log.renders === 3, JSON.stringify(log));
  check("an element inside each container", $$(".manyui-instrument-view").every((box) => box.querySelector("svg.fake-afm")));
  check("in document order", JSON.stringify($$(".manyui-instrument-view").map((box) => box.dataset.kind)) === '["tank","gauge","led"]');
  const link = $('link[rel="stylesheet"]');
  check("the stylesheet is a link to the host's URL", link?.href === new URL(fake.css, location.href).href, link?.href);
  check("no injected style", !document.querySelector("style"));
  check("its rules apply", $("svg.fake-afm") !== null && getComputedStyle($("svg.fake-afm")).width === "24px");
  const model = (kind) => log.models.find((m) => m.get("_kind") === kind);
  const level = model("tank");
  check("get gives the document's traits", level?.get("value") === 1.2 && level.get("unit") === "m" && level.get("max") === 5 && level.get("lo") === 0.5);
  check("_kind is the kind", level?.get("_kind") === "tank" && model("led")?.get("value") === true);
  check("label is the name", level?.get("label") === "Level" && model("gauge")?.get("label") === "Inlet pressure");
  check("mode is indicator", level?.get("mode") === "indicator");
  check("_heartbeat reads 0 and _session empty", level?.get("_heartbeat") === 0 && level.get("_session") === "");
  check("a trait the document leaves out reads the contract's default", JSON.stringify(level?.get("size")) === "[120,200]"
    && level.get("nothing") === undefined);
  check("widget_manager is undefined", level && "widget_manager" in level && level.widget_manager === undefined);
  check("set, save_changes and send do nothing and never throw", log.errors.length === 0 && level?.get("value") === 1.2, JSON.stringify(log.errors));
  check("the model holds nothing else", JSON.stringify(Object.keys(level ?? {})) === '["widget_manager"]', JSON.stringify(Object.keys(level ?? {})));
  check("no fetch or write header in the model", !JSON.stringify(Object.getOwnPropertyNames(Object.getPrototypeOf(level))).match(/header|fetch|engine/i));
  const scheme = getComputedStyle($(".manyui"));
  const tone = (name) => scheme.getPropertyValue(name).trim();
  check("the ranges' colours come from the scheme", tone("--manyui-resolved-range-normal") === "#4e79a7" && tone("--manyui-resolved-range-alarm") === "#e15759"
    && tone("--manyui-resolved-range-warning") === "#a15c00",
    `${tone("--manyui-resolved-range-normal")} ${tone("--manyui-resolved-range-alarm")} ${tone("--manyui-resolved-range-warning")}`);
  check("ranges by role become the module's ranges", JSON.stringify(model("gauge")?.get("ranges")) === JSON.stringify([
    { from: 0, to: 8, color: "#4e79a7" }, { from: 8, to: 10, color: "#e15759" },
  ]), JSON.stringify(model("gauge")?.get("ranges")));
  check("no ranges trait for a kind without one", level?.get("ranges") === undefined);
  check("the text equivalent stays", JSON.stringify($$(".manyui-instrument").map((p) => p.textContent)) === JSON.stringify(TEXTS));
  check("for assistive technology only", $$(".manyui-instrument").every((p) => p.classList.contains("manyui-hidden")
    && !p.closest("[aria-hidden], [inert]") && getComputedStyle(p).display !== "none" && getComputedStyle(p).visibility !== "hidden"));
  check("the drawing takes no focus or pointer and is hidden from assistive technology",
    $$(".manyui-instrument-view").every((box) => box.inert && box.getAttribute("aria-hidden") === "true"));

  // A revision: the model's traits change and fire their events; the
  // model and the container are kept, and an instrument whose traits
  // changed is rendered again in its container, its former render cleaned
  // up, so that the drawing never lags its text.
  const views = $$(".manyui-instrument-view");
  check("a revision", component.render(plant(2, [tank(2.5), gauge(4.2), led(true)])));
  check("its value reaches the model", level?.get("value") === 2.5);
  check("change:value fires with the model and the value", JSON.stringify(log.changes) === '[["tank",2.5]]', JSON.stringify(log.changes));
  check("the instrument that changed rendered again, on the same model, in the same container",
    log.renders === 4 && log.cleanups === 1 && log.initializes === 3 && log.models[3] === level
    && $$(".manyui-instrument-view").every((box, index) => box === views[index]), JSON.stringify(log));
  check("its former drawing removed", $$("svg.fake-afm", view("tank")).length === 1 && $$(".fake-value", view("tank")).length === 1);
  check("the module draws the new value", $(".fake-value", view("tank"))?.textContent === "2.5");
  check("the text equivalent follows", $$(".manyui-instrument")[0]?.textContent === "Level: 2.5 m (low 0.5 m, high 4.5 m)");
  const changes = log.changes.length;
  host.style.width = "500px";
  await frames(4);
  check("a redraw without a revision changes nothing", log.changes.length === changes && log.renders === 4);
  host.style.width = "";
  await frames(4);
  let fired = 0;
  const count = () => fired++;
  level.on("change:unit change:max", count);
  component.render(plant(3, [{ ...tank(2.5), traits: { value: 2.5, min: 0, max: 6, lo: 0.5, hi: 4.5 } }, gauge(4.2), led(true)]));
  check("a trait that changed or left fires", fired === 2 && level.get("unit") === "" && level.get("max") === 6, String(fired));
  level.off(null, count);
  component.render(plant(4, [{ ...tank(2.5), traits: { value: 2.5, min: 0, max: 7, lo: 0.5, hi: 4.5 } }, gauge(4.2), led(true)]));
  check("off with a callback only removes it from every event", fired === 2);

  // An instrument that leaves: its cleanups, its container.
  const pressure = view("gauge");
  check("an instrument leaves", component.render(plant(5, [tank(2.5), led(true)])));
  check("its cleanups run", log.renders - log.cleanups === 2 && log.initCleanups === 1, JSON.stringify(log));
  check("its container is removed", pressure !== null && !pressure.isConnected && $$(".manyui-instrument-view").length === 2);
  check("its timer and listener are stopped", log.timers === 2);
  check("the others are kept", views[0]?.isConnected && views[2]?.isConnected);

  // Per instrument: a kind the contract lacks, a module that throws, a
  // control in a trait's text; each is text, the others drawn.
  check("more kinds", component.render(plant(6, [tank(2.5), led(true), thermometer, meter, tank(1, "level2", "m\u0007")])));
  await frames();
  const p = (kind, id) => $$(".manyui-instrument").find((item) => item.dataset.kind === kind && (!id || item.textContent.startsWith(id)));
  check("a kind the contract lacks is text, with onError", errors.some((e) => e.code === "instruments.kind" && e.widget === "temp")
    && !view("thermometer") && p("thermometer") && !p("thermometer").classList.contains("manyui-hidden"), JSON.stringify(errors));
  check("a module that throws: text, with onError", errors.some((e) => e.code === "instruments.render" && e.widget === "flow")
    && !view("meter") && !p("meter").classList.contains("manyui-hidden"), JSON.stringify(errors));
  check("a failed render's initialize is cleaned up", log.initializes - log.initCleanups === log.renders - log.cleanups, JSON.stringify(log));
  check("a control in a trait's text: text, no error", $$(".manyui-instrument-view").length === 2
    && p("tank", "Level 2") && !p("tank", "Level 2").classList.contains("manyui-hidden") && !errors.some((e) => e.widget === "level2"));
  check("the others are still drawn", views[0]?.isConnected && views[2]?.isConnected);
  const reported = errors.length;
  component.render(plant(7, [tank(2.5), led(true), thermometer, meter]));
  await frames();
  check("each reported once while it stays", errors.length === reported);
  check("no error but per instrument", errors.every((e) => e.widget));

  // A refused document: nothing drawn, every cleanup run.
  check("a refused document", !component.render({ ...plant(8, [tank(1)]), title: undefined }));
  check("its drawings are gone, cleaned up", !$(".manyui-instrument-view") && log.renders === log.cleanups
    && log.initializes === log.initCleanups, JSON.stringify(log));
  check("then drawn again", component.render(plant(9, [tank(3), led(false)])) && $$(".manyui-instrument-view").length === 2);
  check("from new models", log.models.at(-1)?.get("value") === false && log.renders - log.cleanups === 2);

  // A scheme changed: every instrument is rendered anew in its colours,
  // the former drawings cleaned up; the same scheme again reads the
  // page's colours again (an ancestor's, with "inherit").
  const lastGauge = () => log.models.findLast((m) => m.get("_kind") === "gauge");
  const rangesOf = () => JSON.stringify(lastGauge()?.get("ranges"));
  const coloured = (normal, alarm) => JSON.stringify([{ from: 0, to: 8, color: normal }, { from: 8, to: 10, color: alarm }]);
  check("with a gauge", component.render(plant(10, [tank(3), gauge(4.2), led(false)])) && $$(".manyui-instrument-view").length === 3);
  const gaugeBox = view("gauge");
  const rendered = log.renders;
  component.scheme("light");
  check("light: rendered anew", log.renders === rendered + 3 && log.renders - log.cleanups === 3 && view("gauge") !== gaugeBox
    && !gaugeBox.isConnected, JSON.stringify(log));
  check("light: the light ranges", rangesOf() === coloured("#4e79a7", "#e15759"), rangesOf());
  component.scheme("dark");
  check("dark: the dark ranges", rangesOf() === coloured("#6eaaf0", "#f47a7a"), rangesOf());
  check("dark: rendered anew, the former cleaned up", log.renders === rendered + 6 && log.renders - log.cleanups === 3
    && log.initializes - log.initCleanups === 3, JSON.stringify(log));
  component.scheme("inherit");
  check("inherit: the light palette's ranges, as before", rangesOf() === coloured("#4e79a7", "#e15759"), rangesOf());
  host.style.setProperty("--manyui-tone-warning", "#123456");
  component.scheme("inherit");
  check("inherit again: an ancestor's tone read again", rangesOf() === coloured("#4e79a7", "#123456"), rangesOf());
  host.style.removeProperty("--manyui-tone-warning");
  component.scheme("inherit");
  check("an unchanged draw keeps the drawings", (() => {
    const before = log.renders;
    component.render(plant(11, [tank(3), gauge(4.2), led(false)]));
    return log.renders === before;
  })());

  // Unmount: every cleanup, the stylesheet, nothing left running.
  component.unmount();
  check("unmount runs every cleanup", log.renders === log.cleanups && log.initializes === log.initCleanups, JSON.stringify(log));
  check("unmount removes everything, the stylesheet's link too", host.children.length === 0);
  check("nothing left running", snapshot() === before, `${before} ${snapshot()}`);
  component.unmount();

  // Failures: onError once, the text equivalent, nothing left.
  async function failing(name, instruments, code) {
    const seen = [];
    const loaded = log.renders;
    const failed = mount(host, { manyui, onError: (error) => seen.push(error), instruments });
    failed.render(plant(1, [tank(1.2), gauge(4.2), led(true)]));
    const said = await until(() => seen.length > 0);
    await frames();
    check(`${name}: onError ${code}`, said && seen[0].code === code && seen[0].widget === undefined, JSON.stringify(seen));
    check(`${name}: the text equivalent`, JSON.stringify($$(".manyui-instrument").map((item) => item.textContent)) === JSON.stringify(TEXTS)
      && !$(".manyui-instrument-view") && !$(".manyui-instrument.manyui-hidden"));
    check(`${name}: no stylesheet left`, !$("link"));
    check(`${name}: no module run`, log.renders === loaded);
    failed.render(plant(2, [tank(1.3), led(true)]));
    await frames();
    check(`${name}: reported once`, seen.length === 1, JSON.stringify(seen));
    failed.unmount();
    check(`${name}: unmounted`, host.children.length === 0);
  }
  const fixture = (file) => `/tests/browser/instruments/${file}`;
  await failing("a contract of another version", { ...fake, contract: fixture("contract-version.json") }, "instruments.version");
  await failing("a missing contract", { ...fake, contract: fixture("missing.json") }, "instruments.contract");
  await failing("a contract that is not one", { ...fake, contract: fixture("fake.css") }, "instruments.contract");
  await failing("a missing stylesheet", { ...fake, css: fixture("missing.css") }, "instruments.css");
  await failing("a missing module", { ...fake, module: fixture("missing.js") }, "instruments.module");
  await failing("a module that is no widget", { ...fake, module: "/js/engine.js" }, "instruments.module");
  await failing("isolation in a frame, reserved", { ...fake, isolation: "frame" }, "instruments.isolation");
  await failing("a module on another origin", { ...fake, module: "https://other.example/index.js" }, "instruments.origin");
  await failing("a stylesheet on another origin", { ...fake, css: "https://other.example/index.css" }, "instruments.origin");

  // A module that needs more than the policy allows: dropped, every
  // instrument text, its cleanups run.
  {
    const seen = [];
    const broken = mount(host, { manyui, onError: (error) => seen.push(error), instruments: { ...fake, module: breaker } });
    broken.render(plant(1, [tank(1.2), gauge(4.2), led(true)]));
    const said = await until(() => seen.length > 0);
    await frames();
    const counts = globalThis.violatingAfm;
    check("a module that breaks the policy: onError instruments.policy", said && seen[0]?.code === "instruments.policy", JSON.stringify(seen));
    check("a module that breaks the policy: the violation is its own", violations.some((violation) => violation.source === breaker),
      JSON.stringify(violations));
    check("a module that breaks the policy: the text equivalent", JSON.stringify($$(".manyui-instrument").map((item) => item.textContent)) === JSON.stringify(TEXTS)
      && !$(".manyui-instrument-view") && !$(".manyui-instrument.manyui-hidden"));
    check("a module that breaks the policy: its cleanups run", counts?.renders > 0 && counts.renders === counts.cleanups, JSON.stringify(counts));
    check("a module that breaks the policy: no stylesheet left", !$("link"));
    broken.render(plant(2, [tank(1.3), led(true)]));
    await frames();
    check("a module that breaks the policy: reported once", seen.length === 1 && !$(".manyui-instrument-view"), JSON.stringify(seen));
    broken.unmount();
  }

  // The pinned bundle: a tank, a gauge and a LED drawn by
  // anywidget-instruments-industrial itself.
  if (bundle) {
    const start = snapshot();
    const seen = [];
    const real = mount(host, { manyui, onError: (error) => seen.push(error), instruments: pinned });
    check("bundle: render", real.render(plant(1, [tank(1.2), gauge(4.2), led(true)])));
    check("bundle: drawn by the module", await until(() => $$(".manyui-instrument-view .awi-root").length === 3, 10000), JSON.stringify(seen));
    await frames(5);
    check("bundle: no error", seen.length === 0, JSON.stringify(seen));
    const root = (kind) => $(".awi-root", view(kind));
    for (const kind of ["tank", "gauge", "led"]) {
      check(`bundle: a ${kind} drawn`, root(kind)?.classList.contains(`awi-${kind}`) && root(kind).querySelector("svg") !== null,
        root(kind)?.className);
    }
    check("bundle: its label is the name", $(".awi-label", view("tank"))?.textContent === "Level"
      && $(".awi-label", view("led"))?.textContent === "Pump");
    check("bundle: the value drawn", $(".awi-value", view("tank"))?.textContent.includes("1.2"), $(".awi-value", view("tank"))?.textContent);
    check("bundle: a LED on", root("led")?.classList.contains("awi-on"), root("led")?.className);
    check("bundle: its stylesheet applies", root("tank") !== null && getComputedStyle(root("tank")).display === "inline-flex");
    check("bundle: indicators", ["tank", "gauge", "led"].every((kind) => root(kind)?.classList.contains("awi-indicator")));
    const awi = (kind, name) => (root(kind) ? getComputedStyle(root(kind)).getPropertyValue(name).trim() : null);
    check("bundle: the scheme reaches --awi-*", awi("gauge", "--awi-accent") === "#4e79a7" && awi("gauge", "--awi-danger") === "#e15759"
      && awi("tank", "--awi-alarm-hi") === "#a15c00", `${awi("gauge", "--awi-accent")} ${awi("gauge", "--awi-danger")} ${awi("tank", "--awi-alarm-hi")}`);
    const ranges = $$("path.awi-range", view("gauge"));
    check("bundle: a gauge's ranges in the scheme's colours", ranges.length === 2 && getComputedStyle(ranges[0]).fill === "rgb(78, 121, 167)"
      && getComputedStyle(ranges[1]).fill === "rgb(225, 87, 89)", ranges.map((path) => getComputedStyle(path).fill).join(" "));
    // Light, then dark: the gauge is rendered anew, its ranges in the
    // resolved dark colours, without a new document, and the library's
    // faces and plots become the scheme's.
    const fills = () => $$("path.awi-range", view("gauge")).map((path) => getComputedStyle(path).fill).join(" ");
    const resolved = (name) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${name})`;
      $(".manyui").append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const resolvedRanges = () => `${resolved("--manyui-resolved-range-normal")} ${resolved("--manyui-resolved-range-alarm")}`;
    real.scheme("light");
    check("bundle: light, the light ranges", await until(() => fills() === "rgb(78, 121, 167) rgb(225, 87, 89)"), fills());
    const lightGauge = root("gauge");
    real.scheme("dark");
    check("bundle: dark, the resolved dark ranges", resolvedRanges() === "rgb(110, 170, 240) rgb(244, 122, 122)"
      && await until(() => fills() === resolvedRanges()), `${fills()} / ${resolvedRanges()}`);
    check("bundle: dark, drawn anew", root("gauge") !== null && root("gauge") !== lightGauge && !lightGauge?.isConnected);
    check("bundle: dark reaches --awi-*", awi("gauge", "--awi-face") === "#24272b" && awi("gauge", "--awi-accent") === "#6eaaf0"
      && awi("tank", "--awi-alarm-hi") === "#f0aa3c", `${awi("gauge", "--awi-face")} ${awi("gauge", "--awi-accent")} ${awi("tank", "--awi-alarm-hi")}`);
    check("bundle: dark text on the face", root("gauge") && getComputedStyle(root("gauge")).color === "rgb(236, 238, 241)",
      root("gauge") && getComputedStyle(root("gauge")).color);
    real.scheme("light");
    check("bundle: light again", await until(() => fills() === "rgb(78, 121, 167) rgb(225, 87, 89)") && awi("gauge", "--awi-face") === "#f9fafb",
      `${fills()} ${awi("gauge", "--awi-face")}`);
    // "inherit": an ancestor's tone, read again by scheme("inherit").
    real.scheme("inherit");
    host.style.setProperty("--manyui-tone-warning", "#123456");
    real.scheme("inherit");
    check("bundle: inherit, an ancestor's tone in the ranges", await until(() => fills() === "rgb(78, 121, 167) rgb(18, 52, 86)"), fills());
    host.style.removeProperty("--manyui-tone-warning");
    real.scheme("inherit");
    check("bundle: inherit, the light ranges again", await until(() => fills() === "rgb(78, 121, 167) rgb(225, 87, 89)"), fills());
    check("bundle: the text equivalent stays", JSON.stringify($$(".manyui-instrument").map((item) => item.textContent)) === JSON.stringify(TEXTS)
      && $$(".manyui-instrument").every((item) => item.classList.contains("manyui-hidden")));
    check("bundle: hidden from assistive technology", $$(".manyui-instrument-view").every((box) => box.inert && box.getAttribute("aria-hidden") === "true"));
    // The library checks _heartbeat every second: with 0, never stale.
    await sleep(1500);
    check("bundle: never stale", !$(".awi-stale") && $$(".awi-stale-badge").every((badge) => badge.hidden));
    // A revision: the same container, drawn anew with the new value.
    const tankRoot = root("tank");
    const tankView = view("tank");
    check("bundle: a revision", real.render(plant(2, [tank(3.4), gauge(4.2), led(false)])));
    await frames(5);
    check("bundle: the same container, drawn anew", view("tank") === tankView && root("tank") !== null && root("tank") !== tankRoot
      && !tankRoot?.isConnected && $$(".awi-root", tankView).length === 1);
    check("bundle: the new value drawn", $(".awi-value", view("tank"))?.textContent.includes("3.4"), $(".awi-value", view("tank"))?.textContent);
    check("bundle: the LED off", root("led") && !root("led").classList.contains("awi-on"), root("led")?.className);
    // The gauge leaves: its timer and observer go with it.
    const timers = live.intervals.size;
    const observers = live.observers.size;
    const gaugeView = view("gauge");
    check("bundle: an instrument leaves", real.render(plant(3, [tank(3.4), led(false)])));
    check("bundle: its container is removed", gaugeView !== null && !gaugeView.isConnected && !view("gauge"));
    check("bundle: its timer stops", live.intervals.size === timers - 1, `${timers} ${live.intervals.size}`);
    check("bundle: its observer stops", live.observers.size === observers - 1, `${observers} ${live.observers.size}`);
    // A stack light: its rows follow each revision within a frame or two,
    // in the viewport and out of it, where the library's core view leaves
    // a change undrawn until it is seen again; and no row is cut.
    const states = (value) => value.map((state, index) => `${{ off: "\u25cb", on: "\u25cf", blink: "\u25d0" }[state]} ${STACK_LABELS[index]}: ${state.toUpperCase()}`);
    const rows = () => $$("text.awi-stack-text", view("stacklight")).map((text) => text.textContent);
    const drawnRows = (value) => JSON.stringify(rows()) === JSON.stringify(states(value));
    const aborted = ["on", "off", "off", "off", "off"];
    const execute = ["off", "off", "on", "off", "off"];
    check("bundle: a stack light", real.render(plant(4, [tank(3.4), led(false), stackLight(aborted)])));
    check("bundle: its rows drawn", await until(() => drawnRows(aborted)), JSON.stringify(rows()));
    const cut = () => {
      const box = view("stacklight").getBoundingClientRect();
      return $$("text.awi-stack-text", view("stacklight")).filter((text) => text.getBoundingClientRect().right > box.right + 0.5).map((text) => text.textContent);
    };
    check("bundle: no row cut", rows().length === 5 && cut().length === 0, JSON.stringify(cut()));
    const width = () => Number.parseFloat($(".awi-body", view("stacklight"))?.style.width ?? "0");
    check("bundle: wider than the library's 120 px", width() > 120, String(width()));
    check("bundle: in the viewport, the new rows within two frames", real.render(plant(5, [tank(3.4), led(false), stackLight(execute)]))
      && await frames(2).then(() => drawnRows(execute)), JSON.stringify(rows()));
    // Out of the viewport: its IntersectionObserver has said so.
    host.style.marginTop = "300vh";
    await frames(4);
    await sleep(50);
    check("bundle: out of the viewport", view("stacklight").getBoundingClientRect().top > innerHeight);
    check("bundle: out of the viewport, the new rows within two frames", real.render(plant(6, [tank(3.4), led(false), stackLight(aborted)]))
      && await frames(2).then(() => drawnRows(aborted)), JSON.stringify(rows()));
    check("bundle: and back", real.render(plant(7, [tank(3.4), led(false), stackLight(execute)]))
      && await frames(2).then(() => drawnRows(execute)), JSON.stringify(rows()));
    host.style.marginTop = "";
    await frames(4);
    check("bundle: seen again, the same rows", drawnRows(execute), JSON.stringify(rows()));
    real.unmount();
    check("bundle: unmount removes everything", host.children.length === 0);
    check("bundle: nothing left running", snapshot() === start, `${start} ${snapshot()}`);
  }

  // Kept drawn, for the accessibility tree: the text equivalents are in
  // it, the module's drawings are not.
  const kept = document.getElementById("kept");
  const shown = mount(kept, { manyui, instruments: bundle ? pinned : fake });
  shown.render(plant(1, [tank(1.2), gauge(4.2), led(true)]));
  check("kept: drawn", await until(() => $$(".manyui-instrument-view", kept).length === 3, 10000));
  await frames(5);
  for (const node of $$(".manyui-instrument-view [role], .manyui-instrument-view [aria-label]", kept)) {
    results.hidden.push({ role: node.getAttribute("role"), name: node.getAttribute("aria-label") });
  }

  // No violation of the policy, and the check sees one: an inline style
  // attribute, which style-src 'self' refuses.
  await sleep(100);
  check("no securitypolicyviolation", unexpected().length === 0, JSON.stringify(unexpected()));
  const probe = document.createElement("div");
  probe.setAttribute("style", "color: red");
  document.body.append(probe);
  await sleep(200);
  check("a violation would be seen", unexpected().length === 1, JSON.stringify(unexpected()));
  probe.remove();
} catch (error) {
  results.failed.push(`exception ${error?.stack ?? error}`);
}
document.getElementById("result").textContent = JSON.stringify(results);
