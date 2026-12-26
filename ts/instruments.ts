/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */

// The host of anywidget-instruments' own front end, for the component
// (MUI-056, the web host for AFM modules). The component draws each
// instrument with the module the host pins and serves on its own origin,
// and its text equivalent otherwise, or on any failure.
//
// - The contract is fetched first, and checked before any of the host's
//   code runs: `format` 1, the `version` that manyui-core pins, the kinds
//   among its widgets that are not abstract.
// - The stylesheet is a `<link rel="stylesheet">` to the host's URL, never
//   injected text, so that `style-src 'self'` holds.
// - The module is `import()`ed from the host's URL. A document never names
//   a module, a stylesheet or a colour.
// - Each instrument gets its own AFM model over the traits manyui-core
//   validated: `get`, `on` and `off` work; `set`, `save_changes` and `send`
//   do nothing and never throw (display only, stage 1); `widget_manager` is
//   undefined; `_heartbeat` is 0 and `_session` empty, so that the library's
//   stale-data detection stays off. The model holds the traits and its
//   listeners only: nothing of the component, the engine or the host's
//   requests.
// - A new revision changes the model's traits and fires their change
//   events; the model and the container are kept. If any trait changed,
//   the module renders again in the container, its former render cleaned
//   up first: the library's core view leaves a change undrawn while it is
//   out of the viewport, and a drawing must never disagree with its text.
//   An instrument that leaves the document, and every one on unmount, has
//   the cleanup that `render` (and `initialize`) returned called, and its
//   container removed.
// - A stack light is given a `size` wide enough for its rows' labels.

import type { Refusal } from "./engine.js";

/** A range's role, never a colour (MUI-056). */
export type RangeRole = "normal" | "warning" | "alarm";

/** The CSS colour each role is drawn in, from the component's scheme. */
export type RangeColours = Record<RangeRole, string>;

/** The `instrument` widget of `manyui-document/1`, as the engine validated it. */
export interface InstrumentWidget {
  type: "instrument";
  id: string;
  kind: string;
  name: string;
  text: string;
  display?: string;
  ranges?: { from: number; to: number; role: RangeRole }[];
  traits?: Record<string, unknown>;
}

/** A concrete widget of the contract: its kind and its traits' defaults. */
export interface ContractWidget {
  kind: string;
  defaults: Record<string, unknown>;
}

/** The contract read, or why it is refused. */
export type ContractRead =
  | { ok: true; kinds: Map<string, ContractWidget> }
  | { ok: false; code: "instruments.contract" | "instruments.version" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Read a `contract.json`: `format` must be 1 and `version` equal to
 * `version`, the one manyui-core pins; the kinds are those of its widgets
 * that are not abstract, with their traits' defaults.
 */
export function readContract(json: unknown, version: string): ContractRead {
  const widgets = isRecord(json) ? json.widgets : undefined;
  if (!isRecord(json) || json.format !== 1 || !isRecord(widgets)) {
    return { ok: false, code: "instruments.contract" };
  }
  if (json.version !== version) {
    return { ok: false, code: "instruments.version" };
  }
  const kinds = new Map<string, ContractWidget>();
  for (const widget of Object.values(widgets)) {
    if (!isRecord(widget) || widget.abstract !== false) continue;
    const { kind, traits } = widget;
    if (typeof kind !== "string" || !kind || !isRecord(traits)) continue;
    const defaults: Record<string, unknown> = {};
    for (const [name, spec] of Object.entries(traits)) {
      defaults[name] = isRecord(spec) ? spec.default : undefined;
    }
    kinds.set(kind, { kind, defaults });
  }
  if (kinds.size === 0) {
    return { ok: false, code: "instruments.contract" };
  }
  return { ok: true, kinds };
}

/** The width of a text in CSS pixels, in the font it is drawn in. */
export type Measure = (text: string) => number;

/**
 * A stack light's rows, as anywidget-instruments-industrial draws them: in
 * bold 10 px, in the library's font, to the right of a 40 px column that
 * starts at 8 px; the buzzer's word in a row of its own.
 */
const STACK_FONT = '700 10px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

let measured: Measure | null = null;

/** Measured on a canvas in the rows' font; estimated without one. */
function measure(): Measure {
  if (measured) return measured;
  const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (context) {
    context.font = STACK_FONT;
    measured = (text) => context.measureText(text).width;
  } else {
    measured = (text) => [...text].length * 7;
  }
  return measured;
}

/** The widest a stack light is made, in CSS pixels: wider rows scroll. */
const STACK_MAX_WIDTH = 1024;

/**
 * A stack light's `size`: the contract's height, and a width that holds its
 * widest row, or the contract's width if wider. The library draws its rows
 * at a fixed size (120 × 200 by default), which cuts a label longer than a
 * colour name; the size is the renderer's, never the document's (MUI-056).
 */
export function stackLightSize(traits: Record<string, unknown>, contract: ContractWidget, width: Measure): [number, number] {
  const size = contract.defaults.size;
  const [w, h]: number[] =
    Array.isArray(size) && size.length >= 2 && size.every((n) => typeof n === "number" && n > 0) ? size : [120, 200];
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const tiers = Array.isArray(traits.tiers) ? list(traits.tiers) : list(contract.defaults.tiers);
  const labels = list(traits.labels);
  // The column is 40 px from a width of 115 px, its rows 6 px to its right,
  // the buzzer's 16 px; each row as wide as its widest state.
  let widest = 0;
  tiers.forEach((colour, index) => {
    const text = labels[index];
    const label = typeof text === "string" && text ? text : String(colour);
    widest = Math.max(widest, 54 + width(`\u25d0 ${label}: BLINK`));
  });
  if (traits.buzzer === true) widest = Math.max(widest, 64 + width("\u266a BUZZER"));
  // A margin for the font the page resolves.
  const needed = Math.ceil(widest + 8);
  return [Math.min(STACK_MAX_WIDTH, Math.max(w, needed)), h];
}

/**
 * The traits of an instrument's model: the document's, which manyui-core
 * validated, then those the host writes. `label` is the document's `name`;
 * `mode` is "indicator"; `_heartbeat` is 0 and `_session` empty; the ranges
 * by role become the module's `ranges`, coloured from `colours`, when the
 * kind has that trait. A role without a colour is drawn as the library
 * draws a range. A stack light gets a `size` that holds its rows
 * (`stackLightSize`, with `width` measuring them).
 */
export function instrumentTraits(
  widget: InstrumentWidget,
  contract: ContractWidget,
  colours: RangeColours,
  width: Measure = measure(),
): Record<string, unknown> {
  const traits: Record<string, unknown> = { ...widget.traits };
  traits._kind = widget.kind;
  traits.label = widget.name;
  traits.mode = "indicator";
  traits._heartbeat = 0;
  traits._session = "";
  if (Object.hasOwn(contract.defaults, "ranges")) {
    traits.ranges = (widget.ranges ?? []).map(({ from, to, role }) =>
      colours[role] ? { from, to, color: colours[role] } : { from, to },
    );
  }
  if (widget.kind === "stacklight") {
    traits.size = stackLightSize(traits, contract, width);
  }
  return traits;
}

/** A listener of the model, as AFM modules give them. */
export type Handler = (...args: unknown[]) => void;

/** The same JSON value: numbers, strings, booleans, null, arrays, objects. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => same(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  return false;
}

/**
 * An instrument's AFM model (the anywidget front-end module interface):
 * the traits, read only. `set`, `save_changes` and `send` do nothing in
 * stage 1, since nothing leaves an instrument; they never throw, because
 * the library's pointer handlers call them.
 */
export class InstrumentModel {
  #traits: Record<string, unknown>;
  #defaults: Record<string, unknown>;
  #handlers = new Map<string, Handler[]>();
  /** Only Jupyter has a widget manager; this host has none. */
  readonly widget_manager: undefined = undefined;

  /** `defaults` answer `get` for the traits the document leaves out. */
  constructor(traits: Record<string, unknown>, defaults: Record<string, unknown> = {}) {
    this.#traits = { ...traits };
    // Each model its own copy: a module never shares a value between two.
    this.#defaults = structuredClone(defaults);
  }

  get(name: string): unknown {
    if (Object.hasOwn(this.#traits, name)) return this.#traits[name];
    return Object.hasOwn(this.#defaults, name) ? this.#defaults[name] : undefined;
  }

  set(_name: string, _value: unknown): void {}

  save_changes(): void {}

  send(_content?: unknown, _callbacks?: unknown, _buffers?: unknown): void {}

  /** Listen to `event` (`change:<trait>`, `change`, `msg:custom`, …). */
  on(event: string, callback: Handler): void {
    if (typeof event !== "string" || typeof callback !== "function") return;
    for (const name of event.split(/\s+/)) {
      if (!name) continue;
      const handlers = this.#handlers.get(name);
      if (handlers) handlers.push(callback);
      else this.#handlers.set(name, [callback]);
    }
  }

  /**
   * Stop listening: `callback` on `event`; every listener of `event`
   * without a callback; `callback` on every event without an event; every
   * listener with neither.
   */
  off(event?: string | null, callback?: Handler | null): void {
    const names = typeof event === "string" ? event.split(/\s+/).filter(Boolean) : [...this.#handlers.keys()];
    for (const name of names) {
      if (typeof callback !== "function") {
        this.#handlers.delete(name);
        continue;
      }
      const handlers = this.#handlers.get(name)?.filter((handler) => handler !== callback);
      if (handlers?.length) this.#handlers.set(name, handlers);
      else this.#handlers.delete(name);
    }
  }

  /**
   * The traits of a new revision: each trait that changed (or left, and so
   * reads its default) fires `change:<trait>` with the model and its value,
   * then `change` fires once. A trait unchanged keeps its value, the same
   * object, so that the module does not read it again. Returns the names
   * changed.
   */
  update(traits: Record<string, unknown>): string[] {
    const changed: string[] = [];
    const next: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(traits)) {
      if (Object.hasOwn(this.#traits, name) && same(this.#traits[name], value)) {
        next[name] = this.#traits[name];
      } else {
        next[name] = value;
        changed.push(name);
      }
    }
    for (const name of Object.keys(this.#traits)) {
      if (!Object.hasOwn(traits, name)) changed.push(name);
    }
    this.#traits = next;
    for (const name of changed) this.#emit(`change:${name}`, this, this.get(name));
    if (changed.length) this.#emit("change", this);
    return changed;
  }

  /** Drop every listener: the model is gone. */
  close(): void {
    this.#handlers.clear();
  }

  #emit(event: string, ...args: unknown[]): void {
    // A copy: a listener may call `off`.
    for (const handler of [...(this.#handlers.get(event) ?? [])]) {
      try {
        handler(...args);
      } catch (error) {
        // The module's mistake, reported as an uncaught error, never the
        // component's draw stopped.
        globalThis.reportError?.(error);
      }
    }
  }
}

/** A control in a trait's text: the module would draw it raw (MUI-057). */
function holdsControl(value: unknown): boolean {
  if (typeof value === "string") return /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value);
  if (Array.isArray(value)) return value.some(holdsControl);
  if (isRecord(value)) return Object.values(value).some(holdsControl);
  return false;
}

/** An AFM module's widget: `render` and, if it has one, `initialize`. */
interface Definition {
  render(props: { model: InstrumentModel; el: HTMLElement }): unknown;
  initialize?(props: { model: InstrumentModel }): unknown;
}

/** The widget an AFM module exports: by default, or as a factory, or named. */
async function definitionOf(module: unknown): Promise<Definition | null> {
  if (typeof module !== "object" || module === null) return null;
  const namespace = module as Record<string, unknown>;
  let definition: unknown = namespace.default ?? namespace;
  if (typeof definition === "function") {
    definition = await (definition as () => unknown)();
  }
  if (typeof definition !== "object" || definition === null) return null;
  const widget = definition as Record<string, unknown>;
  if (typeof widget.render !== "function") return null;
  if (widget.initialize !== undefined && typeof widget.initialize !== "function") return null;
  return widget as unknown as Definition;
}

const thenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

/**
 * `call`, then `next` with what it returned, or with what its promise gave;
 * `failed` if it throws or its promise rejects.
 */
function step(call: () => unknown, next: (value: unknown) => void, failed: () => void): void {
  let value: unknown;
  try {
    value = call();
  } catch {
    failed();
    return;
  }
  if (thenable(value)) value.then(next, failed);
  else next(value);
}

/** One instrument drawn by the module. */
class View {
  readonly kind: string;
  readonly container: HTMLDivElement;
  readonly model: InstrumentModel;
  closed = false;
  /** Given to the page: a later failure draws the text equivalent again. */
  drawn = false;
  /** The cleanups of `initialize`. */
  #cleanups: (() => void)[] = [];
  /** The cleanup of the current `render`. */
  #painted: (() => void) | null = null;
  /** Each `render` its own: a late answer of an earlier one is cleaned up. */
  #renders = 0;

  constructor(kind: string, container: HTMLDivElement, model: InstrumentModel) {
    this.kind = kind;
    this.container = container;
    this.model = model;
  }

  /** A cleanup `initialize` returned, if a function. */
  add(cleanup: unknown): void {
    if (typeof cleanup !== "function") return;
    if (this.closed) run(cleanup as () => void);
    else this.#cleanups.push(cleanup as () => void);
  }

  /**
   * `render` in the container, the previous render's cleanup run and its
   * elements removed first. `failed` if it throws or its promise rejects.
   */
  paint(definition: Definition, failed: () => void): void {
    if (this.closed) return;
    const render = ++this.#renders;
    this.#unpaint();
    step(
      () => definition.render({ model: this.model, el: this.container }),
      (cleanup) => {
        if (typeof cleanup !== "function") return;
        if (this.closed || render !== this.#renders) run(cleanup as () => void);
        else this.#painted = cleanup as () => void;
      },
      () => {
        if (render === this.#renders) failed();
      },
    );
  }

  #unpaint(): void {
    const cleanup = this.#painted;
    this.#painted = null;
    if (cleanup) run(cleanup);
    this.container.replaceChildren();
  }

  /** The cleanups, the render's first; then its listeners and container go. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.#unpaint();
    for (const cleanup of this.#cleanups.reverse()) run(cleanup);
    this.#cleanups = [];
    this.model.close();
    this.container.remove();
  }
}

function run(cleanup: () => void): void {
  try {
    cleanup();
  } catch (error) {
    globalThis.reportError?.(error);
  }
}

/** What the component gives the host. */
export interface HostOptions {
  /** Absolute URLs on the page's origin. */
  files: { module: string; css: string; contract: string };
  /** The contract version manyui-core pins (`ManyUI.instrumentContract`). */
  version: string | null;
  /** Why the option is refused before anything loads, if it is. */
  refused?: string;
  /** Where the stylesheet's `<link>` goes: the component's element. */
  element: HTMLElement;
  /** A failure: the instruments concerned are drawn as text. */
  onError: (refusal: Refusal) => void;
  /** The bundle is loaded, or an instrument failed late: draw again. */
  onRedraw: () => void;
}

/**
 * The instruments of one component. Nothing is fetched until a document
 * holding an instrument is drawn; then the contract, the stylesheet and the
 * module, once. Until they are loaded, and for good after any failure,
 * `view` gives null and the component draws the text equivalent.
 */
export class InstrumentHost {
  #options: HostOptions;
  #state: "idle" | "loading" | "ready" | "failed" = "idle";
  #kinds = new Map<string, ContractWidget>();
  #definition: Definition | null = null;
  #link: HTMLLinkElement | null = null;
  /** The instruments drawn by the module, by widget ID. */
  #views = new Map<string, View>();
  /** The instruments of the draw in progress. */
  #seen = new Set<string>();
  /** Instruments that failed, drawn as text until they leave the document. */
  #failed = new Set<string>();
  #closed = false;
  /** The module broke the page's policy while it loaded. */
  #violated = false;
  /**
   * The page's policy refused something the module did: it needs more than
   * the component's policy allows, so it is dropped and every instrument is
   * drawn as text (`instruments.policy`).
   */
  #policy = (event: SecurityPolicyViolationEvent): void => {
    if (event.sourceFile !== this.#options.files.module) return;
    if (this.#state === "loading") {
      this.#violated = true;
      return;
    }
    if (this.#state !== "ready") return;
    this.#state = "failed";
    this.clear();
    this.#unlisten();
    this.#options.onError({ code: "instruments.policy" });
    this.#options.onRedraw();
  };

  constructor(options: HostOptions) {
    this.#options = options;
  }

  /** Before a draw. */
  begin(): void {
    this.#seen.clear();
  }

  /** After a draw: the instruments it did not draw have left. */
  end(): void {
    for (const [id, view] of this.#views) {
      if (!this.#seen.has(id)) {
        this.#views.delete(id);
        view.close();
      }
    }
    for (const id of this.#failed) {
      if (!this.#seen.has(id)) this.#failed.delete(id);
    }
  }

  /**
   * The container in which the module draws `widget`, kept across
   * revisions, or null to draw its text equivalent. `colours` gives the
   * ranges' colours.
   */
  view(widget: InstrumentWidget, colours: () => RangeColours): HTMLElement | null {
    this.#seen.add(widget.id);
    if (this.#closed) return null;
    if (this.#state === "idle") void this.#load();
    const definition = this.#definition;
    if (this.#state !== "ready" || !definition || this.#failed.has(widget.id)) return null;
    const existing = this.#views.get(widget.id);
    const contract = this.#kinds.get(widget.kind);
    if (!contract) {
      this.#drop(widget.id);
      this.#fail(widget.id, "instruments.kind");
      return null;
    }
    // A control in a trait's text would be drawn raw by the module: the
    // text equivalent, escaped by the engine, is drawn instead (MUI-057).
    if (holdsControl(widget.traits)) {
      this.#drop(widget.id);
      return null;
    }
    const traits = instrumentTraits(widget, contract, colours());
    if (existing && existing.kind === widget.kind) {
      // The model's traits, then, if any changed, a new render in the same
      // container: anywidget-instruments' core view defers a change while
      // its IntersectionObserver says the instrument is out of the
      // viewport, and then draws only its frame, not its rows, needles or
      // values, until it is seen again. A new render draws at the next
      // animation frame, wherever the instrument is, so that a drawing
      // never disagrees with its text.
      if (existing.model.update(traits).length > 0) {
        // A failure in this draw is drawn as text by it; a later one, again.
        let late = false;
        existing.paint(definition, () => this.#broken(widget.id, existing, late));
        late = true;
        if (existing.closed) return null;
      }
      return existing.container;
    }
    this.#drop(widget.id);
    return this.#start(widget, traits, contract, definition);
  }

  /**
   * The colours changed (a scheme, or the page's colours read again): every
   * drawing goes, its cleanups run, and the next draw renders each anew in
   * them. New `ranges` alone did not redraw a gauge's ranges on the build
   * machine (anywidget-instruments defers a change, for one while the
   * instrument is out of the viewport); a new render is what reliably
   * does. Instruments that failed stay text.
   */
  restyle(): void {
    for (const view of this.#views.values()) view.close();
    this.#views.clear();
  }

  /** A refused document: nothing is drawn any more. */
  clear(): void {
    for (const view of this.#views.values()) view.close();
    this.#views.clear();
    this.#failed.clear();
  }

  /** Unmount: every instrument and the stylesheet go. Idempotent. */
  close(): void {
    this.#closed = true;
    this.clear();
    this.#unlisten();
  }

  /** The stylesheet's link and the policy listener go. */
  #unlisten(): void {
    this.#link?.remove();
    this.#link = null;
    document.removeEventListener("securitypolicyviolation", this.#policy);
  }

  #drop(id: string): void {
    this.#views.get(id)?.close();
    this.#views.delete(id);
  }

  #fail(id: string, code: string): void {
    if (this.#failed.has(id)) return;
    this.#failed.add(id);
    // After the draw, which a host's callback that renders again would
    // otherwise re-enter.
    queueMicrotask(() => {
      if (!this.#closed) this.#options.onError({ code, widget: id });
    });
  }

  #start(widget: InstrumentWidget, traits: Record<string, unknown>, contract: ContractWidget, definition: Definition): HTMLElement | null {
    const container = document.createElement("div");
    container.className = "manyui-instrument-view";
    container.dataset.kind = widget.kind;
    // Display only, and its text equivalent is what assistive technology
    // reads (MUI-056): the drawing takes no focus and no pointer, and is
    // hidden from the accessibility tree.
    container.setAttribute("inert", "");
    container.setAttribute("aria-hidden", "true");
    const model = new InstrumentModel(traits, contract.defaults);
    const view = new View(widget.kind, container, model);
    this.#views.set(widget.id, view);
    const failed = (): void => this.#broken(widget.id, view, view.drawn);
    // `initialize`, then `render`, each awaited only if it returns a
    // promise; each may return a cleanup.
    step(
      () => definition.initialize?.({ model }),
      (cleanup) => {
        view.add(cleanup);
        view.paint(definition, failed);
      },
      failed,
    );
    if (view.closed) return null;
    view.drawn = true;
    return container;
  }

  /**
   * `view`'s module failed: it is closed, and drawn as text with onError.
   * `late`, once the page has its container: drawn again, for its text.
   */
  #broken(id: string, view: View, late: boolean): void {
    if (view.closed) return;
    if (this.#views.get(id) === view) this.#views.delete(id);
    view.close();
    this.#fail(id, "instruments.render");
    if (late) this.#options.onRedraw();
  }

  async #load(): Promise<void> {
    this.#state = "loading";
    const code = await this.#fetch();
    if (this.#closed) {
      this.#unlisten();
      return;
    }
    if (code !== null) {
      this.#state = "failed";
      this.#unlisten();
      this.#options.onError({ code });
      return;
    }
    this.#state = "ready";
    this.#options.onRedraw();
  }

  /** Load the bundle; null, or why it failed. */
  async #fetch(): Promise<string | null> {
    const { files, version, refused } = this.#options;
    if (refused !== undefined) return refused;
    if (version === null) return "instruments.engine";
    // The contract first: none of the host's code runs before its version
    // is checked against the one that validated the documents.
    let json: unknown;
    try {
      const response = await fetch(files.contract, { credentials: "same-origin", redirect: "error" });
      if (!response.ok) return "instruments.contract";
      json = await response.json();
    } catch {
      return "instruments.contract";
    }
    const read = readContract(json, version);
    if (!read.ok) return read.code;
    if (this.#closed) return null;
    this.#kinds = read.kinds;
    if (!(await this.#stylesheet(files.css))) return "instruments.css";
    if (this.#closed) return null;
    // The host's URL, never one a document gave. From here on, what the
    // module does against the page's policy drops it.
    document.addEventListener("securitypolicyviolation", this.#policy);
    try {
      this.#definition = await definitionOf(await import(files.module));
    } catch {
      return "instruments.module";
    }
    if (this.#violated) return "instruments.policy";
    return this.#definition ? null : "instruments.module";
  }

  /** The stylesheet, as a link to the host's URL: true once loaded. */
  #stylesheet(url: string): Promise<boolean> {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    this.#link = link;
    const loaded = new Promise<boolean>((resolve) => {
      link.addEventListener("load", () => resolve(true), { once: true });
      link.addEventListener("error", () => resolve(false), { once: true });
    });
    this.#options.element.append(link);
    return loaded;
  }
}
