/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */

// A product console in a page (MUI-038 to MUI-044): the host of a
// product's console engine, compiled to WebAssembly with manyui-app's
// `export_engine!`. The engine turns API answers into views and intents
// into requests; this host performs the requests on the page's own origin
// with the product's session (its cookie, and its CSRF header on writes),
// keeps the route in the URL, and draws each view with the `web` component,
// on a phone or a computer. It decides nothing: the product's API does.
//
// Everything the engine gives (paths, routes) and everything the URL holds
// is checked here again: routes come from product data and from links
// anyone can craft.
import { mount } from "./component.js";
import type { Labels } from "./component.js";
import type { ManyUI } from "./engine.js";
import type { Event as Intent } from "./engine.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** Width classes, in CSS pixels (MUI-044). */
export const COMPACT_BELOW: 600 = 600;
export const EXPANDED_FROM: 960 = 960;

/** The default largest response body: 4 MiB. */
export const MAX_BODY_BYTES: number = 4 << 20;

export type WidthClass = "compact" | "medium" | "expanded";

export function widthClass(width: number): WidthClass {
  if (width < COMPACT_BELOW) return "compact";
  if (width < EXPANDED_FROM) return "medium";
  return "expanded";
}

export interface ConsoleLabels {
  menu: string;
  navigation: string;
  stale: string;
  signIn: string;
  refused: string;
  unreachable: string;
}

export const CONSOLE_LABELS: ConsoleLabels = {
  menu: "Menu",
  navigation: "Sections",
  stale: "This view has not been updated for a while.",
  signIn: "Sign in to continue.",
  refused: "This view cannot be shown.",
  unreachable: "The service cannot be reached.",
};

// Controls (C0, space, DEL, C1) and separators a path never holds raw.
// A space must be encoded (%20), as URL syntax requires; encoded, it is
// allowed, as in manyui-app's ApiPath.
const FORBIDDEN = /[\u0000- \u007f-\u009f\\;?#]/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
// Embeddings and overrides (U+202A to U+202E), isolates (U+2066 to
// U+2069), and the marks LRM, RLM and ALM.
const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/u;

function dotSegment(segment: string): boolean {
  const lower = segment.toLowerCase().replaceAll("%2e", ".");
  return lower === "." || lower === "..";
}

/** Whether `path` may be requested under the API base (MUI-039). */
export function checkPath(path: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  if (path.length > 4096 || FORBIDDEN.test(path) || BIDI.test(path)) return false;
  if (/%(2f|5c|25)/i.test(path)) return false;
  for (const segment of path.split("/").slice(1)) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (dotSegment(segment) || CONTROL.test(decoded) || BIDI.test(decoded)) return false;
  }
  return true;
}

/**
 * Whether `route` may be used (MUI-040), as manyui-app's Route: relative
 * (no leading "/"), no dot segment or encoded separator in its path, no
 * control, bidirectional character, raw space, backslash or "#".
 */
export function checkRoute(route: string): boolean {
  if (typeof route !== "string" || route.length === 0 || route.length > 2048) return false;
  if (/[\u0000- \u007f-\u009f\\#]/u.test(route) || BIDI.test(route)) return false;
  const path = route.split("?")[0];
  if (path.startsWith("/")) return false;
  for (const segment of path.split("/")) {
    if (/%(2f|5c|25)/i.test(segment) || dotSegment(segment)) return false;
  }
  return true;
}

function checkBase(base: string, name: string): string {
  if (typeof base !== "string" || !base.startsWith("/") || base.startsWith("//") || !base.endsWith("/") || !checkPath(base)) {
    throw new Error(`manyui-app: ${name} must be an absolute path ending in "/"`);
  }
  return base;
}

/** `path` under `base`, kept to this origin and the base's prefix, or null. */
export function apiUrl(base: string, path: string, query: [string, string][] = []): URL | null {
  if (!checkPath(path)) return null;
  const root = new URL(base, location.href);
  if (root.origin !== location.origin) return null;
  const prefix = root.pathname.replace(/\/+$/, "");
  const url = new URL(prefix + path, root);
  if (url.origin !== root.origin || !url.pathname.startsWith(prefix + "/")) return null;
  for (const [name, value] of query) url.searchParams.append(name, value);
  return url;
}

/** `route` under `consoleBase`, on this origin, or null. */
export function routeUrl(consoleBase: string, route: string): URL | null {
  if (!checkRoute(route)) return null;
  const base = new URL(consoleBase, location.origin);
  const url = new URL(route, base);
  if (url.origin !== location.origin || !url.pathname.startsWith(base.pathname)) return null;
  return url;
}

// What a console engine exports (manyui-app's `export_engine!`), and the
// JSON of manyui-app/1 it reads and answers (manyui-app's json.rs). The
// engine is the product's: its answers are checked here before use.

interface EngineExports {
  memory: WebAssembly.Memory;
  manyui_app_alloc(length: number): number;
  manyui_app_free(ptr: number, length: number): void;
  manyui_app_call(ptr: number, length: number): number;
  manyui_app_answer(): number;
}

type Query = [string, string][];

interface ApiRequest {
  id: number;
  method: string;
  path: string;
  query: Query;
  body: string | null;
}

interface PollEffect {
  type: "subscribe";
  kind: "poll";
  id: number;
  request: ApiRequest;
  periodMs: number;
}

interface StreamEffect {
  type: "subscribe";
  kind: "stream";
  id: number;
  path: string;
  query: Query;
  events: string[];
  resume: string | null;
  resumeQuery: string | null;
}

type Effect =
  | ({ type: "request" } & ApiRequest)
  | PollEffect
  | StreamEffect
  | { type: "unsubscribe"; id: number }
  | { type: "resumeAt"; subscription: number; resume: string }
  | { type: "redraw" }
  | { type: "navigate" | "replace"; route: string }
  | { type: "signIn" }
  | { type: "handOff"; path: string; label: string };

interface View {
  route: string;
  navigation: { route: string; label: string; current: boolean }[];
  staleAfterMs: number | null;
  document: Record<string, unknown>;
}

type AppAnswer =
  | { ok: true; effects: Effect[]; view?: View }
  | { ok: false; error: { code: string } };

type AppCall =
  | { call: "open"; route: string }
  | { call: "response"; request: number; status: number; body: string }
  | { call: "event"; subscription: number; event: string; data: string; id: string | null }
  | { call: "intent"; intent: Intent | { type: "navigate"; route: string } };

interface PollState {
  stopped: boolean;
  timer: number | undefined;
  stop(): void;
}

interface StreamState {
  resume: string | null;
  source: EventSource | null;
  retry: number | undefined;
  stopped: boolean;
  delay: number;
  stop(): void;
}

async function instantiate(source: ConsoleOptions["engine"]): Promise<WebAssembly.Instance> {
  if (source instanceof WebAssembly.Module) return WebAssembly.instantiate(source, {});
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    return (await WebAssembly.instantiate(source as BufferSource, {})).instance;
  }
  const response = source instanceof Response ? source : await fetch(source);
  if (!response.ok) throw new Error(`manyui-app: fetching the engine failed (${response.status})`);
  return (await WebAssembly.instantiateStreaming(response, {})).instance;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A body read up to `limit` bytes, null past it, undefined if not UTF-8. */
async function readCapped(response: Response, limit: number): Promise<string | null | undefined> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    response.body?.cancel();
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const read = await reader.read();
    if (read.done) break;
    const value = read.value;
    size += value.length;
    if (size > limit) {
      reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
}

function json(response: Response): boolean {
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return type === "application/json" || type.endsWith("+json");
}

/** The longest wait between two polls: 5 minutes. */
export const MAX_POLL_DELAY_MS: number = 300000;

/**
 * The wait before the next poll, in milliseconds: the period after an
 * answer, else what Retry-After says or twice the last wait, never below
 * the period and never above MAX_POLL_DELAY_MS (unless the period is).
 */
export function pollDelay(period: number, previous: number, failed: boolean, retryAfterMs: number | null = null): number {
  if (!failed) return period;
  const wanted = retryAfterMs ?? previous * 2;
  return Math.max(period, Math.min(wanted, MAX_POLL_DELAY_MS));
}

/** Seconds or an HTTP date in `Retry-After`, in milliseconds, or null. */
function retryAfter(response: Response): number | null {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

export interface ConsoleOptions {
  /** The `web` module from `init`. */
  manyui: ManyUI;
  /** The product engine's .wasm, built with `manyui_app::export_engine!`. */
  engine: string | URL | Response | BufferSource | WebAssembly.Module;
  /** The product API's base on this origin; default "/". Bases start and end with "/". */
  apiBase?: string;
  /** The URL path routes live under; default "/". */
  consoleBase?: string;
  /**
   * Where hand-offs go on this origin, outside `consoleBase`. Without it,
   * hand-offs are refused. A hand-off is followed only in answer to an intent.
   */
  webBase?: string;
  /** The route when the URL holds none, or one that is refused. */
  initialRoute?: string;
  /** Headers on every request but GET: the product's CSRF header. */
  writeHeaders?: Record<string, string>;
  /** The largest response body, in bytes; default MAX_BODY_BYTES. Larger or non-JSON bodies reach the engine as status 0. */
  maxBodyBytes?: number;
  /** The product answered 401. */
  onSignIn?: () => void;
  /**
   * Codes: "route", "path", "too-large", "content-type", "encoding", "hand-off",
   * "engine" (the engine trapped: the console stops), or a manyui-app/1 error.
   */
  onError?: (error: { code: string; detail?: string }) => void;
  labels?: Partial<Labels>;
  consoleLabels?: Partial<ConsoleLabels>;
  activateOn?: "double" | "click";
  /** The view's scheme, as for the component; "inherit" by default. */
  scheme?: "inherit" | "light" | "dark" | "auto";
}

export interface Console {
  open(route: string): void;
  widthClass(): WidthClass;
  /** Stop requests and streams and remove the console; idempotent. */
  unmount(): void;
}

/**
 * Mount a console in `root`. Options:
 * - `manyui`: the `web` module from `init`;
 * - `engine`: the product engine's .wasm (URL, Response, bytes or Module);
 * - `apiBase`: the product API's base on this origin, such as "/";
 * - `consoleBase`: the URL path routes live under, such as "/console/";
 * - `webBase`: where hand-offs go on this origin, outside `consoleBase`;
 * - `initialRoute`: the route when the URL holds none, or a refused one;
 * - `writeHeaders`: headers on every request but GET, such as the
 *   product's CSRF header `{"X-ClusterConsole-Session": "1"}`;
 * - `maxBodyBytes`: the largest response body (default 4 MiB);
 * - `onSignIn`: called when the product answers 401;
 * - `labels`, `consoleLabels`, `activateOn`, `scheme`: as for the component.
 * Bases are absolute paths ending in "/". The product's event streams must
 * answer without redirects, which EventSource cannot refuse.
 * Returns `{open(route), widthClass(), unmount()}`.
 */
export async function mountConsole(root: HTMLElement, options: ConsoleOptions): Promise<Console> {
  const consoleBase = checkBase(options.consoleBase ?? "/", "consoleBase");
  const apiBase = checkBase(options.apiBase ?? "/", "apiBase");
  const webBase = options.webBase === undefined ? null : checkBase(options.webBase, "webBase");
  // A hand-off leaves the console: never back into it.
  if (webBase !== null && (webBase === consoleBase || (consoleBase !== "/" && webBase.startsWith(consoleBase)))) {
    throw new Error("manyui-app: webBase must lie outside consoleBase");
  }
  const initialRoute = options.initialRoute ?? null;
  if (initialRoute !== null && !checkRoute(initialRoute)) throw new Error("manyui-app: initialRoute is refused");
  const maxBody = options.maxBodyBytes ?? MAX_BODY_BYTES;
  const instance = await instantiate(options.engine);
  // The engine's own exports, as `export_engine!` declares them.
  const exports = instance.exports as unknown as EngineExports;
  const labels = { ...CONSOLE_LABELS, ...options.consoleLabels };
  const writeHeaders = options.writeHeaders ?? {};
  const subscriptions = new Map<number, PollState | StreamState>();
  let drawnAt = 0;
  let staleAfter: number | null = null;
  let mounted = true;
  let broken = false;

  // The frame: a bar with the menu button (compact), the navigation, the
  // view. Navigation links are real links, so that they open in a new tab.
  const frame = element("div", "manyui-console");
  const bar = element("div", "manyui-console-bar");
  const menu = element("button", "manyui-console-menu", labels.menu);
  menu.type = "button";
  menu.setAttribute("aria-expanded", "false");
  const nav = element("nav", "manyui-console-nav");
  nav.id = `manyui-console-nav-${Math.random().toString(36).slice(2)}`;
  nav.setAttribute("aria-label", labels.navigation);
  menu.setAttribute("aria-controls", nav.id);
  const list = element("ul");
  nav.append(list);
  const main = element("main", "manyui-console-main");
  const notice = element("p", "manyui-console-notice");
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const viewRoot = element("div", "manyui-console-view");
  main.append(notice, viewRoot);
  bar.append(menu);
  frame.append(bar, nav, main);
  root.append(frame);

  const setMenu = (open: boolean) => {
    menu.setAttribute("aria-expanded", String(open));
    frame.classList.toggle("manyui-console-open", open);
  };
  menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") !== "true"));

  const classify = () => {
    const kind = widthClass(root.clientWidth);
    if (frame.dataset.width !== kind) {
      frame.dataset.width = kind;
      if (kind !== "compact") setMenu(false);
    }
  };
  const observer = new ResizeObserver(classify);
  observer.observe(root);
  classify();

  const show = (text: string) => {
    notice.textContent = text;
    notice.hidden = !text;
  };

  const stopAll = () => {
    for (const id of [...subscriptions.keys()]) unsubscribe(id);
  };

  // One call to the engine, in manyui-app/1. An engine that traps may have
  // lost its state: the console stops and says so.
  const call = (request: AppCall): void => {
    if (broken || !mounted) return;
    let answer: AppAnswer;
    try {
      const bytes = encoder.encode(JSON.stringify(request));
      const ptr = exports.manyui_app_alloc(bytes.length);
      if (ptr === 0) throw new Error("call too large");
      try {
        new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
      } catch (error) {
        exports.manyui_app_free(ptr, bytes.length);
        throw error;
      }
      const length = exports.manyui_app_call(ptr, bytes.length);
      const at = exports.manyui_app_answer();
      answer = JSON.parse(decoder.decode(new Uint8Array(exports.memory.buffer, at, length)));
    } catch (error) {
      broken = true;
      stopAll();
      show(labels.refused);
      const message = typeof error === "object" && error !== null && "message" in error ? error.message : undefined;
      options.onError?.({ code: "engine", detail: String(message ?? error) });
      return;
    }
    if (!answer.ok) {
      show(labels.refused);
      options.onError?.(answer.error);
      return;
    }
    if (answer.view) draw(answer.view);
    // A hand-off leaves the page: only for what the person just did.
    const gesture = request.call === "intent";
    for (const effect of answer.effects) apply(effect, gesture);
  };

  const component = mount(viewRoot, {
    manyui: options.manyui,
    labels: options.labels,
    activateOn: options.activateOn,
    scheme: options.scheme,
    onError: (refusal) => {
      show(labels.refused);
      options.onError?.(refusal);
    },
    onIntent: (event) => call({ call: "intent", intent: event }),
  });

  const routeOf = (): string | null => {
    const path = location.pathname + location.search;
    if (!path.startsWith(consoleBase)) return initialRoute;
    const route = path.slice(consoleBase.length);
    return checkRoute(route) ? route : initialRoute;
  };

  function draw(view: View): void {
    const entries: HTMLLIElement[] = [];
    for (const entry of view.navigation) {
      const url = routeUrl(consoleBase, entry.route);
      if (!url) {
        options.onError?.({ code: "route" });
        continue;
      }
      const item = element("li");
      const link = element("a", "manyui-console-link", entry.label);
      link.href = url.href;
      if (entry.current) link.setAttribute("aria-current", "page");
      link.addEventListener("click", (event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        setMenu(false);
        call({ call: "intent", intent: { type: "navigate", route: entry.route } });
      });
      item.append(link);
      entries.push(item);
    }
    list.replaceChildren(...entries);
    if (component.render(view.document)) show("");
    drawnAt = Date.now();
    staleAfter = view.staleAfterMs;
  }

  // Perform a request; give the engine its answer. Returns the status (0
  // for no answer) and the response, for a poll to pace itself.
  async function perform(request: ApiRequest): Promise<{ status: number; response: Response | null }> {
    const url = apiUrl(apiBase, request.path, request.query);
    if (!url) {
      options.onError?.({ code: "path" });
      return { status: 0, response: null };
    }
    const headers: Record<string, string> = { Accept: "application/json" };
    if (request.method !== "GET") Object.assign(headers, writeHeaders);
    if (request.body !== null) headers["Content-Type"] = "application/json";
    let status = 0;
    let body = "";
    let response: Response | null = null;
    try {
      // No redirect is followed (one to another origin would carry the
      // session), and nothing is cached: answers hold product data.
      response = await fetch(url, {
        method: request.method,
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers,
        body: request.body ?? undefined,
      });
      status = response.status;
      const text = await readCapped(response, maxBody);
      if (text === null) {
        options.onError?.({ code: "too-large" });
        status = 0;
      } else if (text === undefined) {
        options.onError?.({ code: "encoding" });
        status = 0;
      } else if (text !== "" && !json(response)) {
        options.onError?.({ code: "content-type" });
        status = 0;
      } else {
        body = text;
      }
    } catch {
      show(labels.unreachable);
    }
    call({ call: "response", request: request.id, status, body });
    return { status, response };
  }

  // A poll: one request at a time, paused while the page is hidden, slower
  // on 429, 5xx and network errors (as Retry-After says, else doubling,
  // between the period and 5 minutes), stopped on 401 and 403 (MUI-041).
  function poll(effect: PollEffect): void {
    const period = Math.max(effect.periodMs, 1000);
    const state: PollState = {
      stopped: false,
      timer: undefined,
      stop() {
        state.stopped = true;
        clearTimeout(state.timer);
      },
    };
    let delay = period;
    const visible = () =>
      document.visibilityState !== "hidden"
        ? Promise.resolve()
        : new Promise<void>((resolve) => document.addEventListener("visibilitychange", function wait() {
            if (document.visibilityState !== "hidden") {
              document.removeEventListener("visibilitychange", wait);
              resolve();
            }
          }));
    const run = async () => {
      if (state.stopped) return;
      await visible();
      if (state.stopped) return;
      const { status, response } = await perform(effect.request);
      if (state.stopped) return;
      if (status === 401 || status === 403) {
        unsubscribe(effect.id);
        return;
      }
      const failed = status === 0 || status === 429 || status >= 500;
      delay = pollDelay(period, delay, failed, response && failed ? retryAfter(response) : null);
      // Waiting longer than asked: the view may be getting old.
      if (delay > period && notice.hidden) show(labels.stale);
      state.timer = setTimeout(run, delay);
    };
    subscriptions.set(effect.id, state);
    state.timer = setTimeout(run, period);
  }

  function stream(effect: StreamEffect): void {
    const state: StreamState = {
      resume: effect.resume,
      source: null,
      retry: undefined,
      stopped: false,
      delay: 1000,
      stop() {
        state.stopped = true;
        state.source?.close();
        clearTimeout(state.retry);
      },
    };
    const connect = () => {
      const query: Query = [...effect.query];
      if (effect.resumeQuery && state.resume !== null) query.push([effect.resumeQuery, state.resume]);
      const url = apiUrl(apiBase, effect.path, query);
      if (!url) {
        options.onError?.({ code: "path" });
        return;
      }
      const source = new EventSource(url);
      state.source = source;
      const names = effect.events?.length ? effect.events : ["message"];
      for (const name of names) {
        source.addEventListener(name, (message) => {
          if (!(message instanceof MessageEvent)) return;
          state.delay = 1000;
          // An event stream's data is always text.
          const data: string = message.data;
          if (data.length > maxBody) {
            options.onError?.({ code: "too-large" });
            return;
          }
          // The event's own ID, where the product sends one; an engine
          // reading the point in the data answers with resumeAt.
          if (message.lastEventId) state.resume = message.lastEventId;
          call({ call: "event", subscription: effect.id, event: name, data, id: message.lastEventId || null });
        });
      }
      source.onerror = () => {
        // Resume from the last point, never by fetching everything again,
        // backing off up to 30 s.
        source.close();
        if (state.stopped) return;
        state.retry = setTimeout(connect, state.delay);
        state.delay = Math.min(state.delay * 2, 30000);
      };
    };
    subscriptions.set(effect.id, state);
    connect();
  }

  function unsubscribe(id: number): void {
    subscriptions.get(id)?.stop();
    subscriptions.delete(id);
  }

  function go(route: string, replace: boolean): void {
    const url = routeUrl(consoleBase, route);
    if (!url) {
      options.onError?.({ code: "route" });
      return;
    }
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
    call({ call: "open", route });
  }

  function apply(effect: Effect, gesture: boolean): void {
    switch (effect.type) {
      case "request":
        perform(effect);
        break;
      case "subscribe":
        unsubscribe(effect.id);
        if (effect.kind === "poll") poll(effect);
        else stream(effect);
        break;
      case "unsubscribe":
        unsubscribe(effect.id);
        break;
      case "resumeAt": {
        const state = subscriptions.get(effect.subscription);
        if (state && "resume" in state) state.resume = effect.resume;
        break;
      }
      case "redraw":
        break;
      case "navigate":
        go(effect.route, false);
        break;
      case "replace":
        go(effect.route, true);
        break;
      case "signIn":
        show(labels.signIn);
        options.onSignIn?.();
        break;
      case "handOff": {
        const url = webBase && gesture ? apiUrl(webBase, effect.path) : null;
        if (url) {
          location.assign(url);
        } else {
          options.onError?.({ code: "hand-off" });
        }
        break;
      }
      default:
        // An effect this host does not know does nothing.
        break;
    }
  }

  const onPopState = () => {
    const route = routeOf();
    if (route) call({ call: "open", route });
  };
  addEventListener("popstate", onPopState);

  const staleTimer = setInterval(() => {
    if (staleAfter !== null && drawnAt && Date.now() - drawnAt > staleAfter && notice.hidden) {
      show(labels.stale);
    }
  }, 1000);

  const open = (route: string) => {
    if (checkRoute(route)) call({ call: "open", route });
    else options.onError?.({ code: "route" });
  };
  const first = routeOf();
  if (first) open(first);

  return {
    open,
    // Set when mounted, by `classify`.
    widthClass: () => frame.dataset.width as WidthClass,
    unmount() {
      if (!mounted) return;
      mounted = false;
      stopAll();
      clearInterval(staleTimer);
      removeEventListener("popstate", onPopState);
      observer.disconnect();
      component.unmount();
      frame.remove();
    },
  };
}
