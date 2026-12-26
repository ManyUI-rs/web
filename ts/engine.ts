/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */

// The engine of the ManyUI `web` adapter in WebAssembly: documents
// validated by manyui-core and the document controller (MUI-033). This file
// only carries JSON to and from the module; it has no dependency, opens no
// connection and keeps nothing (MUI-032).

/**
 * An edit of a text entry, as `manyui-intent/1` writes it (MUI-048): text
 * typed, committed by an input method or pasted; the grapheme cluster before
 * or after the caret removed; or the caret moved by a cluster, to an end, or
 * to a position counted in scalar values of the host's value.
 */
export type TextEdit =
  | { insert: string }
  | "backspace"
  | "delete"
  | { caret: "left" | "right" | "home" | "end" | { to: number } };

/** A `manyui-intent/1` event for the host (see manyui-intent-1.schema.json). */
export type Event =
  | { type: "choice"; version: "manyui-intent/1"; screen_id: string; choice: string }
  | {
      type: "item";
      version: "manyui-intent/1";
      screen_id: string;
      revision?: number;
      widget: string;
      action:
        | { type: "select" | "activate" | "toggle" | "parent"; item: string }
        | { type: "sort"; column: number; direction: "ascending" | "descending" }
        | { type: "need"; first: number; count: number }
        | { type: "back" }
        // A link to a route, a filter and a pager (MUI-046).
        | { type: "follow" }
        | { type: "filter"; option: string }
        | { type: "page"; step: "previous" | "next" };
    }
  // An edit of a text entry (MUI-048): the host applies it to its own value
  // and answers with exactly one new revision of the screen.
  | {
      type: "entry";
      version: "manyui-intent/1";
      screen_id: string;
      revision?: number;
      widget: string;
      edit: TextEdit;
    };

/** Why a document or request was refused: a stable code and IDs, no text. */
export interface Refusal {
  code: string;
  widget?: string;
  item?: string;
  /** The instrument trait concerned (MUI-056). */
  trait?: string;
  line?: number;
  column?: number;
}

/** The focused row or selected tile of each tree, table and tiles widget. */
export type Focus = Record<string, string | null>;

/**
 * Untrusted text escaped with manyui-core's `escape_untrusted` (MUI-046), by
 * widget ID: an untrusted widget's lines, or a tree's or table's untrusted
 * columns, by column index then held row. Draw it as text, as it is.
 */
export type Untrusted = Record<string, { lines: string[] } | { columns: Record<string, string[]> }>;

/**
 * The document shown, as the page draws it (MUI-057), when a text of it must
 * not be drawn as given: the same `manyui-document/1` object, with every text
 * holding a control escaped with manyui-core's `escape_controls`, literal
 * text with `escape_untrusted`, and a text entry's caret moved with its
 * value. IDs, routes and URLs are unchanged. Absent for any other document.
 */
export type Display = Record<string, unknown>;

/**
 * The engine's answer. `held` is true for a request held while an edit is in
 * flight (MUI-048): its event, if any, comes with the answer to the `shown`
 * that releases it, once the host has answered every edit. `events` holds a
 * recomposition's edits, in order, for the host. `outcome` is what OK or
 * Back gives instead of an event (MUI-052): `confirm`, OK on a screen
 * without choices, which the host handles as its Enter, or `cancel`, Back,
 * which it handles as its Escape. `answers`, from `show` and from an Enter
 * or OK that only confirmed it, is the choice Enter from a text entry and
 * OK answer now, to mark (CA-01): never an action (CA-03), nor a choice a
 * revision moved the target to until Enter or OK confirms it (KG-08d).
 */
export type Answer =
  | {
      ok: true;
      focus: Focus;
      event?: Event | null;
      events?: Event[];
      untrusted?: Untrusted;
      display?: Display;
      held?: boolean;
      outcome?: "confirm" | "cancel";
      answers?: string;
    }
  | { ok: false; error: Refusal };

export type ListKeyName =
  | "up" | "down" | "page_up" | "page_down" | "home" | "end"
  | "left" | "right" | "activate" | "sort_next" | "sort_reverse";
export type TileKeyName = "up" | "down" | "left" | "right" | "activate" | "back";

export type Request =
  | { op: "key"; widget: string; key: ListKeyName | TileKeyName; page?: number }
  | { op: "point"; widget: string; item: string }
  | { op: "choose"; choice: string }
  | { op: "follow"; widget: string }
  | { op: "filter"; widget: string; option: string }
  | { op: "page"; widget: string; step: "previous" | "next" }
  // A text entry (MUI-048): an edit, made on the revision drawn; a paste, one
  // insert once line breaks are spaces and controls removed; a press `at`
  // scalar values into the value as drawn (the `display` copy's), which the
  // engine maps to the host's value; Enter, the screen's.
  | { op: "edit"; widget: string; edit: TextEdit; revision?: number }
  | { op: "paste"; widget: string; text: string }
  | { op: "press"; widget: string; at: number; revision?: number }
  // What an input method composed over the drawn range `from`..`to`, in
  // scalar values of the value as drawn: the engine answers the edits that
  // replace it, in `events`. Enter answers only a screen marked `ok`.
  | { op: "recompose"; widget: string; from: number; to: number; text: string; revision?: number }
  | { op: "enter"; widget: string }
  // The OK and Back buttons of a screen marked `ok` or `back` (MUI-052): OK
  // does what Enter does, Back what Escape does.
  | { op: "ok" }
  | { op: "back" }
  | { op: "shown" }
  | { op: "clear" };

/** What `manyui_web.wasm` exports (src/abi.rs). */
interface Exports {
  memory: WebAssembly.Memory;
  manyui_alloc(length: number): number;
  manyui_new(): number;
  manyui_drop(handle: number): void;
  manyui_show(handle: number, ptr: number, length: number): number;
  manyui_call(handle: number, ptr: number, length: number): number;
  manyui_answer(): number;
  /** Absent from a module built before instruments (MUI-056). */
  manyui_instrument_contract?(): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Load the module from `source`: the URL of `manyui_web.wasm` on the host's
 * origin, a `Response`, its bytes, or a compiled `WebAssembly.Module`.
 * Nothing is fetched implicitly (MUI-036).
 */
export async function init(
  source: string | URL | Response | ArrayBuffer | ArrayBufferView | WebAssembly.Module,
): Promise<ManyUI> {
  let instance: WebAssembly.Instance;
  if (source instanceof WebAssembly.Module) {
    instance = await WebAssembly.instantiate(source, {});
  } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    // `BufferSource` leaves out views of a shared buffer, which WebAssembly
    // refuses anyway.
    ({ instance } = await WebAssembly.instantiate(source as BufferSource, {}));
  } else {
    const response = source instanceof Response ? source : await fetch(source);
    if (!response.ok) {
      throw new Error(`manyui-web: fetching the module failed (${response.status})`);
    }
    ({ instance } = await WebAssembly.instantiateStreaming(response, {}));
  }
  return new ManyUI(instance.exports);
}

/** A loaded module; engines share its memory. */
export class ManyUI {
  #exports: WebAssembly.Exports;

  /** The exports of an instance of `manyui_web.wasm`; `init` gives one. */
  constructor(exports: WebAssembly.Exports) {
    this.#exports = exports;
  }

  /** A new engine, one per component. */
  engine(): Engine {
    return new Engine(this.#exports);
  }

  /**
   * The version of the anywidget-instruments trait contract that this
   * module's manyui-core pins (MUI-056), such as "0.1.0.dev0": the documents
   * it accepts were validated against it, and a host's `contract.json` must
   * have the same `version`. Null for a module built without it.
   */
  instrumentContract(): string | null {
    // The module's own exports, as src/abi.rs declares them.
    const exports = this.#exports as unknown as Exports;
    if (typeof exports.manyui_instrument_contract !== "function") {
      return null;
    }
    const length = exports.manyui_instrument_contract();
    return decoder.decode(new Uint8Array(exports.memory.buffer, exports.manyui_answer(), length));
  }
}

/** One component's document and controller. */
export class Engine {
  #exports: Exports;
  #handle: number;

  /** The exports of an instance of `manyui_web.wasm`; `ManyUI.engine` gives one. */
  constructor(exports: WebAssembly.Exports) {
    // The module's own exports, as src/abi.rs declares them.
    this.#exports = exports as unknown as Exports;
    this.#handle = this.#exports.manyui_new();
  }

  #send(fn: (handle: number, ptr: number, length: number) => number, text: string): Answer {
    if (this.#handle === 0) {
      throw new Error("manyui-web: engine dropped");
    }
    const bytes = encoder.encode(text);
    const exports = this.#exports;
    const ptr = exports.manyui_alloc(bytes.length);
    // The memory may have grown: view it after allocating.
    new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
    const length = fn(this.#handle, ptr, bytes.length);
    const at = exports.manyui_answer();
    // The engine answers JSON of the shape of `Answer` (src/lib.rs).
    const answer: Answer = JSON.parse(decoder.decode(new Uint8Array(exports.memory.buffer, at, length)));
    return answer;
  }

  /**
   * Show a `manyui-document/1` document (a string, or an object to
   * serialize). Answers `{ok: true, focus}`, with `untrusted`, the escaped
   * untrusted text, when the document holds some, or `{ok: false, error}`;
   * on an error nothing is shown any more.
   */
  show(document: string | object): Answer {
    const text = typeof document === "string" ? document : JSON.stringify(document);
    return this.#send(this.#exports.manyui_show, text);
  }

  /**
   * A key, a pointer, a choice, a link followed, a filter's option, a
   * pager's move, a text entry's edit, paste, press or Enter, OK or Back,
   * `shown` after each draw, or `clear`.
   * Answers `{ok: true, event, focus}`, where `event` is `manyui-intent/1`
   * or null, with `outcome` for OK or Back when it gives no event, or
   * `{ok: false, error}`.
   */
  call(request: Request): Answer {
    return this.#send(this.#exports.manyui_call, JSON.stringify(request));
  }

  /** Drop the engine and its document. Idempotent. */
  drop(): void {
    if (this.#handle !== 0) {
      this.#exports.manyui_drop(this.#handle);
      this.#handle = 0;
    }
  }
}
