// The ManyUI `web` component: draws a validated document in an element and
// turns keys and pointers into `manyui-intent/1` events through the engine
// (MUI-033, MUI-034). It executes nothing, opens no connection and keeps
// nothing (MUI-032). Styles are in `manyui-web.css`; tones come from the
// CSS custom properties `--manyui-tone-*` (MUI-030).
//
// Console widgets (MUI-046), secret and text entries (MUI-047, MUI-048),
// drawing areas (MUI-055) and instruments (MUI-056) are drawn with the
// text manyui-core gives the other renderers (`status_text`, `link_text`,
// `filter_text`, `pager_text`, `secret_entry_text`, `text_entry_text`,
// `drawing_text`, `instrument_text`). Untrusted text is drawn only as the
// engine escaped it, with manyui-core's `escape_untrusted`, and always as
// text, never as markup.
//
// Public text holds any character (MUI-057). Each text of the document is
// drawn in its own bidirectional isolate, a `<bdi dir="auto">`, so that no
// character of one text reorders another, a label, a separator or a mark,
// and an embedding it leaves open is closed at its end (UT-10, UT-11).
// Texts holding controls, and literal text (UT-13), are drawn as the engine
// escaped them with manyui-core, from the copy of the document it answers
// in `display` (UT-02). The root carries the document's `dir` and `lang`.

const SVG = "http://www.w3.org/2000/svg";
const GRID = 10000;
/** As manyui-core's `SECRET_MASK_DRAWN`. */
const SECRET_MASK_DRAWN = 65536;

/** Default English labels; the host may replace any of them. */
export const LABELS = {
  warning: "Warning:",
  unknown: "Unknown",
  notProvided: "Not provided",
  check: { passed: "Passed", failed: "Failed", skipped: "Skipped", pending: "Pending" },
  step: { started: "[ ]", done: "[x]", failed: "[!]" },
  equivalent: "Listed in",
  // As manyui-core's `Labels::english()` (MUI-046 to MUI-049).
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
  // The names of a pager's moves, drawn as `<` and `>`.
  previousPage: "Previous page",
  nextPage: "Next page",
};

let uid = 0;

/**
 * Mount a component in `element`. `manyui` is the loaded module (`init`).
 * `onIntent(event)` receives every `manyui-intent/1` event; `onSize(size)`
 * the size of the element and of a tiles area, in CSS pixels, with the
 * device pixel ratio, when mounted and on every resize; `onError(refusal)`
 * why a document was refused (a code and IDs, no text). `externalOrigins`
 * are the origins, such as "https://docs.example", whose external links
 * open (MUI-040, MUI-046); any other external link is shown as text only.
 */
export function mount(element, options) {
  return new Component(element, options);
}

class Component {
  #element;
  #engine;
  #options;
  #labels;
  #root;
  #probe;
  #observer;
  #id = `manyui-${++uid}`;
  /** The document drawn, parsed, and the focus drawn with it. */
  #document = null;
  #focus = {};
  /** Untrusted text of the document drawn, as the engine escaped it. */
  #untrusted = {};
  /** Origins whose external links open. */
  #origins;
  #frame = 0;
  /** An activation waiting for its target to be drawn (MUI-029). */
  #pending = null;
  #lastSize = "";
  #mounted = true;
  /** Per collection drawn: move its drawn focus without a full redraw. */
  #refocus = new Map();

  constructor(element, { manyui, onIntent, onSize, onError, labels, activateOn = "double", externalOrigins = [], showTitle = true, density = "normal" } = {}) {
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
    this.#options = { onIntent, onSize, onError, activateOn, showTitle };
    // An entry that is not an origin is the host's mistake: refused here.
    this.#origins = new Set(Array.from(externalOrigins, (origin) => new URL(origin).origin));
    this.#labels = { ...LABELS, ...labels };
    this.#root = document.createElement("div");
    this.#root.className = "manyui";
    // A host's narrow panel may ask for tighter rows (manyui-web.css).
    if (density === "compact") this.#root.dataset.density = "compact";
    // A key the person did not mean for this screen never activates: not
    // an input method's composition, not a held Enter, which would go on
    // to the next screen (MUI-022). This covers the choice buttons, which
    // the browser would otherwise click.
    this.#root.addEventListener(
      "keydown",
      (event) => {
        if (isComposing(event) || (event.repeat && event.key === "Enter")) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      { capture: true },
    );
    // A tiles area, never shown, to measure the size tiles get, in a
    // wrapper of no height that takes the element's width.
    this.#probe = document.createElement("div");
    this.#probe.className = "manyui-probe";
    this.#probe.setAttribute("aria-hidden", "true");
    const area = document.createElement("div");
    area.className = "manyui-tiles";
    this.#probe.append(area);
    element.append(this.#root, this.#probe);
    this.#observer = new ResizeObserver(() => this.#resized());
    this.#observer.observe(element);
    this.#observer.observe(area);
    this.#resized();
  }

  /** The size a tiles widget gets, in CSS pixels. */
  tilesSize() {
    const box = this.#probe.firstChild.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height) };
  }

  /**
   * Draw a `manyui-document/1` document (a string or an object), for
   * instance each new revision. A refused document leaves nothing drawn.
   */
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
      this.#pending = null;
      this.#root.replaceChildren();
      this.#options.onError?.(answer.error);
      return false;
    }
    // The engine's copy when a text must be drawn escaped (MUI-057); IDs,
    // routes and URLs are the same in both.
    this.#document = answer.display ?? JSON.parse(text);
    this.#focus = answer.focus;
    this.#untrusted = answer.untrusted ?? {};
    this.#pending = null;
    this.#draw();
    return true;
  }

  /** Remove everything this component added; idempotent. */
  unmount() {
    if (!this.#mounted) {
      return;
    }
    this.#mounted = false;
    cancelAnimationFrame(this.#frame);
    this.#observer.disconnect();
    this.#root.remove();
    this.#probe.remove();
    this.#engine.drop();
    this.#document = null;
    this.#untrusted = {};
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
      tiles: this.tilesSize(),
    };
    const key = JSON.stringify(size);
    if (key !== this.#lastSize) {
      this.#lastSize = key;
      this.#options.onSize?.(size);
      // Until the host answers, the current document is drawn scaled.
      if (this.#document) {
        this.#draw();
      }
    }
  }

  /** Send a request; emit its event; redraw when focus moved. */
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
    return answer;
  }

  /** Activate `item` of `widget` once it is drawn focused (MUI-029). */
  #activate(widget, item) {
    this.#call({ op: "point", widget, item });
    if (this.#frame) {
      this.#pending = { widget, item };
    } else {
      this.#call({ op: "key", widget, key: "activate" });
    }
  }

  /**
   * Enter on a list or tiles: it acts on the focused item, waiting for it
   * to be drawn when a key moved it and the drawing is not painted yet
   * (MUI-029). A new document, or another move, drops it. With nothing
   * focused there is nothing to wait for: the engine answers at once.
   */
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
    // Keep keyboard focus on the same widget, and the same part of it (a
    // filter's option, a pager's move), across redraws.
    const active = this.#root.contains(document.activeElement)
      ? document.activeElement.dataset.widget
      : null;
    const part = active ? document.activeElement.dataset.part : undefined;
    const body = document.createElement("div");
    body.className = "manyui-body";
    body.append(this.#widget(doc.root));
    const footer = document.createElement("div");
    footer.className = "manyui-footer";
    for (const widget of doc.footer ?? []) {
      footer.append(this.#widget(widget));
    }
    const title = document.createElement("h2");
    // A host whose own heading names the panel may hide the title; it stays
    // for screen readers, which still get the screen's name (MUI-009).
    title.className = this.#options.showTitle ? "manyui-title" : "manyui-title manyui-hidden";
    title.append(bdi(doc.title));
    // The screen's base direction and language, when the document sets
    // them; otherwise those of the page (MUI-057).
    for (const name of ["dir", "lang"]) {
      if (doc[name] === undefined) {
        this.#root.removeAttribute(name);
      } else {
        this.#root.setAttribute(name, doc[name]);
      }
    }
    this.#root.replaceChildren(title, body, footer);
    if (active) {
      const same = part === undefined ? "" : `[data-part="${CSS.escape(part)}"]`;
      (
        this.#root.querySelector(`[data-widget="${CSS.escape(active)}"]${same}`) ??
        this.#root.querySelector(`[data-widget="${CSS.escape(active)}"]`)
      )?.focus({ preventScroll: true });
    }
    for (const row of this.#root.querySelectorAll(".manyui-focused")) {
      row.scrollIntoView({ block: "nearest" });
    }
    this.#painted();
  }

  /** Once the current drawing is painted, activation may act (MUI-029). */
  #painted() {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => {
      this.#frame = requestAnimationFrame(() => {
        this.#frame = 0;
        if (!this.#mounted || !this.#document) {
          return;
        }
        this.#engine.call({ op: "shown" });
        const pending = this.#pending;
        this.#pending = null;
        if (pending && this.#focus[pending.widget] === pending.item) {
          this.#call({ op: "key", widget: pending.widget, key: "activate" });
        }
      });
    });
  }

  #widget(widget) {
    const labels = this.#labels;
    // An element holding `parts`: strings are the renderer's own text,
    // nodes are document text already isolated (`bdi`).
    const el = (tag, className, ...parts) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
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
        const value =
          typeof widget.value === "object"
            ? bdi(widget.value.known)
            : widget.value === "unknown"
              ? labels.unknown
              : labels.notProvided;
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
        if (widget.total !== undefined) bar.value = widget.done;
        bar.setAttribute("aria-label", widget.label);
        const amount = widget.total !== undefined ? `${widget.done} / ${widget.total}` : `${widget.done}`;
        p.append(bdi(widget.label), " ", bar, ` ${amount}`);
        if (widget.unit) p.append(" ", bdi(widget.unit));
        return p;
      }
      case "choice": {
        const button = el("button", "manyui-choice", bdi(widget.label));
        button.type = "button";
        button.disabled = !widget.enabled;
        button.dataset.choice = widget.id;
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
        // The tone's word, for caution and critical, keeps it apart without
        // colour; the colour is a token the host sets (MUI-046).
        return el("p", `manyui-status manyui-status-${widget.tone}`,
          ...statusParts(labels, widget.label, widget.value, widget.tone));
      case "filter":
        return this.#filter(widget);
      case "pager":
        return this.#pager(widget);
      case "untrusted": {
        // Apart and labelled, each line as the engine escaped it (MUI-043).
        const section = el("section", "manyui-untrusted");
        const heading = el("h3", "manyui-untrusted-label",
          bdi(widget.label), ` (${labels.untrusted})${labels.separator.trimEnd()}`);
        heading.id = `${this.#id}-${widget.id}-label`;
        section.setAttribute("aria-labelledby", heading.id);
        section.append(heading);
        for (const line of this.#untrusted[widget.id]?.lines ?? []) {
          section.append(el("p", "manyui-untrusted-line", bdi(line)));
        }
        return section;
      }
      case "secret_entry": {
        // Only the count, as the mask; speech says the field and the count,
        // never the mask (MUI-047). Nothing is live: a redraw while typing
        // announces nothing.
        const p = el("p", "manyui-secret");
        const mask = el("span", null, ...secretEntryText(labels, widget));
        mask.setAttribute("aria-hidden", "true");
        p.append(mask, el("span", "manyui-hidden", ...secretEntrySpoken(labels, widget)));
        return p;
      }
      case "text_entry":
        return this.#textEntry(widget);
      case "drawing":
        // The host's text equivalent, never the strokes (MUI-055).
        return el("p", "manyui-drawing", bdi(widget.name), labels.separator, bdi(widget.text));
      case "instrument": {
        // Its text equivalent, as the TUI draws it (MUI-056); drawing the
        // instrument itself is a later stage.
        const p = el("p", "manyui-instrument", bdi(widget.name), labels.separator, bdi(widget.text));
        p.dataset.kind = widget.kind;
        return p;
      }
      default:
        // The engine refused anything else already.
        throw new Error("manyui-web: unexpected widget");
    }
  }

  #list(widget) {
    const tree = widget.type === "tree";
    const focused = this.#focus[widget.id];
    // Untrusted columns: headers marked, cells as the engine escaped them
    // (MUI-046), by column index then row.
    const untrusted = this.#untrusted[widget.id]?.columns ?? {};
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
      widget.ancestors.forEach((ancestor, index) => caption.append(...(index ? [" / "] : []), bdi(ancestor)));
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
      if (widget.sort?.column === index) {
        th.setAttribute("aria-sort", widget.sort.direction);
      }
      head.append(th);
    });
    const body = table.createTBody();
    const drawn = new Map();
    widget.rows.forEach((row, index) => {
      const tr = body.insertRow();
      drawn.set(row.id, tr);
      tr.id = `${box.id}-row-${index}`;
      tr.dataset.item = row.id;
      tr.setAttribute("aria-rowindex", String(offset + index + 2));
      if (tree) {
        tr.setAttribute("aria-level", String(row.depth + 1));
        if (row.expandable) tr.setAttribute("aria-expanded", String(row.expanded));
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
        const cell = escaped ? (escaped[index] ?? "") : given;
        if (escaped) td.classList.add("manyui-untrusted-cell");
        if (tree && column === 0) {
          const depth = Math.min(row.depth, 16);
          td.style.paddingInlineStart = `calc(${depth} * var(--manyui-indent, 1.25em) + 0.25em)`;
          const mark = document.createElement("span");
          mark.className = "manyui-expander";
          mark.setAttribute("aria-hidden", "true");
          mark.textContent = row.expandable ? (row.expanded ? "▾ " : "▸ ") : "  ";
          if (row.expandable) mark.dataset.expanded = String(row.expanded);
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
    const item = (event) => event.target.closest?.("tr[data-item]")?.dataset.item;
    // A click selects. With `activateOn: "click"` (the host's choice,
    // MUI-034), a plain click on a row activates it, once it is drawn
    // focused (MUI-029); a click with a modifier only selects.
    const single = this.#options.activateOn === "click";
    const modified = (event) => event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
    const onExpander = (event) => event.target.closest?.(".manyui-expander[data-expanded]");
    box.addEventListener("click", (event) => {
      const id = item(event);
      if (id === undefined) return;
      const expander = onExpander(event);
      // The expander toggles the row it is on, as Left or Right would, and
      // never activates; the later clicks of a double click do nothing more.
      if (expander) {
        if (event.detail > 1) return;
        this.#call({ op: "point", widget: widget.id, item: id });
        if (this.#focus[widget.id] === id) {
          const key = expander.dataset.expanded === "true" ? "left" : "right";
          this.#call({ op: "key", widget: widget.id, key });
        }
        return;
      }
      if (single && !modified(event)) {
        if (event.detail <= 1) this.#activate(widget.id, id);
        return;
      }
      this.#call({ op: "point", widget: widget.id, item: id });
    });
    box.addEventListener("dblclick", (event) => {
      if (single || modified(event) || onExpander(event)) return;
      const id = item(event);
      if (id !== undefined) this.#activate(widget.id, id);
    });
    box.addEventListener("keydown", (event) => {
      const key = listKey(event);
      if (!key) return;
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

  /**
   * A link (MUI-046). A route is followed by the host, on the `follow`
   * intent; an external URL opens in a new tab only if its origin is one
   * the host allowed, and is otherwise shown as text. Either way its
   * target is shown, as `link_text` does.
   */
  #link(widget) {
    const p = document.createElement("p");
    p.className = "manyui-link-line";
    const route = widget.target.route;
    const to = route ?? widget.target.external;
    let link;
    if (route !== undefined) {
      link = document.createElement("a");
      link.className = "manyui-link";
      link.setAttribute("role", "link");
      link.tabIndex = 0;
      link.dataset.widget = widget.id;
      const follow = () => this.#call({ op: "follow", widget: widget.id });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        follow();
      });
      link.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        follow();
      });
    } else if (this.#opens(to)) {
      link = document.createElement("a");
      link.className = "manyui-link";
      link.href = to;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.referrerPolicy = "no-referrer";
      link.dataset.widget = widget.id;
    } else {
      link = document.createElement("span");
      link.className = "manyui-link-text";
    }
    link.append(bdi(widget.label));
    const target = document.createElement("span");
    target.className = "manyui-link-target";
    target.append(" <", bdi(to), ">");
    p.append(link, target);
    return p;
  }

  /** Whether an external URL's origin is one the host allowed. */
  #opens(url) {
    try {
      return this.#origins.has(new URL(url).origin);
    } catch {
      return false;
    }
  }

  /** A filter (MUI-046): one button per option; the chosen one marked `[x]`. */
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

  /** A pager (MUI-046): `<` and `>` only for the moves that exist. */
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
    if (widget.previous) group.append(move("previous", "<", labels.previousPage), " ");
    group.append(name);
    if (widget.next) group.append(" ", move("next", ">", labels.nextPage));
    return group;
  }

  /**
   * A text entry (MUI-048), read-only in this stage: the label, the host's
   * value with its caret, and the host's error as a warning. Nothing typed
   * reaches the host yet.
   */
  #textEntry(widget) {
    const labels = this.#labels;
    const box = document.createElement("div");
    box.className = widget.enabled ? "manyui-entry" : "manyui-entry manyui-disabled";
    const label = document.createElement("span");
    label.className = "manyui-entry-label";
    label.id = `${this.#id}-${widget.id}-label`;
    // `{label}{separator}{value}` as text renderers draw it, with the value
    // in the field (MUI-049: a heading drops its trailing whitespace).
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
    field.setAttribute("aria-readonly", "true");
    field.setAttribute("aria-labelledby", label.id);
    if (!widget.enabled) field.setAttribute("aria-disabled", "true");
    // The caret counts scalar values, as the string's iterator does; the
    // value, caret included, is one isolate (MUI-057).
    const chars = Array.from(widget.value);
    const caret = document.createElement("span");
    caret.className = "manyui-caret";
    caret.setAttribute("aria-hidden", "true");
    const value = bdi();
    value.append(chars.slice(0, widget.caret).join(""), caret, chars.slice(widget.caret).join(""));
    field.append(value);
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
    // The fallback is the drawing's description (MUI-034); the selection's
    // label is announced, never the drawing alone (MUI-029).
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
      for (const [name, value] of Object.entries(attributes)) child.setAttribute(name, String(value));
      parent.append(child);
      return child;
    };
    const cushion = `${this.#id}-${widget.id}-cushion`;
    if (widget.shading === "cushion") {
      // From geometry alone: the same light from the top left on each tile.
      const gradient = node("radialGradient", { id: cushion, cx: "35%", cy: "30%", r: "80%" }, node("defs", {}));
      node("stop", { offset: "0", "stop-color": "#fff", "stop-opacity": "0.35" }, gradient);
      node("stop", { offset: "1", "stop-color": "#000", "stop-opacity": "0.3" }, gradient);
    }
    // Edges rounded, not widths, so shared edges stay shared (MUI-028).
    const edge = (value, size) => Math.round((value * size) / GRID);
    const measure = textWidth();
    // Measure only when a rough bound cannot decide (labels are 4 to 9
    // pixels a character in the label font).
    const fits = (text, room) =>
      text.length * 4 > room ? false : text.length * 9 <= room ? true : measure(text) <= room;
    // What was drawn of each tile: its cells, and whether its label is.
    const drawn = new Map();
    for (const tile of widget.tiles) {
      const x0 = edge(tile.x, width);
      const y0 = edge(tile.y, height);
      const x1 = edge(tile.x + tile.w, width);
      const y1 = edge(tile.y + tile.h, height);
      if (x1 <= x0 || y1 <= y0) {
        // Undrawn, but a selection is always shown (MUI-029).
        drawn.set(tile.id, { tile, rect: [x0, y0, Math.max(x1, x0 + 1), Math.max(y1, y0 + 1)], named: false });
        continue;
      }
      const shown = { tile, rect: [x0, y0, x1, y1], named: false };
      drawn.set(tile.id, shown);
      const group = node("g", { "data-item": tile.id });
      const tone = toneVar(tile.tone);
      const rect = node("rect", {
        x: x0, y: y0, width: x1 - x0, height: y1 - y0,
        class: tile.frame ? "manyui-frame" : "manyui-file",
      }, group);
      // Through the CSSOM, which a strict style-src allows (MUI-036).
      rect.style.setProperty(tile.frame ? "stroke" : "fill", tone);
      if (widget.shading === "cushion" && !tile.frame) {
        node("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: `url(#${cushion})`, "pointer-events": "none" }, group);
      }
      // Labels only where they fit whole (MUI-029).
      const lines = [tile.label, tile.frame ? null : tile.detail].filter(Boolean);
      lines.forEach((line, index) => {
        if (y1 - y0 < 16 * (index + 1) + 2 || !fits(line, x1 - x0 - 6)) return;
        node("text", { x: x0 + 3, y: y0 + 13 + 16 * index, class: "manyui-label" }, group).textContent = line;
        if (index === 0) shown.named = true;
      });
    }
    // Marked by more than colour: a thick outline and a dashed inner line.
    const outer = node("rect", { class: "manyui-selected" });
    const inner = node("rect", { class: "manyui-selected-inner" });
    box.append(svg);
    // The selection named on the same screen when its label is not drawn
    // in it (MUI-029).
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
      live.replaceChildren(...(tile ? joined([tile.label, tile.detail], ", ") : []));
      name.replaceChildren(...(tile && !chosen.named ? joined([tile.label, tile.detail], "  ") : []));
      name.hidden = !name.textContent;
    };
    refocus(selected);
    this.#refocus.set(widget.id, refocus);

    // The item under the pointer, in what was drawn.
    const item = (event) => event.target.closest?.("g[data-item]")?.dataset.item;
    // A click selects; it also activates when the host chose single-click
    // activation (MUI-034), once the selection is drawn (MUI-029).
    const single = this.#options.activateOn === "click";
    box.addEventListener("click", (event) => {
      const id = item(event);
      if (id === undefined) return;
      if (!single) {
        this.#call({ op: "point", widget: widget.id, item: id });
      } else if (event.detail <= 1) {
        // The later clicks of a double click activate nothing more.
        this.#activate(widget.id, id);
      }
    });
    box.addEventListener("dblclick", (event) => {
      const id = item(event);
      if (id !== undefined && !single) this.#activate(widget.id, id);
    });
    // Ctrl+wheel zooms, only over the tiles (MUI-034, WCAG 1.4.4).
    box.addEventListener(
      "wheel",
      (event) => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        const id = item(event);
        if (event.deltaY < 0 && id !== undefined) {
          this.#activate(widget.id, id);
        } else if (event.deltaY > 0) {
          this.#call({ op: "key", widget: widget.id, key: "back" });
        }
      },
      { passive: false },
    );
    box.addEventListener("keydown", (event) => {
      const key = tileKey(event);
      if (!key) return;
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

/**
 * Document text in its own bidirectional isolate, whose direction is that of
 * its first strong character (MUI-057, UT-10). Always text, never markup.
 */
function bdi(text) {
  const node = document.createElement("bdi");
  node.dir = "auto";
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The texts that are set, each isolated, joined by `separator`. */
function joined(texts, separator) {
  return texts.filter(Boolean).flatMap((text, index) => (index ? [separator, bdi(text)] : [bdi(text)]));
}

/** manyui-core's `status_text`, its label and value isolated. */
function statusParts(labels, label, value, tone) {
  const mark = tone === "caution" ? labels.caution : tone === "critical" ? labels.critical : null;
  const parts = [bdi(label), labels.separator, bdi(value)];
  return mark ? [...parts, ` (${mark})`] : parts;
}

/** manyui-core's `secret_entry_text_with`: the label, then one `*` a character. */
function secretEntryText(labels, { label, repeat, length, cursor }) {
  const parts = [];
  if (label) {
    parts.push(bdi(label), `${repeat === "first" ? " (1/2)" : repeat === "second" ? " (2/2)" : ""}${labels.separator}`);
  }
  let mask = "*".repeat(Math.min(length, SECRET_MASK_DRAWN));
  if (length > SECRET_MASK_DRAWN) mask += "+";
  if (cursor) mask += "_";
  parts.push(mask);
  return parts;
}

/** manyui-core's `secret_entry_spoken`: never the mask. */
function secretEntrySpoken(labels, { label, repeat, length }) {
  const words = [];
  if (repeat === "first") words.push(labels.firstOfTwo);
  if (repeat === "second") words.push(labels.confirmation);
  words.push(labels.maskedField);
  words.push(length === 0 ? labels.empty : length === 1 ? `1 ${labels.character}` : `${length} ${labels.characters}`);
  return label ? [bdi(label), `, ${words.join(", ")}`] : [words.join(", ")];
}

/** The CSS colour of a tone (MUI-030). */
function toneVar(tone) {
  if (typeof tone === "object") {
    return `var(--manyui-tone-category-${tone.category})`;
  }
  return `var(--manyui-tone-${tone})`;
}

/** Text width in the label font, measured on a canvas. */
function textWidth() {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return (text) => text.length * 7;
  context.font = "12px sans-serif";
  return (text) => context.measureText(text).width;
}

/** Whether an input method is composing: its keys are not ours. */
function isComposing(event) {
  return event.isComposing || event.keyCode === 229 || event.key === "Process";
}

/** Keys of a tree or table (MUI-022). */
function listKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  switch (event.key) {
    case "ArrowUp": return "up";
    case "ArrowDown": return "down";
    case "ArrowLeft": return "left";
    case "ArrowRight": return "right";
    case "PageUp": return "page_up";
    case "PageDown": return "page_down";
    case "Home": return "home";
    case "End": return "end";
    case "Enter": return "activate";
    case "s": return "sort_next";
    case "S": return "sort_reverse";
    default: return null;
  }
}

/** Keys of tiles (MUI-022, MUI-029); back is Escape, Backspace or Alt+Left. */
function tileKey(event) {
  if (event.altKey && event.key === "ArrowLeft") return "back";
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  switch (event.key) {
    case "ArrowUp": return "up";
    case "ArrowDown": return "down";
    case "ArrowLeft": return "left";
    case "ArrowRight": return "right";
    case "Enter": return "activate";
    case "Escape":
    case "Backspace": return "back";
    default: return null;
  }
}
