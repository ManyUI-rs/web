// The engine of the ManyUI `web` adapter in WebAssembly: documents
// validated by manyui-core and the document controller (MUI-033). This file
// only carries JSON to and from the module; it has no dependency, opens no
// connection and keeps nothing (MUI-032).

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Load the module from `source`: the URL of `manyui_web.wasm` on the host's
 * origin, a `Response`, its bytes, or a compiled `WebAssembly.Module`.
 * Nothing is fetched implicitly (MUI-036).
 */
export async function init(source) {
  let instance;
  if (source instanceof WebAssembly.Module) {
    instance = await WebAssembly.instantiate(source, {});
  } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    ({ instance } = await WebAssembly.instantiate(source, {}));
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
  #exports;

  constructor(exports) {
    this.#exports = exports;
  }

  /** A new engine, one per component. */
  engine() {
    return new Engine(this.#exports);
  }
}

/** One component's document and controller. */
export class Engine {
  #exports;
  #handle;

  constructor(exports) {
    this.#exports = exports;
    this.#handle = exports.manyui_new();
  }

  #send(fn, text) {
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
    return JSON.parse(decoder.decode(new Uint8Array(exports.memory.buffer, at, length)));
  }

  /**
   * Show a `manyui-document/1` document (a string, or an object to
   * serialize). Answers `{ok: true, focus}`, with `untrusted`, the escaped
   * untrusted text, when the document holds some, or `{ok: false, error}`;
   * on an error nothing is shown any more.
   */
  show(document) {
    const text = typeof document === "string" ? document : JSON.stringify(document);
    return this.#send(this.#exports.manyui_show, text);
  }

  /**
   * A key, a pointer, a choice, a link followed, a filter's option, a
   * pager's move, `shown` after each draw, or `clear`.
   * Answers `{ok: true, event, focus}`, where `event` is `manyui-intent/1`
   * or null, or `{ok: false, error}`.
   */
  call(request) {
    return this.#send(this.#exports.manyui_call, JSON.stringify(request));
  }

  /** Drop the engine and its document. Idempotent. */
  drop() {
    if (this.#handle !== 0) {
      this.#exports.manyui_drop(this.#handle);
      this.#handle = 0;
    }
  }
}
