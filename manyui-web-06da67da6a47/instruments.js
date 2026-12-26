/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
export function readContract(json, version) {
  const widgets = isRecord(json) ? json.widgets : undefined;
  if (!isRecord(json) || json.format !== 1 || !isRecord(widgets)) {
    return { ok: false, code: "instruments.contract" };
  }
  if (json.version !== version) {
    return { ok: false, code: "instruments.version" };
  }
  const kinds = new Map;
  for (const widget of Object.values(widgets)) {
    if (!isRecord(widget) || widget.abstract !== false)
      continue;
    const { kind, traits } = widget;
    if (typeof kind !== "string" || !kind || !isRecord(traits))
      continue;
    const defaults = {};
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
const STACK_FONT = '700 10px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
let measured = null;
function measure() {
  if (measured)
    return measured;
  const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (context) {
    context.font = STACK_FONT;
    measured = (text) => context.measureText(text).width;
  } else {
    measured = (text) => [...text].length * 7;
  }
  return measured;
}
const STACK_MAX_WIDTH = 1024;
export function stackLightSize(traits, contract, width) {
  const size = contract.defaults.size;
  const [w, h] = Array.isArray(size) && size.length >= 2 && size.every((n) => typeof n === "number" && n > 0) ? size : [120, 200];
  const list = (value) => Array.isArray(value) ? value : [];
  const tiers = Array.isArray(traits.tiers) ? list(traits.tiers) : list(contract.defaults.tiers);
  const labels = list(traits.labels);
  let widest = 0;
  tiers.forEach((colour, index) => {
    const text = labels[index];
    const label = typeof text === "string" && text ? text : String(colour);
    widest = Math.max(widest, 54 + width(`◐ ${label}: BLINK`));
  });
  if (traits.buzzer === true)
    widest = Math.max(widest, 64 + width("♪ BUZZER"));
  const needed = Math.ceil(widest + 8);
  return [Math.min(STACK_MAX_WIDTH, Math.max(w, needed)), h];
}
export function instrumentTraits(widget, contract, colours, width = measure()) {
  const traits = { ...widget.traits };
  traits._kind = widget.kind;
  traits.label = widget.name;
  traits.mode = "indicator";
  traits._heartbeat = 0;
  traits._session = "";
  if (Object.hasOwn(contract.defaults, "ranges")) {
    traits.ranges = (widget.ranges ?? []).map(({ from, to, role }) => colours[role] ? { from, to, color: colours[role] } : { from, to });
  }
  if (widget.kind === "stacklight") {
    traits.size = stackLightSize(traits, contract, width);
  }
  return traits;
}
function same(a, b) {
  if (Object.is(a, b))
    return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => same(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  return false;
}

export class InstrumentModel {
  #traits;
  #defaults;
  #handlers = new Map;
  widget_manager = undefined;
  constructor(traits, defaults = {}) {
    this.#traits = { ...traits };
    this.#defaults = structuredClone(defaults);
  }
  get(name) {
    if (Object.hasOwn(this.#traits, name))
      return this.#traits[name];
    return Object.hasOwn(this.#defaults, name) ? this.#defaults[name] : undefined;
  }
  set(_name, _value) {}
  save_changes() {}
  send(_content, _callbacks, _buffers) {}
  on(event, callback) {
    if (typeof event !== "string" || typeof callback !== "function")
      return;
    for (const name of event.split(/\s+/)) {
      if (!name)
        continue;
      const handlers = this.#handlers.get(name);
      if (handlers)
        handlers.push(callback);
      else
        this.#handlers.set(name, [callback]);
    }
  }
  off(event, callback) {
    const names = typeof event === "string" ? event.split(/\s+/).filter(Boolean) : [...this.#handlers.keys()];
    for (const name of names) {
      if (typeof callback !== "function") {
        this.#handlers.delete(name);
        continue;
      }
      const handlers = this.#handlers.get(name)?.filter((handler) => handler !== callback);
      if (handlers?.length)
        this.#handlers.set(name, handlers);
      else
        this.#handlers.delete(name);
    }
  }
  update(traits) {
    const changed = [];
    const next = {};
    for (const [name, value] of Object.entries(traits)) {
      if (Object.hasOwn(this.#traits, name) && same(this.#traits[name], value)) {
        next[name] = this.#traits[name];
      } else {
        next[name] = value;
        changed.push(name);
      }
    }
    for (const name of Object.keys(this.#traits)) {
      if (!Object.hasOwn(traits, name))
        changed.push(name);
    }
    this.#traits = next;
    for (const name of changed)
      this.#emit(`change:${name}`, this, this.get(name));
    if (changed.length)
      this.#emit("change", this);
    return changed;
  }
  close() {
    this.#handlers.clear();
  }
  #emit(event, ...args) {
    for (const handler of [...this.#handlers.get(event) ?? []]) {
      try {
        handler(...args);
      } catch (error) {
        globalThis.reportError?.(error);
      }
    }
  }
}
function holdsControl(value) {
  if (typeof value === "string")
    return /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value);
  if (Array.isArray(value))
    return value.some(holdsControl);
  if (isRecord(value))
    return Object.values(value).some(holdsControl);
  return false;
}
async function definitionOf(module) {
  if (typeof module !== "object" || module === null)
    return null;
  const namespace = module;
  let definition = namespace.default ?? namespace;
  if (typeof definition === "function") {
    definition = await definition();
  }
  if (typeof definition !== "object" || definition === null)
    return null;
  const widget = definition;
  if (typeof widget.render !== "function")
    return null;
  if (widget.initialize !== undefined && typeof widget.initialize !== "function")
    return null;
  return widget;
}
const thenable = (value) => (typeof value === "object" || typeof value === "function") && value !== null && typeof value.then === "function";
function step(call, next, failed) {
  let value;
  try {
    value = call();
  } catch {
    failed();
    return;
  }
  if (thenable(value))
    value.then(next, failed);
  else
    next(value);
}

class View {
  kind;
  container;
  model;
  closed = false;
  drawn = false;
  #cleanups = [];
  #painted = null;
  #renders = 0;
  constructor(kind, container, model) {
    this.kind = kind;
    this.container = container;
    this.model = model;
  }
  add(cleanup) {
    if (typeof cleanup !== "function")
      return;
    if (this.closed)
      run(cleanup);
    else
      this.#cleanups.push(cleanup);
  }
  paint(definition, failed) {
    if (this.closed)
      return;
    const render = ++this.#renders;
    this.#unpaint();
    step(() => definition.render({ model: this.model, el: this.container }), (cleanup) => {
      if (typeof cleanup !== "function")
        return;
      if (this.closed || render !== this.#renders)
        run(cleanup);
      else
        this.#painted = cleanup;
    }, () => {
      if (render === this.#renders)
        failed();
    });
  }
  #unpaint() {
    const cleanup = this.#painted;
    this.#painted = null;
    if (cleanup)
      run(cleanup);
    this.container.replaceChildren();
  }
  close() {
    if (this.closed)
      return;
    this.closed = true;
    this.#unpaint();
    for (const cleanup of this.#cleanups.reverse())
      run(cleanup);
    this.#cleanups = [];
    this.model.close();
    this.container.remove();
  }
}
function run(cleanup) {
  try {
    cleanup();
  } catch (error) {
    globalThis.reportError?.(error);
  }
}

export class InstrumentHost {
  #options;
  #state = "idle";
  #kinds = new Map;
  #definition = null;
  #link = null;
  #views = new Map;
  #seen = new Set;
  #failed = new Set;
  #closed = false;
  #violated = false;
  #policy = (event) => {
    if (event.sourceFile !== this.#options.files.module)
      return;
    if (this.#state === "loading") {
      this.#violated = true;
      return;
    }
    if (this.#state !== "ready")
      return;
    this.#state = "failed";
    this.clear();
    this.#unlisten();
    this.#options.onError({ code: "instruments.policy" });
    this.#options.onRedraw();
  };
  constructor(options) {
    this.#options = options;
  }
  begin() {
    this.#seen.clear();
  }
  end() {
    for (const [id, view] of this.#views) {
      if (!this.#seen.has(id)) {
        this.#views.delete(id);
        view.close();
      }
    }
    for (const id of this.#failed) {
      if (!this.#seen.has(id))
        this.#failed.delete(id);
    }
  }
  view(widget, colours) {
    this.#seen.add(widget.id);
    if (this.#closed)
      return null;
    if (this.#state === "idle")
      this.#load();
    const definition = this.#definition;
    if (this.#state !== "ready" || !definition || this.#failed.has(widget.id))
      return null;
    const existing = this.#views.get(widget.id);
    const contract = this.#kinds.get(widget.kind);
    if (!contract) {
      this.#drop(widget.id);
      this.#fail(widget.id, "instruments.kind");
      return null;
    }
    if (holdsControl(widget.traits)) {
      this.#drop(widget.id);
      return null;
    }
    const traits = instrumentTraits(widget, contract, colours());
    if (existing && existing.kind === widget.kind) {
      if (existing.model.update(traits).length > 0) {
        let late = false;
        existing.paint(definition, () => this.#broken(widget.id, existing, late));
        late = true;
        if (existing.closed)
          return null;
      }
      return existing.container;
    }
    this.#drop(widget.id);
    return this.#start(widget, traits, contract, definition);
  }
  restyle() {
    for (const view of this.#views.values())
      view.close();
    this.#views.clear();
  }
  clear() {
    for (const view of this.#views.values())
      view.close();
    this.#views.clear();
    this.#failed.clear();
  }
  close() {
    this.#closed = true;
    this.clear();
    this.#unlisten();
  }
  #unlisten() {
    this.#link?.remove();
    this.#link = null;
    document.removeEventListener("securitypolicyviolation", this.#policy);
  }
  #drop(id) {
    this.#views.get(id)?.close();
    this.#views.delete(id);
  }
  #fail(id, code) {
    if (this.#failed.has(id))
      return;
    this.#failed.add(id);
    queueMicrotask(() => {
      if (!this.#closed)
        this.#options.onError({ code, widget: id });
    });
  }
  #start(widget, traits, contract, definition) {
    const container = document.createElement("div");
    container.className = "manyui-instrument-view";
    container.dataset.kind = widget.kind;
    container.setAttribute("inert", "");
    container.setAttribute("aria-hidden", "true");
    const model = new InstrumentModel(traits, contract.defaults);
    const view = new View(widget.kind, container, model);
    this.#views.set(widget.id, view);
    const failed = () => this.#broken(widget.id, view, view.drawn);
    step(() => definition.initialize?.({ model }), (cleanup) => {
      view.add(cleanup);
      view.paint(definition, failed);
    }, failed);
    if (view.closed)
      return null;
    view.drawn = true;
    return container;
  }
  #broken(id, view, late) {
    if (view.closed)
      return;
    if (this.#views.get(id) === view)
      this.#views.delete(id);
    view.close();
    this.#fail(id, "instruments.render");
    if (late)
      this.#options.onRedraw();
  }
  async#load() {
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
  async#fetch() {
    const { files, version, refused } = this.#options;
    if (refused !== undefined)
      return refused;
    if (version === null)
      return "instruments.engine";
    let json;
    try {
      const response = await fetch(files.contract, { credentials: "same-origin", redirect: "error" });
      if (!response.ok)
        return "instruments.contract";
      json = await response.json();
    } catch {
      return "instruments.contract";
    }
    const read = readContract(json, version);
    if (!read.ok)
      return read.code;
    if (this.#closed)
      return null;
    this.#kinds = read.kinds;
    if (!await this.#stylesheet(files.css))
      return "instruments.css";
    if (this.#closed)
      return null;
    document.addEventListener("securitypolicyviolation", this.#policy);
    try {
      this.#definition = await definitionOf(await import(files.module));
    } catch {
      return "instruments.module";
    }
    if (this.#violated)
      return "instruments.policy";
    return this.#definition ? null : "instruments.module";
  }
  #stylesheet(url) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    this.#link = link;
    const loaded = new Promise((resolve) => {
      link.addEventListener("load", () => resolve(true), { once: true });
      link.addEventListener("error", () => resolve(false), { once: true });
    });
    this.#options.element.append(link);
    return loaded;
  }
}
