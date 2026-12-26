// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// Runs in the page; writes `{passed, failed: [...], dark, drawn}` into
// #result. The component's scheme: "inherit" by default, the page's
// colours as custom properties on an ancestor and no background of its
// own, as before schemes; "auto", following the page's
// prefers-color-scheme (which tests/scheme.test.mjs emulates light, then
// dark), "light" and "dark" as asked, the `scheme()` setter, the palette
// drawn and its contrast (WCAG 2, AA), and the page's scheme followed as it
// changes, with a stand-in for matchMedia.
import { init } from "/js/engine.js";
import { mount } from "/js/component.js";

const media = window.matchMedia("(prefers-color-scheme: dark)");
const results = { passed: [], failed: [], dark: media.matches, drawn: null };
const frames = (n = 3) =>
  new Promise((resolve) => {
    const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
    step();
  });
function check(name, condition, detail = "") {
  (condition ? results.passed : results.failed).push(condition ? name : `${name} ${detail}`);
}

// WCAG 2 contrast between two computed colours, `rgb(r, g, b)`, the
// second opaque; an alpha in the first is composed over the second.
const channels = (colour) => colour.match(/[\d.]+/g).map(Number);
const over = (top, bottom) => {
  const back = channels(bottom);
  const [r, g, b, a = 1] = channels(top);
  return `rgb(${[r, g, b].map((c, i) => c * a + back[i] * (1 - a)).join(", ")})`;
};
function luminance([r, g, b]) {
  const linear = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}
function contrast(fg, bg) {
  const [high, low] = [luminance(channels(over(fg, bg))), luminance(channels(bg))].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const doc = {
  version: "manyui-document/1",
  screen_id: "node",
  title: "Node n1",
  root: {
    type: "group", id: "g", label: "",
    children: [
      { type: "text", id: "intro", text: "Node n1 is draining." },
      { type: "warning", id: "disk", text: "Disk 2 is failing." },
      { type: "link", id: "back", label: "Nodes", target: { route: "nodes" } },
      { type: "status", id: "phase", label: "Phase", value: "Draining", tone: "caution" },
      { type: "status", id: "ready", label: "Ready", value: "yes", tone: "positive" },
      { type: "status", id: "down", label: "Link", value: "down", tone: "critical" },
      { type: "status", id: "role", label: "Role", value: "worker", tone: "neutral" },
      {
        type: "table", id: "events",
        columns: [{ header: "Time", align: "start" }, { header: "Message", align: "start" }],
        rows: [{ id: "e1", cells: ["12:00", "Drain started"] }, { id: "e2", cells: ["12:01", "Pods moved"] }],
      },
      { type: "untrusted", id: "log", label: "Run log", lines: ["drained"] },
    ],
  },
};

const DARK = {
  background: "rgb(24, 26, 29)", text: "rgb(236, 238, 241)", accent: "#6eaaf0", warning: "rgb(244, 122, 122)",
};
const LIGHT = { background: "rgb(255, 255, 255)", text: "rgb(28, 30, 33)", accent: "#4e79a7", warning: "rgb(225, 87, 89)" };

try {
  const manyui = await init("/target/wasm32-unknown-unknown/release/manyui_web.wasm");
  const host = document.getElementById("host");
  const $ = (selector) => host.querySelector(selector);
  const $$ = (selector) => [...host.querySelectorAll(selector)];
  const root = () => $(".manyui");
  const style = () => getComputedStyle(root());
  const tone = (name) => style().getPropertyValue(name).trim();
  // A property's colour as the browser computes it, through the CSSOM.
  const colour = (name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    root().append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };

  // What a scheme draws: the root, the text, the tones as marks, the
  // focused row, the link; each pair at its WCAG AA threshold.
  function drawn(name, want, { aa }) {
    const s = style();
    check(`${name}: data-scheme`, root().dataset.scheme === name, root().dataset.scheme);
    check(`${name}: color-scheme`, s.colorScheme === name, s.colorScheme);
    check(`${name}: the background`, s.backgroundColor === want.background, s.backgroundColor);
    check(`${name}: the text`, s.color === want.text, s.color);
    check(`${name}: the accent`, tone("--manyui-tone-accent") === want.accent, tone("--manyui-tone-accent"));
    check(`${name}: the ranges follow`, tone("--manyui-range-normal") === want.accent, tone("--manyui-range-normal"));
    const warning = getComputedStyle($(".manyui-warning strong")).color;
    check(`${name}: the warning`, warning === want.warning, warning);
    const statuses = $$(".manyui-status").map((status) => getComputedStyle(status).borderInlineStartColor);
    check(`${name}: four status tones`, new Set(statuses).size === 4, statuses.join(" "));
    if (!aa) return;
    const bg = s.backgroundColor;
    check(`${name}: text 4.5:1`, contrast(s.color, bg) >= 4.5, contrast(s.color, bg).toFixed(2));
    check(`${name}: warning text 4.5:1`, contrast(warning, bg) >= 4.5, contrast(warning, bg).toFixed(2));
    const link = getComputedStyle($(".manyui-link")).color;
    check(`${name}: link 4.5:1`, contrast(link, bg) >= 4.5, `${link} ${contrast(link, bg).toFixed(2)}`);
    for (const [index, colour] of statuses.entries()) {
      check(`${name}: status tone ${index} 3:1`, contrast(colour, bg) >= 3, `${colour} ${contrast(colour, bg).toFixed(2)}`);
    }
    const untrusted = getComputedStyle($(".manyui-untrusted"));
    const behind = over(untrusted.backgroundColor, bg);
    check(`${name}: untrusted text on its background 4.5:1`, contrast(untrusted.color, behind) >= 4.5,
      `${untrusted.color} ${behind}`);
    for (const ring of ["--manyui-selection", "--manyui-focus-ring", "--manyui-tone-accent"]) {
      check(`${name}: ${ring} 3:1`, contrast(colour(ring), bg) >= 3, `${colour(ring)} ${contrast(colour(ring), bg).toFixed(2)}`);
    }
    const frame = colour("--manyui-frame-fill");
    check(`${name}: text on the frame fill 4.5:1`, contrast(s.color, frame) >= 4.5, frame);
  }

  // The default, "inherit": the page's colours, read from an ancestor's
  // custom properties, else the light palette's; no data-scheme, no
  // background, the page's text colour, as before schemes.
  const component = mount(host, { manyui });
  check("render", component.render(doc));
  await frames();
  const caution = () => getComputedStyle($(".manyui-status-caution")).borderInlineStartColor;
  const inherits = (when) => {
    check(`${when}: no data-scheme`, root().getAttribute("data-scheme") === null, root().getAttribute("data-scheme"));
    check(`${when}: no background of its own`, style().backgroundColor === "rgba(0, 0, 0, 0)", style().backgroundColor);
    check(`${when}: the page's text colour`, style().color === getComputedStyle(host).color, `${style().color} ${getComputedStyle(host).color}`);
    check(`${when}: no color-scheme of its own`, style().colorScheme === getComputedStyle(host).colorScheme, style().colorScheme);
  };
  inherits("inherit");
  check("inherit: the light palette as fallback", caution() === "rgb(161, 92, 0)"
    && tone("--manyui-resolved-range-normal") === "#4e79a7" && getComputedStyle($(".manyui-warning strong")).color === LIGHT.warning, caution());
  // An ancestor's custom properties and text colour, as an app's own theme
  // sets them, through the CSSOM.
  host.style.setProperty("--manyui-tone-caution", "#123456");
  host.style.setProperty("--manyui-tone-accent", "#0a0b0c");
  host.style.setProperty("--manyui-frame-fill", "#202122");
  host.style.setProperty("color", "rgb(1, 2, 3)");
  check("inherit: an ancestor's tone", caution() === "rgb(18, 52, 86)", caution());
  check("inherit: an ancestor's accent reaches the ranges", tone("--manyui-resolved-tone-accent") === "#0a0b0c"
    && tone("--manyui-resolved-range-normal") === "#0a0b0c", tone("--manyui-resolved-range-normal"));
  check("inherit: an ancestor's other colours", colour("--manyui-frame-fill") === "rgb(32, 33, 34)", colour("--manyui-frame-fill"));
  check("inherit: an ancestor's text colour", style().color === "rgb(1, 2, 3)", style().color);
  inherits("inherit, the page themed");
  // An explicit scheme is the component's own: the ancestor's are not read.
  component.scheme("light");
  check("light: the ancestor's tone is not read", caution() === "rgb(161, 92, 0)" && style().color === LIGHT.text, caution());
  component.scheme("inherit");
  check("inherit again: the ancestor's tone", caution() === "rgb(18, 52, 86)", caution());
  inherits("inherit again");
  for (const name of ["--manyui-tone-caution", "--manyui-tone-accent", "--manyui-frame-fill", "color"]) {
    host.style.removeProperty(name);
  }

  // "auto": the page's scheme.
  component.scheme("auto");
  results.drawn = root().dataset.scheme;
  check("auto follows the page", root().dataset.scheme === (media.matches ? "dark" : "light"), root().dataset.scheme);
  drawn(media.matches ? "dark" : "light", media.matches ? DARK : LIGHT, { aa: media.matches });

  // The setter: dark, light, auto and inherit again; the document stays
  // drawn.
  const table = $(".manyui-table");
  component.scheme("dark");
  drawn("dark", DARK, { aa: true });
  check("the setter keeps the drawing", table !== null && $(".manyui-table") === table);
  component.scheme("light");
  drawn("light", LIGHT, { aa: false });
  component.scheme("auto");
  check("back to auto", root().dataset.scheme === (media.matches ? "dark" : "light"));
  component.scheme("inherit");
  inherits("back to inherit");
  const refuses = (value) => {
    try {
      component.scheme(value);
      return false;
    } catch {
      return true;
    }
  };
  check("an unknown scheme throws", refuses("sepia") && refuses(undefined) && refuses(true));
  component.unmount();
  component.scheme("dark");
  check("nothing once unmounted", host.children.length === 0);

  // An option.
  const throws = (scheme) => {
    try {
      mount(host, { manyui, scheme }).unmount();
      return false;
    } catch {
      return host.children.length === 0;
    }
  };
  check("an unknown scheme option throws", throws("sepia") && throws("") && throws("Auto"));
  const dark = mount(host, { manyui, scheme: "dark" });
  check("the option: dark before any document", root()?.dataset.scheme === "dark");
  dark.render(doc);
  drawn("dark", DARK, { aa: true });
  dark.unmount();

  // The page's scheme as it changes, with a stand-in for matchMedia; its
  // listener only while "auto", and gone on unmount.
  const original = window.matchMedia;
  const fake = new EventTarget();
  fake.matches = false;
  let listening = 0;
  fake.addEventListener = (type, listener) => {
    if (type === "change") listening++;
    EventTarget.prototype.addEventListener.call(fake, type, listener);
  };
  fake.removeEventListener = (type, listener) => {
    if (type === "change") listening--;
    EventTarget.prototype.removeEventListener.call(fake, type, listener);
  };
  window.matchMedia = () => fake;
  try {
    const inherit = mount(host, { manyui });
    check("inherit does not listen", listening === 0, String(listening));
    inherit.unmount();
    const auto = mount(host, { manyui, scheme: "auto" });
    auto.render(doc);
    check("auto: light while the page is", root().dataset.scheme === "light" && listening === 1, String(listening));
    fake.matches = true;
    fake.dispatchEvent(new Event("change"));
    check("auto: dark once the page is", root().dataset.scheme === "dark" && style().backgroundColor === DARK.background);
    fake.matches = false;
    fake.dispatchEvent(new Event("change"));
    check("auto: light again", root().dataset.scheme === "light");
    auto.scheme("dark");
    check("no listener but for auto", listening === 0, String(listening));
    auto.scheme("inherit");
    check("nor for inherit", listening === 0 && root().getAttribute("data-scheme") === null, String(listening));
    fake.matches = true;
    fake.dispatchEvent(new Event("change"));
    auto.scheme("auto");
    check("auto again reads the page", root().dataset.scheme === "dark" && listening === 1);
    auto.unmount();
    check("no listener after unmount", listening === 0, String(listening));
    const fixed = mount(host, { manyui, scheme: "light" });
    check("a fixed scheme does not listen", listening === 0);
    fixed.unmount();
  } finally {
    window.matchMedia = original;
  }
} catch (error) {
  results.failed.push(`exception: ${error}`);
}
document.getElementById("result").textContent = JSON.stringify(results);
