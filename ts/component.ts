/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */

// The ManyUI `web` component: draws a validated document in an element and
// turns keys and pointers into `manyui-intent/1` events through the engine
// (MUI-033, MUI-034). It executes nothing, opens no connection and keeps
// nothing (MUI-032). Styles are in `manyui-web.css`; tones come from the
// CSS custom properties `--manyui-tone-*` (MUI-030).
//
// Its scheme is the `scheme` option. "inherit", the default, draws in the
// page's colours, as custom properties the page sets on any ancestor, and
// paints no background. "light" or "dark", or the page's
// `prefers-color-scheme` with "auto", followed as it changes, are the
// component's own: the root carries the scheme drawn in `data-scheme`, and
// the stylesheet gives each its palette and background, the instruments'
// `--awi-*` properties included (MUI-045: light and dark themes).
//
// Console widgets (MUI-046), secret and text entries (MUI-047, MUI-048),
// drawing areas (MUI-055) and instruments (MUI-056) are drawn with the
// text manyui-core gives the other renderers (`status_text`, `link_text`,
// `filter_text`, `pager_text`, `secret_entry_text`, `text_entry_text`,
// `drawing_text`, `instrument_text`). Untrusted text is drawn only as the
// engine escaped it, with manyui-core's `escape_untrusted`, and always as
// text, never as markup.
//
// With the `instruments` option, instruments are drawn by the
// anywidget-instruments bundle the host pins and serves (instruments.ts),
// their text equivalent kept for assistive technology; without it, or on
// any failure, as their text equivalent.
//
// Public text holds any character (MUI-057). Each text of the document is
// drawn in its own bidirectional isolate, a `<bdi dir="auto">`, so that no
// character of one text reorders another, a label, a separator or a mark,
// and an embedding it leaves open is closed at its end (UT-10, UT-11).
// Texts holding controls, and literal text (UT-13), are drawn as the engine
// escaped them with manyui-core, from the copy of the document it answers
// in `display` (UT-02). The root carries the document's `dir` and `lang`.
//
// A text entry (MUI-048) is edited by the host, never here: its field draws
// the document's value only, and every key, typed or committed text, paste
// and press goes to the engine as a request, which answers the entry
// intent for the host. The engine counts the edits in flight and holds
// Enter, choices and every other intent until the host has answered them
// all and its document is drawn. Edits and carets refer to the host's
// value, never to the escaped copy drawn (TA-57): a press sends the place
// pressed in the text drawn, and the engine maps it to the value.

import type { Event, ManyUI, Refusal } from "./engine.js";
import type { Answer, Engine, Focus, ListKeyName, Request, TextEdit, TileKeyName, Untrusted } from "./engine.js";
import type { InstrumentWidget, RangeColours } from "./instruments.js";
import { InstrumentHost } from "./instruments.js";

export interface Size {
  /** The element's size, in CSS pixels. */
  width: number;
  height: number;
  devicePixelRatio: number;
  /** The size a tiles widget gets: lay tiles out for it (MUI-037). */
  tiles: { width: number; height: number };
}

export interface Labels {
  warning: string;
  unknown: string;
  notProvided: string;
  check: Record<"passed" | "failed" | "skipped" | "pending", string>;
  step: Record<"started" | "done" | "failed", string>;
  equivalent: string;
  /** As manyui-core's `Labels` (MUI-046 to MUI-049). */
  separator: string;
  caution: string;
  critical: string;
  untrusted: string;
  unavailable: string;
  maskedField: string;
  firstOfTwo: string;
  confirmation: string;
  empty: string;
  character: string;
  characters: string;
  /** The accessible names of a pager's `<` and `>`. */
  previousPage: string;
  nextPage: string;
  /** The OK and Back buttons (MUI-052), as manyui-core's `Labels`. */
  ok: string;
  back: string;
}

const SVG = "http://www.w3.org/2000/svg";
const GRID = 10000;
/** As manyui-core's `SECRET_MASK_DRAWN`. */
const SECRET_MASK_DRAWN = 65536;

/** Default English labels; the host may replace any of them. */
export const LABELS: Labels = {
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
  ok: "OK",
  back: "Back",
};

export interface Options {
  /** The module returned by `init`. */
  manyui: ManyUI;
  /** Every event, to check against the document shown and decide on. */
  onIntent?: (event: Event) => void;
  /** When mounted and on every resize. */
  onSize?: (size: Size) => void;
  /**
   * Why a document was refused: nothing is drawn. Also why instruments are
   * drawn as their text equivalent (MUI-056): a code starting with
   * `instruments.`, with the instrument's ID when it concerns one.
   */
  onError?: (refusal: Refusal) => void;
  /**
   * What the OK and Back buttons give that is no event (MUI-052): "confirm",
   * OK on a screen without choices, to handle as the host's Enter, and
   * "cancel", Back, to handle as its Escape. On a screen marked `"back":
   * true`, Back is drawn only for a host that gives this, and so is OK on
   * a screen marked `"ok": true` without choices: never a button that does
   * nothing.
   */
  onOutcome?: (outcome: "confirm" | "cancel") => void;
  labels?: Partial<Labels>;
  /**
   * How a pointer opens a tile or a tree or table row: "double" (the
   * default) selects on a click and activates on a double click; "click"
   * activates on a single click, once the selection is drawn (MUI-034).
   * A click with Ctrl, Shift, Alt or Meta only selects, and a click on a
   * tree row's expander only selects and toggles.
   */
  activateOn?: "double" | "click";
  /**
   * Origins, such as "https://docs.example", whose external links open in
   * a new tab (MUI-040, MUI-046). Any other external link is shown as text
   * only. None by default.
   */
  externalOrigins?: Iterable<string>;
  /**
   * Whether the document's title is shown (the default). When false, it is
   * hidden visually and kept for screen readers, for a host whose own
   * heading already names the panel.
   */
  showTitle?: boolean;
  /**
   * "normal" (the default) or "compact": tighter tree and table rows, a
   * smaller indent and a tinted focused row, for a narrow side panel.
   */
  density?: "normal" | "compact";
  /**
   * Draw instruments with anywidget-instruments' own front end (MUI-056):
   * the bundle the host pins by SHA-256 and serves on its own origin. None
   * by default: instruments are drawn as their text equivalent.
   */
  instruments?: Instruments;
  /**
   * The colours. "inherit" (the default): the page's, read from custom
   * properties on any ancestor, with the light palette as fallback, and no
   * background of its own. "light", "dark", or "auto", which follows the
   * page's `prefers-color-scheme` and changes with it: the component's own
   * palette (WCAG AA) and background, the root's `data-scheme` saying the
   * scheme drawn, "light" or "dark".
   */
  scheme?: "inherit" | "light" | "dark" | "auto";
}

/**
 * Where the host serves the pinned anywidget-instruments bundle, on the
 * page's origin (MUI-056): its ES module, its stylesheet and its
 * `contract.json`. A document never names any of them.
 */
export interface Instruments {
  module: string | URL;
  css: string | URL;
  contract: string | URL;
  /**
   * "page": the module runs in the page, allowed only for a display-only
   * bundle the host pins and serves itself. "frame", a sandboxed frame, is
   * reserved: it is refused for now (`instruments.isolation`), and
   * instruments are drawn as text.
   */
  isolation: "page" | "frame";
}

export interface Component {
  /** Draw a document, for instance each revision; false if refused. */
  render(document: string | object): boolean;
  /** The size a tiles widget gets, in CSS pixels. */
  tilesSize(): { width: number; height: number };
  /**
   * Change the scheme, as the `scheme` option; nothing once unmounted. The
   * same scheme again reads the colours again, the page's with "inherit",
   * and draws the instruments anew in them.
   */
  scheme(scheme: "inherit" | "light" | "dark" | "auto"): void;
  /** Remove everything; idempotent, so StrictMode can mount twice. */
  unmount(): void;
}

// The document as the component reads it: `manyui-document/1`
// (manyui-document-1.schema.json), already validated by the engine, so
// only the fields drawn are typed here.

type Tone = string | { category: number };

interface Tile {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tone: Tone;
  frame: boolean;
  label?: string;
  detail?: string;
}

interface Column {
  header: string;
  align: "start" | "end";
}

/** A tree's or a table's row; only a tree's rows have a depth. */
interface Row {
  id: string;
  cells: string[];
  depth?: number;
  expandable?: boolean;
  expanded?: boolean;
}

interface ListWidget {
  type: "tree" | "table";
  id: string;
  columns: Column[];
  rows: Row[];
  window?: { offset: number; total: number };
  ancestors?: string[];
  sort?: { column: number; direction: "ascending" | "descending" };
}

interface TilesWidget {
  type: "tiles";
  id: string;
  equivalent: string;
  tiles: Tile[];
  shading?: "flat" | "cushion";
  fallback?: string;
}

interface LinkWidget {
  type: "link";
  id: string;
  label: string;
  target: { route: string } | { external: string };
}

interface FilterWidget {
  type: "filter";
  id: string;
  applies_to: string;
  label: string;
  options: { id: string; label: string }[];
  selected?: string;
}

interface PagerWidget {
  type: "pager";
  id: string;
  applies_to: string;
  label: string;
  previous: boolean;
  next: boolean;
}

interface SecretEntryWidget {
  type: "secret_entry";
  id: string;
  label: string;
  repeat?: "first" | "second";
  length: number;
  cursor: boolean;
}

interface TextEntryWidget {
  type: "text_entry";
  id: string;
  label: string;
  value: string;
  caret: number;
  enabled: boolean;
  error?: string;
}

type Widget =
  | { type: "group"; id: string; label: string; children: Widget[] }
  | { type: "text" | "muted" | "warning"; id: string; text: string }
  | { type: "field"; id: string; label: string; value: { known: string } | string }
  | { type: "check"; id: string; label: string; state: "passed" | "failed" | "skipped" | "pending" }
  | { type: "step"; id: string; label: string; state: "started" | "done" | "failed" }
  | { type: "elapsed"; id: string; label: string; seconds: number; running: boolean }
  | { type: "progress"; id: string; label: string; done: number; total?: number; unit?: string }
  | { type: "choice"; id: string; label: string; enabled: boolean }
  | ListWidget
  | TilesWidget
  | LinkWidget
  | { type: "status"; id: string; label: string; value: string; tone: string }
  | FilterWidget
  | PagerWidget
  | { type: "untrusted"; id: string; label: string }
  | SecretEntryWidget
  | TextEntryWidget
  | { type: "drawing"; id: string; name: string; text: string }
  | InstrumentWidget;

interface DrawnDocument {
  title: string;
  revision?: number;
  dir?: string;
  lang?: string;
  /** Enter answers this screen (MUI-052). */
  ok?: boolean;
  /** Escape goes back on this screen (MUI-052). */
  back?: boolean;
  /** The body's choices that are actions (MUI-051). */
  actions?: string[];
  root: Widget;
  footer?: Widget[];
}

/** What a part of the drawing holds: renderer text, or isolated document text. */
type Part = string | Node;

/** The options a mounted component keeps. */
interface Settings {
  onIntent?: (event: Event) => void;
  onSize?: (size: Size) => void;
  onError?: (refusal: Refusal) => void;
  onOutcome?: (outcome: "confirm" | "cancel") => void;
  activateOn: "double" | "click";
  showTitle: boolean;
}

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
export function mount(element: HTMLElement, options: Options): Component {
  return new MountedComponent(element, options);
}

class MountedComponent implements Component {
  #element: HTMLElement;
  #engine: Engine;
  #options: Settings;
  #labels: Labels;
  #root: HTMLDivElement;
  #probe: HTMLDivElement;
  /** The tiles area in the probe, measured. */
  #area: HTMLDivElement;
  #observer: ResizeObserver;
  #id = `manyui-${++uid}`;
  /** The document drawn, parsed, and the focus drawn with it. */
  #document: DrawnDocument | null = null;
  #focus: Focus = {};
  /** Untrusted text of the document drawn, as the engine escaped it. */
  #untrusted: Untrusted = {};
  /** Origins whose external links open. */
  #origins: Set<string>;
  #frame = 0;
  /** An activation waiting for its target to be drawn (MUI-029). */
  #pending: { widget: string; item: string | null } | null = null;
  /** An input method is composing in a text entry: drawing waits (MUI-048). */
  #composing = false;
  /** A document came while it composed: draw it once it ends. */
  #deferred = false;
  /** How many times a document was drawn. */
  #draws = 0;
  /** The revision of the document drawn: edits are made on it. */
  #drawnRevision: number | undefined;
  /**
   * The choice that OK and Enter from a text entry answer now, as the engine
   * says (CA-01, CA-03, KG-08d): marked, and describing OK.
   */
  #answers: string | null = null;
  #lastSize = "";
  /** What the drawing depends on in the last size: width, ratio, tiles. */
  #lastLayout = "";
  /** A size change waiting for the next frame. */
  #resizeFrame = 0;
  #mounted = true;
  /** Per collection drawn: move its drawn focus without a full redraw. */
  #refocus = new Map<string, (item: string | null) => void>();
  /** Per text entry drawn: put the caret at the document's caret. */
  #carets = new Map<string, () => void>();
  /** The host's instruments bundle, when it gave one (MUI-056). */
  #instruments: InstrumentHost | null = null;
  /** The scheme asked for; "auto" follows the page's, "inherit" its colours. */
  #scheme: "inherit" | "light" | "dark" | "auto" = "inherit";
  /** The page's `prefers-color-scheme: dark`, listened to while "auto". */
  #media: MediaQueryList | null = null;
  /** The instruments are rendered anew at the next draw: the colours changed. */
  #restyle = false;
  #onMedia = (): void => {
    if (this.#mounted) this.#applyScheme();
  };

  // Partial: a script without types may give no options at all.
  constructor(element: HTMLElement, { manyui, onIntent, onSize, onError, onOutcome, labels, activateOn = "double", externalOrigins = [], showTitle = true, density = "normal", instruments, scheme = "inherit" }: Partial<Options> = {}) {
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
    // An entry that is not an origin is the host's mistake: refused here.
    this.#origins = new Set(Array.from(externalOrigins, (origin) => new URL(origin).origin));
    if (instruments !== undefined) {
      this.#instruments = instrumentHost(element, manyui, instruments, {
        onError: (refusal) => this.#options.onError?.(refusal),
        // Loaded, or an instrument failed late: the current document again.
        onRedraw: () => {
          if (this.#mounted && this.#document) this.#draw();
        },
      });
    }
    this.#labels = { ...LABELS, ...labels };
    this.#root = document.createElement("div");
    this.#root.className = "manyui";
    // A host's narrow panel may ask for tighter rows (manyui-web.css).
    if (density === "compact") this.#root.dataset.density = "compact";
    // The scheme, before anything is drawn (manyui-web.css).
    this.#scheme = scheme;
    this.#listen();
    this.#applyScheme();
    // A key the person did not mean for this screen never activates: not
    // an input method's composition, not a held Enter, which would go on
    // to the next screen (MUI-022). This covers the choice buttons, which
    // the browser would otherwise click. In a text entry, an input method's
    // keys are its own: they are kept from ManyUI's handlers, never
    // cancelled, so that it composes (MUI-048).
    this.#root.addEventListener(
      "keydown",
      (event) => {
        const composing = isComposing(event);
        if (composing || (event.repeat && event.key === "Enter")) {
          if (!(composing && inTextEntry(event))) event.preventDefault();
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
    this.#area = area;
    this.#probe.append(area);
    element.append(this.#root, this.#probe);
    // The observer only schedules: measuring, telling the host and
    // redrawing happen in the next frame, never within the observation,
    // since a redraw may change the size observed (WebKit reports that as
    // a loop with undelivered notifications).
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

  /** The size a tiles widget gets, in CSS pixels. */
  tilesSize(): { width: number; height: number } {
    const box = this.#area.getBoundingClientRect();
    return { width: Math.round(box.width), height: Math.round(box.height) };
  }

  /**
   * Draw a `manyui-document/1` document (a string or an object), for
   * instance each new revision. A refused document leaves nothing drawn.
   */
  render(json: string | object): boolean {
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
    // The engine's copy when a text must be drawn escaped (MUI-057); IDs,
    // routes and URLs are the same in both. The engine validated it.
    const shown: unknown = answer.display ?? JSON.parse(text);
    this.#document = shown as DrawnDocument;
    this.#focus = answer.focus;
    this.#answers = answer.answers ?? null;
    this.#untrusted = answer.untrusted ?? {};
    this.#pending = null;
    this.#draw();
    return true;
  }

  /**
   * Change the scheme: "inherit", the page's colours, or "light", "dark",
   * or "auto", which follows the page's `prefers-color-scheme`. Called
   * again with the same scheme, it reads the colours again: instruments
   * are drawn anew in them, for a host whose own colours changed. Nothing
   * once unmounted.
   */
  scheme(scheme: "inherit" | "light" | "dark" | "auto"): void {
    checkScheme(scheme);
    if (!this.#mounted) {
      return;
    }
    this.#scheme = scheme;
    this.#listen();
    this.#applyScheme(true);
  }

  /** Listen to the page's scheme while "auto" only. */
  #listen(): void {
    const auto = this.#scheme === "auto";
    if (auto && !this.#media) {
      this.#media = globalThis.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
      this.#media?.addEventListener("change", this.#onMedia);
    } else if (!auto && this.#media) {
      this.#media.removeEventListener("change", this.#onMedia);
      this.#media = null;
    }
  }

  /**
   * Draw in the scheme asked for, or the page's. The stylesheet follows the
   * root's `data-scheme`, absent for "inherit". The instruments read their
   * colours when rendered, their ranges' included: when the scheme drawn
   * changes, or when `again` (the host's `scheme()`), they are rendered
   * anew in a new draw.
   */
  #applyScheme(again = false): void {
    const scheme = this.#scheme;
    const drawn = scheme === "inherit" ? undefined : scheme === "auto" ? (this.#media?.matches ? "dark" : "light") : scheme;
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

  /** Remove everything this component added; idempotent. */
  unmount(): void {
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
    // Each instrument's cleanup, its container, and the stylesheet's link.
    this.#instruments?.close();
    this.#engine.drop();
    this.#document = null;
    this.#untrusted = {};
    // An activation waiting for a drawing never comes after unmount.
    this.#pending = null;
    this.#composing = false;
    this.#deferred = false;
  }

  #resized(): void {
    if (!this.#mounted) {
      return;
    }
    const box = this.#element.getBoundingClientRect();
    const size: Size = {
      width: Math.round(box.width),
      height: Math.round(box.height),
      devicePixelRatio: globalThis.devicePixelRatio ?? 1,
      tiles: this.tilesSize(),
    };
    const key = JSON.stringify(size);
    if (key === this.#lastSize) {
      return;
    }
    this.#lastSize = key;
    this.#options.onSize?.(size);
    // Until the host answers, the current document is drawn scaled. A
    // height that changed with the drawing itself changes nothing drawn:
    // no redraw then.
    const layout = JSON.stringify([size.width, size.devicePixelRatio, size.tiles]);
    if (layout === this.#lastLayout) {
      return;
    }
    this.#lastLayout = layout;
    if (this.#document) {
      this.#draw();
    }
  }

  /** Send a request; emit its event; redraw when focus moved. */
  #call(request: Request): Answer | null {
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
    // A recomposition's edits, in order.
    for (const event of answer.events ?? []) {
      this.#options.onIntent?.(event);
    }
    // OK without choices, or Back: the host's Enter or Escape (MUI-052).
    if (answer.outcome) {
      this.#options.onOutcome?.(answer.outcome);
    }
    // Enter or OK confirmed a target a revision moved (KG-08d): it is
    // marked now, and the next one acts on it.
    if (answer.answers !== undefined && answer.answers !== this.#answers) {
      this.#answers = answer.answers;
      this.#mark();
    }
    return answer;
  }

  /** Activate `item` of `widget` once it is drawn focused (MUI-029). */
  #activate(widget: string, item: string): void {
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
  #activateKey(widget: string): void {
    const item = this.#focus[widget];
    if (this.#frame && item !== undefined) {
      this.#pending = { widget, item };
    } else {
      this.#call({ op: "key", widget, key: "activate" });
    }
  }

  #draw(): void {
    const doc = this.#document;
    if (!doc) {
      return;
    }
    // While an input method composes in a text entry, its text is drawn by
    // the platform in the field, and redrawing the field would end it: a
    // new document is drawn when it ends (MUI-048).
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
    // Keep keyboard focus on the same widget, and the same part of it (a
    // filter's option, a pager's move), across redraws.
    const focused = document.activeElement;
    const within =
      (focused instanceof HTMLElement || focused instanceof SVGElement) && this.#root.contains(focused)
        ? focused
        : null;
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
    // A host whose own heading names the panel may hide the title; it stays
    // for screen readers, which still get the screen's name (MUI-009).
    title.className = this.#options.showTitle ? "manyui-title" : "manyui-title manyui-hidden";
    title.append(bdi(doc.title));
    // The screen's base direction and language, when the document sets
    // them; otherwise those of the page (MUI-057).
    for (const name of ["dir", "lang"] as const) {
      const value = doc[name];
      if (value === undefined) {
        this.#root.removeAttribute(name);
      } else {
        this.#root.setAttribute(name, value);
      }
    }
    this.#root.replaceChildren(title, body, footer, ...(buttons ? [buttons] : []));
    // The instruments not drawn again have left: their cleanups run.
    this.#instruments?.end();
    if (active) {
      const same = part === undefined ? "" : `[data-part="${CSS.escape(part)}"]`;
      (
        this.#root.querySelector<HTMLElement | SVGElement>(`[data-widget="${CSS.escape(active)}"]${same}`) ??
        this.#root.querySelector<HTMLElement | SVGElement>(`[data-widget="${CSS.escape(active)}"]`)
      )?.focus({ preventScroll: true });
      // The caret too: a browser may fire no focus event on a field it
      // focuses again, or none at all without a window's focus.
      this.#carets.get(active)?.();
    }
    for (const row of this.#root.querySelectorAll(".manyui-focused")) {
      row.scrollIntoView({ block: "nearest" });
    }
    this.#painted();
  }

  /** Once the current drawing is painted, activation may act (MUI-029). */
  #painted(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => {
      this.#frame = requestAnimationFrame(() => {
        this.#frame = 0;
        if (!this.#mounted || !this.#document) {
          return;
        }
        // A request the engine held while edits were in flight is released
        // now, on the document drawn: its event comes with this answer.
        this.#call({ op: "shown" });
        const pending = this.#pending;
        this.#pending = null;
        if (pending && this.#focus[pending.widget] === pending.item) {
          this.#call({ op: "key", widget: pending.widget, key: "activate" });
        }
      });
    });
  }

  /**
   * The OK and Back buttons of `doc` (MUI-052), as manyui-raster draws them:
   * OK on a screen marked `"ok": true` that has no action of its own
   * (MUI-051), doing what Enter does, on the engine's target, or the
   * `confirm` outcome without choices; Back on a screen marked
   * `"back": true`, doing what Escape does. A button whose outcome no host
   * hears is not drawn: Back, and OK without choices, need `onOutcome`.
   * `enabled` says whether any choice is enabled, for OK to act on.
   */
  #chrome(doc: DrawnDocument): { ok: boolean; back: boolean; choices: boolean; enabled: boolean } {
    const listens = this.#options.onOutcome !== undefined;
    const choices: { id: string; enabled: boolean }[] = [];
    const walk = (widget: Widget): void => {
      if (widget.type === "group") {
        for (const child of widget.children) walk(child);
      } else if (widget.type === "choice") {
        choices.push(widget);
      }
    };
    walk(doc.root);
    const ok = doc.ok === true && (doc.actions ?? []).length === 0 && (choices.length > 0 || listens);
    const enabled = choices.some((choice) => choice.enabled);
    return { ok, back: doc.back === true && listens, choices: choices.length > 0, enabled };
  }

  /**
   * Mark the choice OK and Enter answer, and describe OK by it, in place:
   * the engine's `answers`, which follows the one rule it acts by (CA-01).
   */
  #mark(): void {
    for (const choice of this.#root.querySelectorAll<HTMLButtonElement>("button.manyui-choice")) {
      if (choice.dataset.choice === this.#answers) {
        choice.id = `${this.#id}-${choice.dataset.choice}-choice`;
        choice.setAttribute("aria-current", "true");
      } else {
        choice.removeAttribute("id");
        choice.removeAttribute("aria-current");
      }
    }
    const ok = this.#root.querySelector<HTMLButtonElement>('.manyui-buttons [data-part="ok"]');
    if (ok && this.#answers !== null) {
      ok.setAttribute("aria-describedby", `${this.#id}-${this.#answers}-choice`);
    } else {
      ok?.removeAttribute("aria-describedby");
    }
  }

  /** Back then OK, at the end of the screen, or null when neither is drawn. */
  #buttons(chrome: { ok: boolean; back: boolean; choices: boolean; enabled: boolean }): HTMLDivElement | null {
    if (!chrome.ok && !chrome.back) {
      return null;
    }
    const area = document.createElement("div");
    area.className = "manyui-buttons";
    const button = (part: "ok" | "back", label: string): HTMLButtonElement => {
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
        // Every choice disabled: OK has nothing to answer.
        ok.disabled = true;
      }
      area.append(ok);
    }
    return area;
  }

  #widget(widget: Widget): HTMLElement {
    const labels = this.#labels;
    // An element holding `parts`: strings are the renderer's own text,
    // nodes are document text already isolated (`bdi`).
    const el = <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      className?: string | null,
      ...parts: Part[]
    ): HTMLElementTagNameMap[K] => {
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
        if (widget.id === this.#answers) {
          // The choice OK and Enter answer, as manyui-raster's radio dot
          // marks its cursor, by the engine's one rule (CA-01, CA-03,
          // KG-08d): drawn with a dot and bold, never colour alone
          // (MUI-030), and current for assistive technology; OK is
          // described by it.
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
        const escaped = this.#untrusted[widget.id];
        for (const line of escaped && "lines" in escaped ? escaped.lines : []) {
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
        // Its text equivalent, as the TUI draws it (MUI-056).
        const p = el("p", "manyui-instrument", bdi(widget.name), labels.separator, bdi(widget.text));
        p.dataset.kind = widget.kind;
        // Drawn by the host's bundle, when it gave one and it loaded: the
        // text equivalent stays, for assistive technology only, and the
        // drawing is hidden from it, as on the desktop the drawing's own
        // value interface would be read in its place.
        const view = this.#instruments?.view(widget, () => this.#rangeColours()) ?? null;
        if (!view) return p;
        p.classList.add("manyui-hidden");
        const box = el("div", "manyui-instrument-drawn", p, view);
        box.dataset.kind = widget.kind;
        return box;
      }
      default:
        // The engine refused anything else already.
        throw new Error("manyui-web: unexpected widget");
    }
  }

  /**
   * The colours of the ranges' roles, from the scheme: the component's
   * `--manyui-range-*` properties, as the page or the scheme sets them, else
   * the light palette, resolved by the stylesheet on the root, so that the
   * module's `ranges` trait gets colours and never a document's.
   */
  #rangeColours(): RangeColours {
    const style = getComputedStyle(this.#root);
    const tone = (name: string): string => style.getPropertyValue(name).trim();
    return {
      normal: tone("--manyui-resolved-range-normal"),
      warning: tone("--manyui-resolved-range-warning"),
      alarm: tone("--manyui-resolved-range-alarm"),
    };
  }

  #list(widget: ListWidget): HTMLElement {
    const tree = widget.type === "tree";
    const focused = this.#focus[widget.id];
    // Untrusted columns: headers marked, cells as the engine escaped them
    // (MUI-046), by column index then row.
    const escapedColumns = this.#untrusted[widget.id];
    const untrusted: Record<string, string[]> =
      escapedColumns && "columns" in escapedColumns ? escapedColumns.columns : {};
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
      if (widget.sort !== undefined && widget.sort.column === index) {
        th.setAttribute("aria-sort", widget.sort.direction);
      }
      head.append(th);
    });
    const body = table.createTBody();
    const drawn = new Map<string | null, HTMLTableRowElement>();
    widget.rows.forEach((row, index) => {
      const tr = body.insertRow();
      drawn.set(row.id, tr);
      tr.id = `${box.id}-row-${index}`;
      tr.dataset.item = row.id;
      tr.setAttribute("aria-rowindex", String(offset + index + 2));
      // A tree's rows always have a depth (the engine validated them).
      const depth = row.depth ?? 0;
      if (tree) {
        tr.setAttribute("aria-level", String(depth + 1));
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
          td.style.paddingInlineStart = `calc(${Math.min(depth, 16)} * var(--manyui-indent, 1.25em) + 0.25em)`;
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
    const item = (event: MouseEvent) => closest(event, "tr[data-item]")?.dataset.item;
    // A click selects. With `activateOn: "click"` (the host's choice,
    // MUI-034), a plain click on a row activates it, once it is drawn
    // focused (MUI-029); a click with a modifier only selects.
    const single = this.#options.activateOn === "click";
    const modified = (event: MouseEvent) => event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
    const onExpander = (event: MouseEvent) => closest(event, ".manyui-expander[data-expanded]");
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
      const row = box.querySelector<HTMLTableRowElement>("tbody tr");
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
  #link(widget: LinkWidget): HTMLElement {
    const p = document.createElement("p");
    p.className = "manyui-link-line";
    const target = widget.target;
    const route = "route" in target ? target.route : undefined;
    const to = "route" in target ? target.route : target.external;
    let link: HTMLElement;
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
        if (event.key !== "Enter" || event.altKey || event.ctrlKey || event.metaKey) return;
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

  /** Whether an external URL's origin is one the host allowed. */
  #opens(url: string): boolean {
    try {
      return this.#origins.has(new URL(url).origin);
    } catch {
      return false;
    }
  }

  /** A filter (MUI-046): one button per option; the chosen one marked `[x]`. */
  #filter(widget: FilterWidget): HTMLElement {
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
  #pager(widget: PagerWidget): HTMLElement {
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
    const move = (step: "previous" | "next", text: string, label: string) => {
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
   * A text entry (MUI-048): the label, the host's value and the host's
   * error as a warning. The field draws the document's value only, escaped
   * as the engine drew it when it holds a control; an enabled one takes
   * edits (`#editable`), a disabled one is read only.
   */
  #textEntry(widget: TextEntryWidget): HTMLElement {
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
    field.setAttribute("aria-labelledby", label.id);
    // The value is one isolate (MUI-057).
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

  /**
   * An enabled text entry's field takes edits (MUI-048). It is editable, so
   * that it gets the keyboard, the input method and the clipboard, but
   * nothing edits it here: every input is cancelled and sent to the engine,
   * in key order, as an edit of the host's value, and the field changes
   * only with the host's next document. The caret is the browser's, placed
   * at the document's caret, which the engine moved into the text drawn.
   * The text an input method composes is the platform's, drawn at the
   * caret and never sent; once committed it is one insert, and the field
   * is drawn again from the document.
   */
  #editable(widget: TextEntryWidget, field: HTMLElement, value: HTMLElement): void {
    const id = widget.id;
    field.contentEditable = "true";
    field.tabIndex = 0;
    field.spellcheck = false;
    field.translate = false;
    field.setAttribute("aria-readonly", "false");
    field.setAttribute("aria-multiline", "false");
    field.setAttribute("autocapitalize", "off");
    // Not honoured by every phone keyboard: what it corrects comes as a
    // recomposition, which the host checks as any edit.
    field.setAttribute("autocorrect", "off");
    field.setAttribute("inputmode", "text");
    // The key a phone's keyboard shows for Enter: "go" where Enter answers
    // the screen (MUI-052), else "done", which only closes the keyboard.
    field.setAttribute("enterkeyhint", this.#document?.ok === true ? "go" : "done");
    // The text drawn, by scalar value, as the engine drew it; the caret
    // counts scalar values, the DOM UTF-16 code units.
    const drawn = Array.from(widget.value);
    const caret = drawn.slice(0, widget.caret).join("").length;
    const place = () => {
      const selection = document.getSelection();
      if (!selection || document.activeElement !== field) return;
      const text = value.firstChild;
      if (text instanceof Text) {
        selection.collapse(text, Math.min(caret, text.length));
      } else {
        selection.collapse(value, 0);
      }
    };
    this.#carets.set(id, place);
    field.addEventListener("focus", place);
    // Made on the document drawn: a caret moved to a position is bound to
    // its revision, a relative edit composes on the host's echo.
    const edit = (change: TextEdit) =>
      this.#call({ op: "edit", widget: id, edit: change, revision: this.#drawnRevision });
    const enter = () => this.#call({ op: "enter", widget: id });
    field.addEventListener("keydown", (event) => {
      // An input method's keys are its own (the root's capture stops them).
      if (isComposing(event)) return;
      const command = event.ctrlKey || event.metaKey;
      switch (event.key) {
        case "Enter":
          // The screen's Enter, never a line break; the engine holds it
          // while an edit is in flight. A held Enter never repeats.
          event.preventDefault();
          if (!command && !event.altKey && !event.repeat) enter();
          return;
        case "Backspace":
        case "Delete":
          // With Ctrl, Alt or Meta, a word or a line, which `beforeinput`
          // cancels: there are no such edits in this stage.
          if (command || event.altKey) return;
          event.preventDefault();
          edit(event.key === "Backspace" ? "backspace" : "delete");
          return;
        case "ArrowLeft":
        case "ArrowRight":
        case "Home":
        case "End": {
          // Alt with an arrow is the browser's: back and forward.
          if (event.altKey) return;
          // The caret moves when the host says so. With Shift or Ctrl, a
          // selection or a word, it does not move in this stage.
          event.preventDefault();
          if (command || event.shiftKey) return;
          const move =
            event.key === "ArrowLeft" ? "left"
            : event.key === "ArrowRight" ? "right"
            : event.key === "Home" ? "home"
            : "end";
          edit({ caret: move });
          return;
        }
        case "ArrowUp":
        case "ArrowDown":
        case "PageUp":
        case "PageDown":
          // One line: there is nothing to move to.
          event.preventDefault();
          return;
        default:
          // No selection in this stage: nothing selects the whole value.
          if (command && !event.altKey && event.key.toLowerCase() === "a") event.preventDefault();
      }
    });
    field.addEventListener("beforeinput", (event) => {
      // The text an input method composes: the platform draws it at the
      // caret, and it cannot be cancelled. It is never sent.
      if (event.inputType === "insertCompositionText") return;
      // Nothing else edits the field: every edit goes to the host.
      event.preventDefault();
      if (this.#composing || event.isComposing) return;
      switch (event.inputType) {
        // Typed text, dead keys and AltGr included.
        case "insertText":
          if (event.data) edit({ insert: event.data });
          return;
        // From keyboards that send no Backspace or Delete key, such as some
        // on-screen ones.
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
      // Only the committed text is an edit. What the platform left in the
      // field, against the text drawn, says what it is: text added at the
      // caret is one insert, which composes on edits in flight; anything
      // else, such as a phone's keyboard recomposing a committed word the
      // caret entered, replaces a range of the value, never inserted again.
      const change = composed(drawn, Array.from(field.textContent ?? ""), widget.caret);
      if (change?.kind === "insert") {
        edit({ insert: change.text });
      } else if (change) {
        const { from, to, text } = change;
        this.#call({ op: "recompose", widget: id, from, to, text, revision: this.#drawnRevision });
      }
      // The composed text was drawn in the field: draw the host's document
      // again, the latest, unless the host's answer was drawn already.
      if (this.#draws === draws) this.#draw();
    });
    // Should a composition end without its event, drawing goes on.
    field.addEventListener("focusout", () => {
      if (!this.#composing) return;
      this.#composing = false;
      if (this.#deferred) this.#draw();
    });
    // One insert; the engine turns line breaks into spaces and removes
    // controls, as manyui-core defines them.
    field.addEventListener("paste", (event) => {
      event.preventDefault();
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text) this.#call({ op: "paste", widget: id, text });
    });
    // Ctrl+C copies the value as drawn: a control as its escape, never raw.
    // Pasted back, the escape is text: `<U+0007>`, never the control.
    field.addEventListener("copy", (event) => {
      event.preventDefault();
      event.clipboardData?.setData("text/plain", widget.value);
    });
    // A press places the caret where the host says: the browser's own move
    // is cancelled, and the place pressed in the text drawn goes to the
    // engine, which finds the value's nearest boundary (TA-57).
    field.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || this.#composing) return;
      event.preventDefault();
      field.focus({ preventScroll: true });
      place();
      const at = drawnOffset(value, event.clientX, event.clientY);
      if (at !== null) this.#call({ op: "press", widget: id, at, revision: this.#drawnRevision });
    });
  }

  #tiles(widget: TilesWidget): HTMLElement {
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
    const node = (tag: string, attributes: Record<string, string | number>, parent: Element = svg): SVGElement => {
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
    const edge = (value: number, size: number) => Math.round((value * size) / GRID);
    const measure = textWidth();
    // Measure only when a rough bound cannot decide (labels are 4 to 9
    // pixels a character in the label font).
    const fits = (text: string, room: number) =>
      text.length * 4 > room ? false : text.length * 9 <= room ? true : measure(text) <= room;
    // What was drawn of each tile: its cells, and whether its label is.
    const drawn = new Map<string | null, { tile: Tile; rect: [number, number, number, number]; named: boolean }>();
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
      const shown = { tile, rect: [x0, y0, x1, y1] as [number, number, number, number], named: false };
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
      const lines = [tile.label, tile.frame ? null : tile.detail].filter((line): line is string => Boolean(line));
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
    const refocus = (id: string | null) => {
      const chosen = drawn.get(id);
      const place = (rect: SVGElement, inset: number) => {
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
      name.replaceChildren(...(tile && !chosen?.named ? joined([tile.label, tile.detail], "  ") : []));
      name.hidden = !name.textContent;
    };
    refocus(selected);
    this.#refocus.set(widget.id, refocus);

    // The item under the pointer, in what was drawn.
    const item = (event: MouseEvent) => closest(event, "g[data-item]")?.dataset.item;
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
 * The host of the `instruments` option (MUI-056). Its URLs are resolved
 * against the page; any not on the page's origin, and the reserved
 * "frame" isolation, are refused when the first instrument is drawn, with
 * `onError`, and every instrument stays text.
 */
function instrumentHost(
  element: HTMLElement,
  manyui: ManyUI,
  instruments: Instruments,
  callbacks: { onError: (refusal: Refusal) => void; onRedraw: () => void },
): InstrumentHost {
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
  // A URL that does not parse is the host's mistake: refused here.
  const files = {
    module: new URL(module, document.baseURI),
    css: new URL(css, document.baseURI),
    contract: new URL(contract, document.baseURI),
  };
  const page = globalThis.location?.origin;
  const refused =
    isolation === "frame"
      ? "instruments.isolation"
      : Object.values(files).some((url) => url.origin !== page)
        ? "instruments.origin"
        : undefined;
  return new InstrumentHost({
    files: { module: files.module.href, css: files.css.href, contract: files.contract.href },
    version: typeof manyui.instrumentContract === "function" ? manyui.instrumentContract() : null,
    refused,
    element,
    ...callbacks,
  });
}

/** A scheme option: "inherit", "light", "dark" or "auto"; anything else throws. */
function checkScheme(scheme: unknown): void {
  if (scheme !== "inherit" && scheme !== "light" && scheme !== "dark" && scheme !== "auto") {
    throw new Error('manyui-web: scheme is "inherit", "light", "dark" or "auto"');
  }
}

/** The drawn element matching `selector` that holds the event's target. */
function closest(event: MouseEvent, selector: string): HTMLElement | SVGElement | null | undefined {
  const target = event.target;
  return target instanceof Element ? target.closest<HTMLElement | SVGElement>(selector) : undefined;
}

/**
 * Document text in its own bidirectional isolate, whose direction is that of
 * its first strong character (MUI-057, UT-10). Always text, never markup.
 */
function bdi(text?: string): HTMLElement {
  const node = document.createElement("bdi");
  node.dir = "auto";
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The texts that are set, each isolated, joined by `separator`. */
function joined(texts: (string | undefined)[], separator: string): Part[] {
  return texts.filter(Boolean).flatMap((text, index): Part[] => (index ? [separator, bdi(text)] : [bdi(text)]));
}

/** manyui-core's `status_text`, its label and value isolated. */
function statusParts(labels: Labels, label: string, value: string, tone: string): Part[] {
  const mark = tone === "caution" ? labels.caution : tone === "critical" ? labels.critical : null;
  const parts: Part[] = [bdi(label), labels.separator, bdi(value)];
  return mark ? [...parts, ` (${mark})`] : parts;
}

/** manyui-core's `secret_entry_text_with`: the label, then one `*` a character. */
function secretEntryText(labels: Labels, { label, repeat, length, cursor }: SecretEntryWidget): Part[] {
  const parts: Part[] = [];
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
function secretEntrySpoken(labels: Labels, { label, repeat, length }: SecretEntryWidget): Part[] {
  const words: string[] = [];
  if (repeat === "first") words.push(labels.firstOfTwo);
  if (repeat === "second") words.push(labels.confirmation);
  words.push(labels.maskedField);
  words.push(length === 0 ? labels.empty : length === 1 ? `1 ${labels.character}` : `${length} ${labels.characters}`);
  return label ? [bdi(label), `, ${words.join(", ")}`] : [words.join(", ")];
}

/** The CSS colour of a tone (MUI-030). */
function toneVar(tone: Tone): string {
  if (typeof tone === "object") {
    return `var(--manyui-resolved-tone-category-${tone.category})`;
  }
  return `var(--manyui-resolved-tone-${tone})`;
}

/** Text width in the label font, measured on a canvas. */
function textWidth(): (text: string) => number {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return (text) => text.length * 7;
  context.font = "12px sans-serif";
  return (text) => context.measureText(text).width;
}

/**
 * What an input method changed in a text entry: `after`, the field's text
 * once it committed, against `before`, the text drawn, both by scalar value.
 * Text added at the drawn caret is an insert; any other change is the drawn
 * range it replaced and the text put there. Nothing changed: null.
 */
function composed(
  before: string[],
  after: string[],
  caret: number,
): { kind: "insert"; text: string } | { kind: "replace"; from: number; to: number; text: string } | null {
  const added = after.length - before.length;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c === b[i]);
  if (
    added > 0 &&
    same(after.slice(0, caret), before.slice(0, caret)) &&
    same(after.slice(caret + added), before.slice(caret))
  ) {
    return { kind: "insert", text: after.slice(caret, caret + added).join("") };
  }
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) end++;
  if (start === before.length && start === after.length) return null;
  return { kind: "replace", from: start, to: before.length - end, text: after.slice(start, after.length - end).join("") };
}

/** Whether an input method is composing: its keys are not ours. */
function isComposing(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229 || event.key === "Process";
}

/** Whether a key is pressed in a text entry that takes edits (MUI-048). */
function inTextEntry(event: KeyboardEvent): boolean {
  const target = event.target;
  return target instanceof Element && target.closest('.manyui-entry-field[contenteditable="true"]') !== null;
}

/** Where the browser finds a point in the text: either API, as it has. */
interface CaretPoints {
  caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?(x: number, y: number): Range | null;
}

/**
 * The place in the text drawn in `value` nearest to a point, in scalar
 * values from its start, or null when the point is not in its field. A
 * point before the text, or after it, is its start or its end.
 */
function drawnOffset(value: HTMLElement, x: number, y: number): number | null {
  const points = document as unknown as CaretPoints;
  let node: Node | null = null;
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
  if (!node || !field || !field.contains(node)) return null;
  const range = document.createRange();
  range.selectNodeContents(value);
  const where = range.comparePoint(node, offset);
  if (where !== 0) return where < 0 ? 0 : Array.from(value.textContent ?? "").length;
  range.setEnd(node, offset);
  return Array.from(range.toString()).length;
}

/** Keys of a tree or table (MUI-022). */
function listKey(event: KeyboardEvent): ListKeyName | null {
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
function tileKey(event: KeyboardEvent): TileKeyName | null {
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
