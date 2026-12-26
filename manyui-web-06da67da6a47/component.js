/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
import { InstrumentHost } from "./instruments.js";
const SVG = "http://www.w3.org/2000/svg";
const GRID = 1e4;
const SECRET_MASK_DRAWN = 65536;
export const LABELS = {
  warning: "Warning:",
  unknown: "Unknown",
  notProvided: "Not provided",
  check: { passed: "Passed", failed: "Failed", skipped: "Skipped", pending: "Pending" },
  step: { started: "[ ]", done: "[x]", failed: "[!]" },
  equivalent: "Listed in",
  separator: ": ",
  caution: "caution",
  critical: "critical",
  untrusted: "unverified",
  unavailable: "unavailable",
  maskedField: "masked field",
  firstOfTwo: "1 of 2",
  confirmation: "confirmation",
  empty: "empty",
  character: "character",
  characters: "characters",
  previousPage: "Previous page",
  nextPage: "Next page",
  ok: "OK",
  back: "Back"
};
let uid = 0;
export function mount(element, options) {
  return new MountedComponent(element, options);
}

class MountedComponent {
  #element;
  #engine;
  #options;
  #labels;
  #root;
  #probe;
  #area;
  #observer;
  #id = `manyui-${++uid}`;
  #document = null;
  #focus = {};
  #untrusted = {};
  #origins;
  #frame = 0;
  #pending = null;
  #composing = false;
  #deferred = false;
  #draws = 0;
  #drawnRevision;
  #answers = null;
  #lastSize = "";
  #lastLayout = "";
  #resizeFrame = 0;
  #mounted = true;
  #refocus = new Map;
  #carets = new Map;
  #instruments = null;
  #scheme = "inherit";
  #media = null;
  #restyle = false;
  #onMedia = () => {
    if (this.#mounted)
      this.#applyScheme();
  };
  constructor(element, { manyui, onIntent, onSize, onError, onOutcome, labels, activateOn = "double", externalOrigins = [], showTitle = true, density = "normal", instruments, scheme = "inherit" } = {}) {
    if (!manyui) {
      throw new Error("manyui-web: mount needs the module returned by init");
    }
    this.#element = element;
    this.#engine = manyui.engine();
    if (activateOn !== "double" && activateOn !== "click") {
      throw new Error('manyui-web: activateOn is "double" or "click"');
    }
    if (typeof showTitle !== "boolean") {
      throw new Error("manyui-web: showTitle is true or false");
    }
    if (density !== "normal" && density !== "compact") {
      throw new Error('manyui-web: density is "normal" or "compact"');
    }
    checkScheme(scheme);
    this.#options = { onIntent, onSize, onError, onOutcome, activateOn, showTitle };
    this.#origins = new Set(Array.from(externalOrigins, (origin) => new URL(origin).origin));
    if (instruments !== undefined) {
      this.#instruments = instrumentHost(element, manyui, instruments, {
        onError: (refusal) => this.#options.onError?.(refusal),
        onRedraw: () => {
          if (this.#mounted && this.#document)
            this.#draw();
        }
      });
    }
    this.#labels = { ...LABELS, ...labels };
    this.#root = document.createElement("div");
    this.#root.className = "manyui";
    if (density === "compact")
      this.#root.dataset.density = "compact";
    this.#scheme = scheme;
    this.#listen();
    this.#applyScheme();
    this.#root.addEventListener("keydown", (event) => {
      const composing = isComposing(event);
      if (composing || event.repeat && event.key === "Enter") {
        if (!(composing && inTextEntry(event)))
          event.preventDefault();
        event.stopPropagation();
      }
    }, { capture: true });
    this.#probe = document.createElement("div");
    this.#probe.className = "manyui-probe";
    this.#probe.setAttribute("aria-hidden", "true");
    const area = document.createElement("div");
    area.className = "manyui-tiles";
    this.#area = area;
    this.#probe.append(area);
    element.append(this.#root, this.#probe);
    this.#observer = new ResizeObserver(() => {
      cancelAnimationFrame(this.#resizeFrame);
      this.#resizeFrame = requestAnimationFrame(() => {
        this.#resizeFrame = 0;
        this.#resized();
      });
    });
    this.#observer.observe(element);
    this.#observer.observe(area);
    this.#resized();
  }
  tilesSize() {
    const box = this.#area.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height) };
  }
  render(json) {
    if (!this.#mounted) {
      return false;
    }
    const text = typeof json === "string" ? json : JSON.stringify(json);
    const answer = this.#engine.show(text);
    this.#refocus.clear();
    if (!answer.ok) {
      this.#document = null;
      this.#focus = {};
      this.#untrusted = {};
      this.#answers = null;
      this.#pending = null;
      this.#composing = false;
      this.#deferred = false;
      this.#root.replaceChildren();
      this.#instruments?.clear();
      this.#options.onError?.(answer.error);
      return false;
    }
    const shown = answer.display ?? JSON.parse(text);
    this.#document = shown;
    this.#focus = answer.focus;
    this.#answers = answer.answers ?? null;
    this.#untrusted = answer.untrusted ?? {};
    this.#pending = null;
    this.#draw();
    return true;
  }
  scheme(scheme) {
    checkScheme(scheme);
    if (!this.#mounted) {
      return;
    }
    this.#scheme = scheme;
    this.#listen();
    this.#applyScheme(true);
  }
  #listen() {
    const auto = this.#scheme === "auto";
    if (auto && !this.#media) {
      this.#media = globalThis.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
      this.#media?.addEventListener("change", this.#onMedia);
    } else if (!auto && this.#media) {
      this.#media.removeEventListener("change", this.#onMedia);
      this.#media = null;
    }
  }
  #applyScheme(again = false) {
    const scheme = this.#scheme;
    const drawn = scheme === "inherit" ? undefined : scheme === "auto" ? this.#media?.matches ? "dark" : "light" : scheme;
    if (this.#root.dataset.scheme === drawn && !again) {
      return;
    }
    if (drawn === undefined) {
      delete this.#root.dataset.scheme;
    } else {
      this.#root.dataset.scheme = drawn;
    }
    if (this.#instruments && this.#document) {
      this.#restyle = true;
      this.#draw();
    }
  }
  unmount() {
    if (!this.#mounted) {
      return;
    }
    this.#mounted = false;
    cancelAnimationFrame(this.#frame);
    cancelAnimationFrame(this.#resizeFrame);
    this.#observer.disconnect();
    this.#media?.removeEventListener("change", this.#onMedia);
    this.#media = null;
    this.#root.remove();
    this.#probe.remove();
    this.#instruments?.close();
    this.#engine.drop();
    this.#document = null;
    this.#untrusted = {};
    this.#pending = null;
    this.#composing = false;
    this.#deferred = false;
  }
  #resized() {
    if (!this.#mounted) {
      return;
    }
    const box = this.#element.getBoundingClientRect();
    const size = {
      width: Math.round(box.width),
      height: Math.round(box.height),
      devicePixelRatio: globalThis.devicePixelRatio ?? 1,
      tiles: this.tilesSize()
    };
    const key = JSON.stringify(size);
    if (key === this.#lastSize) {
      return;
    }
    this.#lastSize = key;
    this.#options.onSize?.(size);
    const layout = JSON.stringify([size.width, size.devicePixelRatio, size.tiles]);
    if (layout === this.#lastLayout) {
      return;
    }
    this.#lastLayout = layout;
    if (this.#document) {
      this.#draw();
    }
  }
  #call(request) {
    if (!this.#document) {
      return null;
    }
    const answer = this.#engine.call(request);
    if (!answer.ok) {
      return null;
    }
    const before = this.#focus;
    this.#focus = answer.focus;
    let moved = false;
    for (const [widget, item] of Object.entries(answer.focus)) {
      if (before[widget] !== item) {
        moved = true;
        this.#refocus.get(widget)?.(item);
      }
    }
    if (moved) {
      this.#painted();
    }
    if (answer.event) {
      this.#options.onIntent?.(answer.event);
    }
    for (const event of answer.events ?? []) {
      this.#options.onIntent?.(event);
    }
    if (answer.outcome) {
      this.#options.onOutcome?.(answer.outcome);
    }
    if (answer.answers !== undefined && answer.answers !== this.#answers) {
      this.#answers = answer.answers;
      this.#mark();
    }
    return answer;
  }
  #activate(widget, item) {
    this.#call({ op: "point", widget, item });
    if (this.#frame) {
      this.#pending = { widget, item };
    } else {
      this.#call({ op: "key", widget, key: "activate" });
    }
  }
  #activateKey(widget) {
    const item = this.#focus[widget];
    if (this.#frame && item !== undefined) {
      this.#pending = { widget, item };
    } else {
      this.#call({ op: "key", widget, key: "activate" });
    }
  }
  #draw() {
    const doc = this.#document;
    if (!doc) {
      return;
    }
    if (this.#composing) {
      this.#deferred = true;
      return;
    }
    this.#deferred = false;
    this.#draws++;
    if (this.#restyle) {
      this.#restyle = false;
      this.#instruments?.restyle();
    }
    this.#drawnRevision = doc.revision;
    const focused = document.activeElement;
    const within = (focused instanceof HTMLElement || focused instanceof SVGElement) && this.#root.contains(focused) ? focused : null;
    const active = within ? within.dataset.widget : null;
    const part = active && within ? within.dataset.part : undefined;
    this.#carets.clear();
    this.#instruments?.begin();
    const chrome = this.#chrome(doc);
    const body = document.createElement("div");
    body.className = "manyui-body";
    body.append(this.#widget(doc.root));
    const footer = document.createElement("div");
    footer.className = "manyui-footer";
    for (const widget of doc.footer ?? []) {
      footer.append(this.#widget(widget));
    }
    const buttons = this.#buttons(chrome);
    const title = document.createElement("h2");
    title.className = this.#options.showTitle ? "manyui-title" : "manyui-title manyui-hidden";
    title.append(bdi(doc.title));
    for (const name of ["dir", "lang"]) {
      const value = doc[name];
      if (value === undefined) {
        this.#root.removeAttribute(name);
      } else {
        this.#root.setAttribute(name, value);
      }
    }
    this.#root.replaceChildren(title, body, footer, ...buttons ? [buttons] : []);
    this.#instruments?.end();
    if (active) {
      const same = part === undefined ? "" : `[data-part="${CSS.escape(part)}"]`;
      (this.#root.querySelector(`[data-widget="${CSS.escape(active)}"]${same}`) ?? this.#root.querySelector(`[data-widget="${CSS.escape(active)}"]`))?.focus({ preventScroll: true });
      this.#carets.get(active)?.();
    }
    for (const row of this.#root.querySelectorAll(".manyui-focused")) {
      row.scrollIntoView({ block: "nearest" });
    }
    this.#painted();
  }
  #painted() {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => {
      this.#frame = requestAnimationFrame(() => {
        this.#frame = 0;
        if (!this.#mounted || !this.#document) {
          return;
        }
        this.#call({ op: "shown" });
        const pending = this.#pending;
        this.#pending = null;
        if (pending && this.#focus[pending.widget] === pending.item) {
          this.#call({ op: "key", widget: pending.widget, key: "activate" });
        }
      });
    });
  }
  #chrome(doc) {
    const listens = this.#options.onOutcome !== undefined;
    const choices = [];
    const walk = (widget) => {
      if (widget.type === "group") {
        for (const child of widget.children)
          walk(child);
      } else if (widget.type === "choice") {
        choices.push(widget);
      }
    };
    walk(doc.root);
    const ok = doc.ok === true && (doc.actions ?? []).length === 0 && (choices.length > 0 || listens);
    const enabled = choices.some((choice) => choice.enabled);
    return { ok, back: doc.back === true && listens, choices: choices.length > 0, enabled };
  }
  #mark() {
    for (const choice of this.#root.querySelectorAll("button.manyui-choice")) {
      if (choice.dataset.choice === this.#answers) {
        choice.id = `${this.#id}-${choice.dataset.choice}-choice`;
        choice.setAttribute("aria-current", "true");
      } else {
        choice.removeAttribute("id");
        choice.removeAttribute("aria-current");
      }
    }
    const ok = this.#root.querySelector('.manyui-buttons [data-part="ok"]');
    if (ok && this.#answers !== null) {
      ok.setAttribute("aria-describedby", `${this.#id}-${this.#answers}-choice`);
    } else {
      ok?.removeAttribute("aria-describedby");
    }
  }
  #buttons(chrome) {
    if (!chrome.ok && !chrome.back) {
      return null;
    }
    const area = document.createElement("div");
    area.className = "manyui-buttons";
    const button = (part, label) => {
      const node = document.createElement("button");
      node.type = "button";
      node.className = "manyui-button";
      node.dataset.part = part;
      node.textContent = label;
      node.addEventListener("click", () => this.#call(part === "ok" ? { op: "ok" } : { op: "back" }));
      return node;
    };
    if (chrome.back) {
      area.append(button("back", this.#labels.back));
    }
    if (chrome.ok) {
      const ok = button("ok", this.#labels.ok);
      if (this.#answers !== null) {
        ok.setAttribute("aria-describedby", `${this.#id}-${this.#answers}-choice`);
      } else if (chrome.choices && !chrome.enabled) {
        ok.disabled = true;
      }
      area.append(ok);
    }
    return area;
  }
  #widget(widget) {
    const labels = this.#labels;
    const el = (tag, className, ...parts) => {
      const node = document.createElement(tag);
      if (className)
        node.className = className;
      node.append(...parts);
      return node;
    };
    switch (widget.type) {
      case "group": {
        const section = el("section", "manyui-group");
        if (widget.label) {
          const heading = el("h3", null, bdi(widget.label));
          heading.id = `${this.#id}-${widget.id}-label`;
          section.setAttribute("aria-labelledby", heading.id);
          section.append(heading);
        }
        for (const child of widget.children) {
          section.append(this.#widget(child));
        }
        return section;
      }
      case "text":
        return el("p", "manyui-text", bdi(widget.text));
      case "muted":
        return el("p", "manyui-muted", bdi(widget.text));
      case "warning":
        return el("p", "manyui-warning", el("strong", null, labels.warning), " ", bdi(widget.text));
      case "field": {
        const dl = el("dl", "manyui-field");
        const value = typeof widget.value === "object" ? bdi(widget.value.known) : widget.value === "unknown" ? labels.unknown : labels.notProvided;
        dl.append(el("dt", null, bdi(widget.label)), el("dd", null, value));
        return dl;
      }
      case "check":
        return el("p", `manyui-check manyui-${widget.state}`, bdi(widget.label), `: ${labels.check[widget.state]}`);
      case "step":
        return el("p", `manyui-step manyui-${widget.state}`, `${labels.step[widget.state]} `, bdi(widget.label));
      case "elapsed": {
        const s = widget.seconds;
        const time = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
        return el("p", `manyui-elapsed${widget.running ? " manyui-running" : ""}`, bdi(widget.label), ` ${time}`);
      }
      case "progress": {
        const p = el("p", "manyui-progress");
        const bar = el("progress");
        bar.max = widget.total ?? 1;
        if (widget.total !== undefined)
          bar.value = widget.done;
        bar.setAttribute("aria-label", widget.label);
        const amount = widget.total !== undefined ? `${widget.done} / ${widget.total}` : `${widget.done}`;
        p.append(bdi(widget.label), " ", bar, ` ${amount}`);
        if (widget.unit)
          p.append(" ", bdi(widget.unit));
        return p;
      }
      case "choice": {
        const button = el("button", "manyui-choice", bdi(widget.label));
        button.type = "button";
        button.disabled = !widget.enabled;
        button.dataset.choice = widget.id;
        if (widget.id === this.#answers) {
          button.id = `${this.#id}-${widget.id}-choice`;
          button.setAttribute("aria-current", "true");
        }
        button.addEventListener("click", () => this.#call({ op: "choose", choice: widget.id }));
        return button;
      }
      case "tree":
      case "table":
        return this.#list(widget);
      case "tiles":
        return this.#tiles(widget);
      case "link":
        return this.#link(widget);
      case "status":
        return el("p", `manyui-status manyui-status-${widget.tone}`, ...statusParts(labels, widget.label, widget.value, widget.tone));
      case "filter":
        return this.#filter(widget);
      case "pager":
        return this.#pager(widget);
      case "untrusted": {
        const section = el("section", "manyui-untrusted");
        const heading = el("h3", "manyui-untrusted-label", bdi(widget.label), ` (${labels.untrusted})${labels.separator.trimEnd()}`);
        heading.id = `${this.#id}-${widget.id}-label`;
        section.setAttribute("aria-labelledby", heading.id);
        section.append(heading);
        const escaped = this.#untrusted[widget.id];
        for (const line of escaped && "lines" in escaped ? escaped.lines : []) {
          section.append(el("p", "manyui-untrusted-line", bdi(line)));
        }
        return section;
      }
      case "secret_entry": {
        const p = el("p", "manyui-secret");
        const mask = el("span", null, ...secretEntryText(labels, widget));
        mask.setAttribute("aria-hidden", "true");
        p.append(mask, el("span", "manyui-hidden", ...secretEntrySpoken(labels, widget)));
        return p;
      }
      case "text_entry":
        return this.#textEntry(widget);
      case "drawing":
        return el("p", "manyui-drawing", bdi(widget.name), labels.separator, bdi(widget.text));
      case "instrument": {
        const p = el("p", "manyui-instrument", bdi(widget.name), labels.separator, bdi(widget.text));
        p.dataset.kind = widget.kind;
        const view = this.#instruments?.view(widget, () => this.#rangeColours()) ?? null;
        if (!view)
          return p;
        p.classList.add("manyui-hidden");
        const box = el("div", "manyui-instrument-drawn", p, view);
        box.dataset.kind = widget.kind;
        return box;
      }
      default:
        throw new Error("manyui-web: unexpected widget");
    }
  }
  #rangeColours() {
    const style = getComputedStyle(this.#root);
    const tone = (name) => style.getPropertyValue(name).trim();
    return {
      normal: tone("--manyui-resolved-range-normal"),
      warning: tone("--manyui-resolved-range-warning"),
      alarm: tone("--manyui-resolved-range-alarm")
    };
  }
  #list(widget) {
    const tree = widget.type === "tree";
    const focused = this.#focus[widget.id];
    const escapedColumns = this.#untrusted[widget.id];
    const untrusted = escapedColumns && "columns" in escapedColumns ? escapedColumns.columns : {};
    const box = document.createElement("div");
    box.className = `manyui-list manyui-${widget.type}`;
    box.tabIndex = 0;
    box.dataset.widget = widget.id;
    box.id = `${this.#id}-${widget.id}`;
    const table = document.createElement("table");
    table.setAttribute("role", tree ? "treegrid" : "grid");
    const offset = widget.window?.offset ?? 0;
    const total = widget.window?.total ?? widget.rows.length;
    table.setAttribute("aria-rowcount", String(total + 1));
    if (widget.ancestors?.length) {
      const caption = document.createElement("caption");
      widget.ancestors.forEach((ancestor, index) => caption.append(...index ? [" / "] : [], bdi(ancestor)));
      table.append(caption);
    }
    const head = table.createTHead().insertRow();
    head.setAttribute("aria-rowindex", "1");
    widget.columns.forEach((column, index) => {
      const th = document.createElement("th");
      th.append(bdi(column.header));
      th.className = `manyui-${column.align}`;
      if (untrusted[index]) {
        th.append(` (${this.#labels.untrusted})`);
        th.classList.add("manyui-untrusted-header");
      }
      if (widget.sort !== undefined && widget.sort.column === index) {
        th.setAttribute("aria-sort", widget.sort.direction);
      }
      head.append(th);
    });
    const body = table.createTBody();
    const drawn = new Map;
    widget.rows.forEach((row, index) => {
      const tr = body.insertRow();
      drawn.set(row.id, tr);
      tr.id = `${box.id}-row-${index}`;
      tr.dataset.item = row.id;
      tr.setAttribute("aria-rowindex", String(offset + index + 2));
      const depth = row.depth ?? 0;
      if (tree) {
        tr.setAttribute("aria-level", String(depth + 1));
        if (row.expandable)
          tr.setAttribute("aria-expanded", String(row.expanded));
      }
      const selected = row.id === focused;
      tr.setAttribute("aria-selected", String(selected));
      if (selected) {
        tr.classList.add("manyui-focused");
        table.setAttribute("aria-activedescendant", tr.id);
      }
      row.cells.forEach((given, column) => {
        const td = tr.insertCell();
        td.className = `manyui-${widget.columns[column].align}`;
        const escaped = untrusted[column];
        const cell = escaped ? escaped[index] ?? "" : given;
        if (escaped)
          td.classList.add("manyui-untrusted-cell");
        if (tree && column === 0) {
          td.style.paddingInlineStart = `calc(${Math.min(depth, 16)} * var(--manyui-indent, 1.25em) + 0.25em)`;
          const mark = document.createElement("span");
          mark.className = "manyui-expander";
          mark.setAttribute("aria-hidden", "true");
          mark.textContent = row.expandable ? row.expanded ? "▾ " : "▸ " : "  ";
          if (row.expandable)
            mark.dataset.expanded = String(row.expanded);
          td.append(mark, bdi(cell));
        } else {
          td.append(bdi(cell));
        }
      });
    });
    box.append(table);
    let current = drawn.get(focused) ?? null;
    this.#refocus.set(widget.id, (id) => {
      if (current) {
        current.classList.remove("manyui-focused");
        current.setAttribute("aria-selected", "false");
      }
      current = drawn.get(id) ?? null;
      if (current) {
        current.classList.add("manyui-focused");
        current.setAttribute("aria-selected", "true");
        table.setAttribute("aria-activedescendant", current.id);
        current.scrollIntoView({ block: "nearest" });
      } else {
        table.removeAttribute("aria-activedescendant");
      }
    });
    const item = (event) => closest(event, "tr[data-item]")?.dataset.item;
    const single = this.#options.activateOn === "click";
    const modified = (event) => event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
    const onExpander = (event) => closest(event, ".manyui-expander[data-expanded]");
    box.addEventListener("click", (event) => {
      const id = item(event);
      if (id === undefined)
        return;
      const expander = onExpander(event);
      if (expander) {
        if (event.detail > 1)
          return;
        this.#call({ op: "point", widget: widget.id, item: id });
        if (this.#focus[widget.id] === id) {
          const key = expander.dataset.expanded === "true" ? "left" : "right";
          this.#call({ op: "key", widget: widget.id, key });
        }
        return;
      }
      if (single && !modified(event)) {
        if (event.detail <= 1)
          this.#activate(widget.id, id);
        return;
      }
      this.#call({ op: "point", widget: widget.id, item: id });
    });
    box.addEventListener("dblclick", (event) => {
      if (single || modified(event) || onExpander(event))
        return;
      const id = item(event);
      if (id !== undefined)
        this.#activate(widget.id, id);
    });
    box.addEventListener("keydown", (event) => {
      const key = listKey(event);
      if (!key)
        return;
      event.preventDefault();
      const row = box.querySelector("tbody tr");
      if (key === "activate") {
        this.#activateKey(widget.id);
        return;
      }
      const page = row ? Math.max(1, Math.floor(box.clientHeight / row.offsetHeight) - 1) : 1;
      this.#call({ op: "key", widget: widget.id, key, page });
    });
    return box;
  }
  #link(widget) {
    const p = document.createElement("p");
    p.className = "manyui-link-line";
    const target = widget.target;
    const route = "route" in target ? target.route : undefined;
    const to = "route" in target ? target.route : target.external;
    let link;
    if (route !== undefined) {
      const anchor = document.createElement("a");
      anchor.className = "manyui-link";
      anchor.setAttribute("role", "link");
      anchor.tabIndex = 0;
      anchor.dataset.widget = widget.id;
      const follow = () => this.#call({ op: "follow", widget: widget.id });
      anchor.addEventListener("click", (event) => {
        event.preventDefault();
        follow();
      });
      anchor.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.altKey || event.ctrlKey || event.metaKey)
          return;
        event.preventDefault();
        follow();
      });
      link = anchor;
    } else if (this.#opens(to)) {
      const anchor = document.createElement("a");
      anchor.className = "manyui-link";
      anchor.href = to;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.referrerPolicy = "no-referrer";
      anchor.dataset.widget = widget.id;
      link = anchor;
    } else {
      link = document.createElement("span");
      link.className = "manyui-link-text";
    }
    link.append(bdi(widget.label));
    const shown = document.createElement("span");
    shown.className = "manyui-link-target";
    shown.append(" <", bdi(to), ">");
    p.append(link, shown);
    return p;
  }
  #opens(url) {
    try {
      return this.#origins.has(new URL(url).origin);
    } catch {
      return false;
    }
  }
  #filter(widget) {
    const labels = this.#labels;
    const group = document.createElement("div");
    group.className = "manyui-filter";
    group.setAttribute("role", "group");
    group.setAttribute("aria-controls", `${this.#id}-${widget.applies_to}`);
    const name = document.createElement("span");
    name.className = "manyui-filter-label";
    name.id = `${this.#id}-${widget.id}-label`;
    name.append(bdi(widget.label), labels.separator);
    group.setAttribute("aria-labelledby", name.id);
    group.append(name);
    for (const option of widget.options) {
      const chosen = option.id === widget.selected;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "manyui-option";
      button.dataset.widget = widget.id;
      button.dataset.part = option.id;
      button.setAttribute("aria-pressed", String(chosen));
      const mark = document.createElement("span");
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = chosen ? "[x] " : "[ ] ";
      button.append(mark, bdi(option.label));
      button.addEventListener("click", () => this.#call({ op: "filter", widget: widget.id, option: option.id }));
      group.append(button);
    }
    return group;
  }
  #pager(widget) {
    const labels = this.#labels;
    const group = document.createElement("div");
    group.className = "manyui-pager";
    group.setAttribute("role", "group");
    group.setAttribute("aria-controls", `${this.#id}-${widget.applies_to}`);
    const name = document.createElement("span");
    name.className = "manyui-pager-label";
    name.id = `${this.#id}-${widget.id}-label`;
    name.append(bdi(widget.label));
    group.setAttribute("aria-labelledby", name.id);
    const move = (step, text, label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "manyui-page";
      button.dataset.widget = widget.id;
      button.dataset.part = step;
      button.textContent = text;
      button.setAttribute("aria-label", label);
      button.addEventListener("click", () => this.#call({ op: "page", widget: widget.id, step }));
      return button;
    };
    if (widget.previous)
      group.append(move("previous", "<", labels.previousPage), " ");
    group.append(name);
    if (widget.next)
      group.append(" ", move("next", ">", labels.nextPage));
    return group;
  }
  #textEntry(widget) {
    const labels = this.#labels;
    const box = document.createElement("div");
    box.className = widget.enabled ? "manyui-entry" : "manyui-entry manyui-disabled";
    const label = document.createElement("span");
    label.className = "manyui-entry-label";
    label.id = `${this.#id}-${widget.id}-label`;
    label.append(bdi(widget.label), labels.separator.trimEnd());
    if (!widget.enabled) {
      const off = document.createElement("span");
      off.className = "manyui-entry-unavailable";
      off.textContent = ` [${labels.unavailable}]`;
      label.append(off);
    }
    const field = document.createElement("div");
    field.className = "manyui-entry-field";
    field.dataset.widget = widget.id;
    field.setAttribute("role", "textbox");
    field.setAttribute("aria-labelledby", label.id);
    const value = bdi(widget.value);
    field.append(value);
    if (widget.enabled) {
      this.#editable(widget, field, value);
    } else {
      field.setAttribute("aria-readonly", "true");
      field.setAttribute("aria-disabled", "true");
    }
    box.append(label, field);
    if (widget.error !== undefined) {
      const error = document.createElement("p");
      error.className = "manyui-warning manyui-entry-error";
      error.id = `${this.#id}-${widget.id}-error`;
      const prefix = document.createElement("strong");
      prefix.textContent = labels.warning;
      error.append(prefix, " ", bdi(widget.error));
      field.setAttribute("aria-describedby", error.id);
      field.setAttribute("aria-invalid", "true");
      box.append(error);
    }
    return box;
  }
  #editable(widget, field, value) {
    const id = widget.id;
    field.contentEditable = "true";
    field.tabIndex = 0;
    field.spellcheck = false;
    field.translate = false;
    field.setAttribute("aria-readonly", "false");
    field.setAttribute("aria-multiline", "false");
    field.setAttribute("autocapitalize", "off");
    field.setAttribute("autocorrect", "off");
    field.setAttribute("inputmode", "text");
    field.setAttribute("enterkeyhint", this.#document?.ok === true ? "go" : "done");
    const drawn = Array.from(widget.value);
    const caret = drawn.slice(0, widget.caret).join("").length;
    const place = () => {
      const selection = document.getSelection();
      if (!selection || document.activeElement !== field)
        return;
      const text = value.firstChild;
      if (text instanceof Text) {
        selection.collapse(text, Math.min(caret, text.length));
      } else {
        selection.collapse(value, 0);
      }
    };
    this.#carets.set(id, place);
    field.addEventListener("focus", place);
    const edit = (change) => this.#call({ op: "edit", widget: id, edit: change, revision: this.#drawnRevision });
    const enter = () => this.#call({ op: "enter", widget: id });
    field.addEventListener("keydown", (event) => {
      if (isComposing(event))
        return;
      const command = event.ctrlKey || event.metaKey;
      switch (event.key) {
        case "Enter":
          event.preventDefault();
          if (!command && !event.altKey && !event.repeat)
            enter();
          return;
        case "Backspace":
        case "Delete":
          if (command || event.altKey)
            return;
          event.preventDefault();
          edit(event.key === "Backspace" ? "backspace" : "delete");
          return;
        case "ArrowLeft":
        case "ArrowRight":
        case "Home":
        case "End": {
          if (event.altKey)
            return;
          event.preventDefault();
          if (command || event.shiftKey)
            return;
          const move = event.key === "ArrowLeft" ? "left" : event.key === "ArrowRight" ? "right" : event.key === "Home" ? "home" : "end";
          edit({ caret: move });
          return;
        }
        case "ArrowUp":
        case "ArrowDown":
        case "PageUp":
        case "PageDown":
          event.preventDefault();
          return;
        default:
          if (command && !event.altKey && event.key.toLowerCase() === "a")
            event.preventDefault();
      }
    });
    field.addEventListener("beforeinput", (event) => {
      if (event.inputType === "insertCompositionText")
        return;
      event.preventDefault();
      if (this.#composing || event.isComposing)
        return;
      switch (event.inputType) {
        case "insertText":
          if (event.data)
            edit({ insert: event.data });
          return;
        case "deleteContentBackward":
          edit("backspace");
          return;
        case "deleteContentForward":
          edit("delete");
          return;
        case "insertParagraph":
        case "insertLineBreak":
          enter();
          return;
      }
    });
    field.addEventListener("compositionstart", () => {
      this.#composing = true;
    });
    field.addEventListener("compositionend", () => {
      this.#composing = false;
      const draws = this.#draws;
      const change = composed(drawn, Array.from(field.textContent ?? ""), widget.caret);
      if (change?.kind === "insert") {
        edit({ insert: change.text });
      } else if (change) {
        const { from, to, text } = change;
        this.#call({ op: "recompose", widget: id, from, to, text, revision: this.#drawnRevision });
      }
      if (this.#draws === draws)
        this.#draw();
    });
    field.addEventListener("focusout", () => {
      if (!this.#composing)
        return;
      this.#composing = false;
      if (this.#deferred)
        this.#draw();
    });
    field.addEventListener("paste", (event) => {
      event.preventDefault();
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text)
        this.#call({ op: "paste", widget: id, text });
    });
    field.addEventListener("copy", (event) => {
      event.preventDefault();
      event.clipboardData?.setData("text/plain", widget.value);
    });
    field.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || this.#composing)
        return;
      event.preventDefault();
      field.focus({ preventScroll: true });
      place();
      const at = drawnOffset(value, event.clientX, event.clientY);
      if (at !== null)
        this.#call({ op: "press", widget: id, at, revision: this.#drawnRevision });
    });
  }
  #tiles(widget) {
    const { width, height } = this.tilesSize();
    const selected = this.#focus[widget.id];
    const box = document.createElement("div");
    box.className = "manyui-tiles";
    box.tabIndex = 0;
    box.dataset.widget = widget.id;
    box.setAttribute("role", "group");
    box.setAttribute("aria-roledescription", "treemap");
    box.setAttribute("aria-controls", `${this.#id}-${widget.equivalent}`);
    if (widget.fallback) {
      const description = document.createElement("p");
      description.className = "manyui-hidden";
      description.id = `${this.#id}-${widget.id}-description`;
      description.append(bdi(widget.fallback));
      box.setAttribute("aria-describedby", description.id);
      box.append(description);
    }
    const live = document.createElement("p");
    live.className = "manyui-hidden";
    live.setAttribute("aria-live", "polite");
    box.append(live);
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("aria-hidden", "true");
    const node = (tag, attributes, parent = svg) => {
      const child = document.createElementNS(SVG, tag);
      for (const [name, value] of Object.entries(attributes))
        child.setAttribute(name, String(value));
      parent.append(child);
      return child;
    };
    const cushion = `${this.#id}-${widget.id}-cushion`;
    if (widget.shading === "cushion") {
      const gradient = node("radialGradient", { id: cushion, cx: "35%", cy: "30%", r: "80%" }, node("defs", {}));
      node("stop", { offset: "0", "stop-color": "#fff", "stop-opacity": "0.35" }, gradient);
      node("stop", { offset: "1", "stop-color": "#000", "stop-opacity": "0.3" }, gradient);
    }
    const edge = (value, size) => Math.round(value * size / GRID);
    const measure = textWidth();
    const fits = (text, room) => text.length * 4 > room ? false : text.length * 9 <= room ? true : measure(text) <= room;
    const drawn = new Map;
    for (const tile of widget.tiles) {
      const x0 = edge(tile.x, width);
      const y0 = edge(tile.y, height);
      const x1 = edge(tile.x + tile.w, width);
      const y1 = edge(tile.y + tile.h, height);
      if (x1 <= x0 || y1 <= y0) {
        drawn.set(tile.id, { tile, rect: [x0, y0, Math.max(x1, x0 + 1), Math.max(y1, y0 + 1)], named: false });
        continue;
      }
      const shown = { tile, rect: [x0, y0, x1, y1], named: false };
      drawn.set(tile.id, shown);
      const group = node("g", { "data-item": tile.id });
      const tone = toneVar(tile.tone);
      const rect = node("rect", {
        x: x0,
        y: y0,
        width: x1 - x0,
        height: y1 - y0,
        class: tile.frame ? "manyui-frame" : "manyui-file"
      }, group);
      rect.style.setProperty(tile.frame ? "stroke" : "fill", tone);
      if (widget.shading === "cushion" && !tile.frame) {
        node("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: `url(#${cushion})`, "pointer-events": "none" }, group);
      }
      const lines = [tile.label, tile.frame ? null : tile.detail].filter((line) => Boolean(line));
      lines.forEach((line, index) => {
        if (y1 - y0 < 16 * (index + 1) + 2 || !fits(line, x1 - x0 - 6))
          return;
        node("text", { x: x0 + 3, y: y0 + 13 + 16 * index, class: "manyui-label" }, group).textContent = line;
        if (index === 0)
          shown.named = true;
      });
    }
    const outer = node("rect", { class: "manyui-selected" });
    const inner = node("rect", { class: "manyui-selected-inner" });
    box.append(svg);
    const name = document.createElement("p");
    name.className = "manyui-tile-name";
    box.append(name);
    const refocus = (id) => {
      const chosen = drawn.get(id);
      const place = (rect, inset) => {
        if (!chosen) {
          rect.setAttribute("display", "none");
          return;
        }
        const [x0, y0, x1, y1] = chosen.rect;
        rect.removeAttribute("display");
        rect.setAttribute("x", String(x0 + inset));
        rect.setAttribute("y", String(y0 + inset));
        rect.setAttribute("width", String(Math.max(1, x1 - x0 - 2 * inset)));
        rect.setAttribute("height", String(Math.max(1, y1 - y0 - 2 * inset)));
      };
      place(outer, 1);
      place(inner, 3);
      const tile = chosen?.tile;
      live.replaceChildren(...tile ? joined([tile.label, tile.detail], ", ") : []);
      name.replaceChildren(...tile && !chosen?.named ? joined([tile.label, tile.detail], "  ") : []);
      name.hidden = !name.textContent;
    };
    refocus(selected);
    this.#refocus.set(widget.id, refocus);
    const item = (event) => closest(event, "g[data-item]")?.dataset.item;
    const single = this.#options.activateOn === "click";
    box.addEventListener("click", (event) => {
      const id = item(event);
      if (id === undefined)
        return;
      if (!single) {
        this.#call({ op: "point", widget: widget.id, item: id });
      } else if (event.detail <= 1) {
        this.#activate(widget.id, id);
      }
    });
    box.addEventListener("dblclick", (event) => {
      const id = item(event);
      if (id !== undefined && !single)
        this.#activate(widget.id, id);
    });
    box.addEventListener("wheel", (event) => {
      if (!event.ctrlKey)
        return;
      event.preventDefault();
      const id = item(event);
      if (event.deltaY < 0 && id !== undefined) {
        this.#activate(widget.id, id);
      } else if (event.deltaY > 0) {
        this.#call({ op: "key", widget: widget.id, key: "back" });
      }
    }, { passive: false });
    box.addEventListener("keydown", (event) => {
      const key = tileKey(event);
      if (!key)
        return;
      event.preventDefault();
      if (key === "activate") {
        this.#activateKey(widget.id);
        return;
      }
      this.#call({ op: "key", widget: widget.id, key });
    });
    return box;
  }
}
function instrumentHost(element, manyui, instruments, callbacks) {
  if (typeof instruments !== "object" || instruments === null) {
    throw new Error("manyui-web: instruments is {module, css, contract, isolation}");
  }
  const { module, css, contract, isolation } = instruments;
  for (const url of [module, css, contract]) {
    if (typeof url !== "string" && !(url instanceof URL)) {
      throw new Error("manyui-web: instruments.module, instruments.css and instruments.contract are URLs");
    }
  }
  if (isolation !== "page" && isolation !== "frame") {
    throw new Error('manyui-web: instruments.isolation is "page" (or "frame", reserved)');
  }
  const files = {
    module: new URL(module, document.baseURI),
    css: new URL(css, document.baseURI),
    contract: new URL(contract, document.baseURI)
  };
  const page = globalThis.location?.origin;
  const refused = isolation === "frame" ? "instruments.isolation" : Object.values(files).some((url) => url.origin !== page) ? "instruments.origin" : undefined;
  return new InstrumentHost({
    files: { module: files.module.href, css: files.css.href, contract: files.contract.href },
    version: typeof manyui.instrumentContract === "function" ? manyui.instrumentContract() : null,
    refused,
    element,
    ...callbacks
  });
}
function checkScheme(scheme) {
  if (scheme !== "inherit" && scheme !== "light" && scheme !== "dark" && scheme !== "auto") {
    throw new Error('manyui-web: scheme is "inherit", "light", "dark" or "auto"');
  }
}
function closest(event, selector) {
  const target = event.target;
  return target instanceof Element ? target.closest(selector) : undefined;
}
function bdi(text) {
  const node = document.createElement("bdi");
  node.dir = "auto";
  if (text !== undefined)
    node.textContent = text;
  return node;
}
function joined(texts, separator) {
  return texts.filter(Boolean).flatMap((text, index) => index ? [separator, bdi(text)] : [bdi(text)]);
}
function statusParts(labels, label, value, tone) {
  const mark = tone === "caution" ? labels.caution : tone === "critical" ? labels.critical : null;
  const parts = [bdi(label), labels.separator, bdi(value)];
  return mark ? [...parts, ` (${mark})`] : parts;
}
function secretEntryText(labels, { label, repeat, length, cursor }) {
  const parts = [];
  if (label) {
    parts.push(bdi(label), `${repeat === "first" ? " (1/2)" : repeat === "second" ? " (2/2)" : ""}${labels.separator}`);
  }
  let mask = "*".repeat(Math.min(length, SECRET_MASK_DRAWN));
  if (length > SECRET_MASK_DRAWN)
    mask += "+";
  if (cursor)
    mask += "_";
  parts.push(mask);
  return parts;
}
function secretEntrySpoken(labels, { label, repeat, length }) {
  const words = [];
  if (repeat === "first")
    words.push(labels.firstOfTwo);
  if (repeat === "second")
    words.push(labels.confirmation);
  words.push(labels.maskedField);
  words.push(length === 0 ? labels.empty : length === 1 ? `1 ${labels.character}` : `${length} ${labels.characters}`);
  return label ? [bdi(label), `, ${words.join(", ")}`] : [words.join(", ")];
}
function toneVar(tone) {
  if (typeof tone === "object") {
    return `var(--manyui-resolved-tone-category-${tone.category})`;
  }
  return `var(--manyui-resolved-tone-${tone})`;
}
function textWidth() {
  const context = document.createElement("canvas").getContext("2d");
  if (!context)
    return (text) => text.length * 7;
  context.font = "12px sans-serif";
  return (text) => context.measureText(text).width;
}
function composed(before, after, caret) {
  const added = after.length - before.length;
  const same = (a, b) => a.length === b.length && a.every((c, i) => c === b[i]);
  if (added > 0 && same(after.slice(0, caret), before.slice(0, caret)) && same(after.slice(caret + added), before.slice(caret))) {
    return { kind: "insert", text: after.slice(caret, caret + added).join("") };
  }
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start])
    start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++;
  if (start === before.length && start === after.length)
    return null;
  return { kind: "replace", from: start, to: before.length - end, text: after.slice(start, after.length - end).join("") };
}
function isComposing(event) {
  return event.isComposing || event.keyCode === 229 || event.key === "Process";
}
function inTextEntry(event) {
  const target = event.target;
  return target instanceof Element && target.closest('.manyui-entry-field[contenteditable="true"]') !== null;
}
function drawnOffset(value, x, y) {
  const points = document;
  let node = null;
  let offset = 0;
  const position = points.caretPositionFromPoint?.(x, y);
  if (position) {
    node = position.offsetNode;
    offset = position.offset;
  } else {
    const range = points.caretRangeFromPoint?.(x, y);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }
  const field = value.parentElement;
  if (!node || !field || !field.contains(node))
    return null;
  const range = document.createRange();
  range.selectNodeContents(value);
  const where = range.comparePoint(node, offset);
  if (where !== 0)
    return where < 0 ? 0 : Array.from(value.textContent ?? "").length;
  range.setEnd(node, offset);
  return Array.from(range.toString()).length;
}
function listKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey)
    return null;
  switch (event.key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "PageUp":
      return "page_up";
    case "PageDown":
      return "page_down";
    case "Home":
      return "home";
    case "End":
      return "end";
    case "Enter":
      return "activate";
    case "s":
      return "sort_next";
    case "S":
      return "sort_reverse";
    default:
      return null;
  }
}
function tileKey(event) {
  if (event.altKey && event.key === "ArrowLeft")
    return "back";
  if (event.altKey || event.ctrlKey || event.metaKey)
    return null;
  switch (event.key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "Enter":
      return "activate";
    case "Escape":
    case "Backspace":
      return "back";
    default:
      return null;
  }
}
