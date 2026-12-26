/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
const encoder = new TextEncoder;
const decoder = new TextDecoder("utf-8", { fatal: true });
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

export class ManyUI {
  #exports;
  constructor(exports) {
    this.#exports = exports;
  }
  engine() {
    return new Engine(this.#exports);
  }
  instrumentContract() {
    const exports = this.#exports;
    if (typeof exports.manyui_instrument_contract !== "function") {
      return null;
    }
    const length = exports.manyui_instrument_contract();
    return decoder.decode(new Uint8Array(exports.memory.buffer, exports.manyui_answer(), length));
  }
}

export class Engine {
  #exports;
  #handle;
  constructor(exports) {
    this.#exports = exports;
    this.#handle = this.#exports.manyui_new();
  }
  #send(fn, text) {
    if (this.#handle === 0) {
      throw new Error("manyui-web: engine dropped");
    }
    const bytes = encoder.encode(text);
    const exports = this.#exports;
    const ptr = exports.manyui_alloc(bytes.length);
    new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
    const length = fn(this.#handle, ptr, bytes.length);
    const at = exports.manyui_answer();
    const answer = JSON.parse(decoder.decode(new Uint8Array(exports.memory.buffer, at, length)));
    return answer;
  }
  show(document) {
    const text = typeof document === "string" ? document : JSON.stringify(document);
    return this.#send(this.#exports.manyui_show, text);
  }
  call(request) {
    return this.#send(this.#exports.manyui_call, JSON.stringify(request));
  }
  drop() {
    if (this.#handle !== 0) {
      this.#exports.manyui_drop(this.#handle);
      this.#handle = 0;
    }
  }
}
