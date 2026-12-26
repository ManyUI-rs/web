// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// The component's schemes. In node, from ts/manyui-web.css: by default
// ("inherit") the root sets no colour of its own and paints nothing, and
// every fallback is the light palette's value, so that a page that sets
// nothing looks as before schemes; the dark palette sets only properties
// the light one sets, so that a host knows every name, and its pairs meet
// WCAG 2 AA (text 4.5:1, marks 3:1), the instruments' --awi-* mapping too.
// In headless Chromium, under a strict CSP, tests/browser/scheme.html with
// prefers-color-scheme emulated light, then dark. The browser part needs the built page code and the
// release .wasm:
//   sh scripts/build-ts.sh
//   cargo build --release --target wasm32-unknown-unknown
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chrome, run, serve } from "./harness.mjs";

const css = await readFile(new URL("../ts/manyui-web.css", import.meta.url), "utf8");

const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** A rule's declarations, as written, its selector given whole. */
function body(selector) {
  const start = plain.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `no rule ${selector}`);
  return plain.slice(plain.indexOf("{", start) + 1, plain.indexOf("}", start));
}

/** The custom properties a rule sets, by name. */
function block(selector) {
  return new Map([...body(selector).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}

const base = block(".manyui");
const light = block(".manyui[data-scheme]");
const dark = block('.manyui[data-scheme="dark"]');
const awiLight = block(".manyui .manyui-instrument-view .awi-root");
const awiDark = block('.manyui[data-scheme="dark"] .manyui-instrument-view .awi-root');

/**
 * A property's value where `scopes` set what they hold, as the cascade
 * gives it: `var(--name)` and `var(--name, fallback)` followed, the
 * fallback where no scope sets the name, then the colour.
 */
function resolve(value, ...scopes) {
  for (let i = 0; i < 16; i++) {
    if (!value.startsWith("var(") || !value.endsWith(")")) break;
    const inner = value.slice(4, -1);
    let depth = 0;
    let comma = -1;
    for (let at = 0; at < inner.length && comma < 0; at++) {
      if (inner[at] === "(") depth++;
      if (inner[at] === ")") depth--;
      if (inner[at] === "," && depth === 0) comma = at;
    }
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const found = scopes.find((scope) => scope.has(name));
    if (found) {
      value = found.get(name);
    } else {
      assert.ok(comma >= 0, `${name} is not set and has no fallback`);
      value = inner.slice(comma + 1).trim();
    }
  }
  return value;
}

function luminance(hex) {
  const match = hex.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  assert.ok(match, `${hex} is not a #rgb or #rrggbb colour`);
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16) / 255);
  const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const TEXT = 4.5;
const MARK = 3;

test("by default the root sets no colour and paints nothing", () => {
  for (const name of base.keys()) {
    assert.ok(name.startsWith("--manyui-resolved-"), `.manyui sets ${name}, which would hide an ancestor's`);
  }
  const declared = body(".manyui");
  assert.doesNotMatch(declared, /(^|[;\s])(background|color-scheme)\s*:/, ".manyui paints or sets a color-scheme");
  assert.match(declared, /(^|[;\s])color\s*:\s*inherit\s*;/, ".manyui takes the page's text colour");
  assert.ok(body(".manyui[data-scheme]").includes("background: var(--manyui-background)"), "an explicit scheme paints");
});

test("the fallbacks are the light palette, as before schemes", () => {
  // With nothing set by the page, each resolved tone is the light value.
  for (const [name, value] of base) {
    const own = name.replace("--manyui-resolved-", "--manyui-");
    assert.ok(light.has(own), `${own} is not in the light palette`);
    assert.equal(resolve(value, base), resolve(light.get(own), light), `${name} falls back to another colour than ${own}'s`);
    // And under an explicit scheme, the scheme's.
    assert.equal(resolve(value, dark, light, base), resolve(dark.get(own) ?? light.get(own), dark, light), `${name} in dark`);
  }
  // Every rule's fallback for a palette name is its light value.
  let checked = 0;
  for (const [, name, fallback] of plain.matchAll(/var\((--manyui-[\w-]+),\s*([^()]+?)\)/g)) {
    if (!light.has(name)) continue;
    assert.equal(fallback.trim(), light.get(name), `the fallback of ${name}`);
    checked++;
  }
  assert.ok(checked >= 20, `only ${checked} fallbacks checked`);
  // Outside the explicit palettes, the rules read the resolved tones,
  // never a tone or range without a fallback, which a page that sets
  // nothing would leave unset.
  const rules = [".manyui[data-scheme]", '.manyui[data-scheme="dark"]'].reduce((text, selector) => text.replace(body(selector), ""), plain);
  for (const [, name] of rules.matchAll(/var\((--manyui-(?:tone|range)-[\w-]+)\)/g)) {
    assert.fail(`a rule reads ${name} without a fallback`);
  }
});

test("the dark palette sets only names the light one sets", () => {
  for (const name of dark.keys()) assert.ok(light.has(name), `${name} is dark only`);
  assert.ok(dark.size >= 15, `only ${dark.size} properties in dark`);
  for (const name of ["--manyui-background", "--manyui-text", "--manyui-tone-accent", "--manyui-tone-warning", "--manyui-selection"]) {
    assert.ok(dark.has(name), `${name} is not set in dark`);
  }
});

test("the dark palette meets WCAG AA", () => {
  const colour = (name) => resolve(`var(${name})`, dark, light, base);
  const background = colour("--manyui-background");
  const frame = colour("--manyui-frame-fill");
  for (const name of ["--manyui-text", "--manyui-link", "--manyui-tone-warning", "--manyui-tone-critical"]) {
    assert.ok(contrast(colour(name), background) >= TEXT, `${name} on the background: ${contrast(colour(name), background).toFixed(2)}`);
    assert.ok(contrast(colour(name), frame) >= TEXT, `${name} on the frame fill: ${contrast(colour(name), frame).toFixed(2)}`);
  }
  for (const name of [
    "--manyui-tone-neutral", "--manyui-tone-positive", "--manyui-tone-caution", "--manyui-tone-accent",
    "--manyui-range-normal", "--manyui-range-warning", "--manyui-range-alarm", "--manyui-selection", "--manyui-focus-ring",
  ]) {
    assert.ok(contrast(colour(name), background) >= MARK, `${name} on the background: ${contrast(colour(name), background).toFixed(2)}`);
    assert.ok(contrast(colour(name), frame) >= MARK, `${name} on the frame fill: ${contrast(colour(name), frame).toFixed(2)}`);
  }
  // The selection's inner ring is drawn on the outer one.
  assert.ok(contrast(colour("--manyui-selection-inner"), colour("--manyui-selection")) >= MARK);
  assert.equal(colour("--manyui-tile-separator"), background, "files are set apart in the background's colour");
});

test("the light palette's marks are at least 3:1 on its background", () => {
  const colour = (name) => resolve(`var(${name})`, light, base);
  const background = colour("--manyui-background");
  assert.ok(contrast(colour("--manyui-text"), background) >= TEXT);
  for (const name of [
    "--manyui-tone-neutral", "--manyui-tone-warning", "--manyui-tone-positive", "--manyui-tone-caution", "--manyui-tone-accent",
    "--manyui-selection",
  ]) {
    assert.ok(contrast(colour(name), background) >= MARK, `${name}: ${contrast(colour(name), background).toFixed(2)}`);
  }
});

test("the instruments read well on dark", () => {
  // The library draws its text in --awi-fg, which is the text colour.
  assert.equal(awiLight.get("--awi-fg"), "currentColor");
  const scopes = [awiDark, awiLight, dark, light, base];
  const colour = (name) => (name === "--awi-fg" ? resolve("var(--manyui-text)", dark, light) : resolve(`var(${name})`, ...scopes));
  const background = resolve("var(--manyui-background)", dark, light);
  const pairs = [
    ["--awi-fg", "--awi-face", TEXT], ["--awi-fg", "--awi-plot-bg", TEXT],
    ["--awi-muted", "--awi-face", TEXT], ["--awi-muted", "--awi-plot-bg", TEXT],
    ["--awi-face-stroke", "--awi-face", MARK], ["--awi-fill", "--awi-track", MARK], ["--awi-accent", "--awi-face", MARK],
    ["--awi-ok", "--awi-face", MARK], ["--awi-warn", "--awi-face", MARK], ["--awi-danger", "--awi-face", MARK],
    ["--awi-alarm-hi", "--awi-face", MARK], ["--awi-alarm-hihi", "--awi-face", MARK],
  ];
  for (const [fg, bg, least] of pairs) {
    assert.ok(contrast(colour(fg), colour(bg)) >= least, `${fg} on ${bg}: ${contrast(colour(fg), colour(bg)).toFixed(2)}`);
  }
  assert.ok(contrast(colour("--awi-face-stroke"), background) >= MARK, "the face's outline on the background");
  for (const name of ["--awi-face", "--awi-plot-bg", "--awi-track", "--awi-knob"]) {
    assert.ok(awiDark.has(name), `${name} keeps the library's light colour in dark`);
  }
});

for (const colorScheme of ["light", "dark"]) {
  test(`the scheme in a browser, the page ${colorScheme}, under a strict CSP`, async (t) => {
    const binary = await chrome();
    if (!binary) {
      t.skip("no Chromium headless shell");
      return;
    }
    const server = await serve();
    try {
      const url = `http://127.0.0.1:${server.address().port}/tests/browser/scheme.html`;
      const results = JSON.parse(await run(binary, url, 'document.getElementById("result").textContent', { colorScheme }));
      assert.deepEqual(results.failed, [], `passed: ${results.passed.length}`);
      assert.equal(results.dark, colorScheme === "dark", "the emulated scheme");
      assert.equal(results.drawn, colorScheme, "auto draws the page's scheme");
      assert.ok(results.passed.length >= 60, `only ${results.passed.length} checks ran`);
    } finally {
      server.close();
    }
  });
}
