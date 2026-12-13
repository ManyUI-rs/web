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

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** Width classes, in CSS pixels (MUI-044). */
export const COMPACT_BELOW = 600;
export const EXPANDED_FROM = 960;

/** The largest response body given to an engine, by default. */
export const MAX_BODY_BYTES = 4 << 20;

export function widthClass(width) {
  if (width < COMPACT_BELOW) return "compact";
  if (width < EXPANDED_FROM) return "medium";
  return "expanded";
}

export const CONSOLE_LABELS = {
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
const BIDI = /[‪-‮⁦-⁩‎‏؜]/u;

function dotSegment(segment) {
  const lower = segment.toLowerCase().replaceAll("%2e", ".");
  return lower === "." || lower === "..";
}

/** Whether `path` may be requested under the API base (MUI-039). */
export function checkPath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  if (path.length > 4096 || FORBIDDEN.test(path) || BIDI.test(path)) return false;
  if (/%(2f|5c|25)/i.test(path)) return false;
  for (const segment of path.split("/").slice(1)) {
    let decoded;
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
 * Whether `route` may be used (MUI-040): relative to the console's base,
 * with no dot segment or encoded separator in its path, no control,
 * bidirectional character, space, backslash or `#`. As manyui-app's Route.
 */
export function checkRoute(route) {
  if (typeof route !== "string" || route.length === 0 || route.length > 2048) return false;
  if (/[\u0000- \u007f-\u009f\\#]/u.test(route) || BIDI.test(route)) return false;
  const path = route.split("?")[0];
  if (path.startsWith("/")) return false;
  for (const segment of path.split("/")) {
    if (/%(2f|5c|25)/i.test(segment) || dotSegment(segment)) return false;
  }
  return true;
}

function checkBase(base, name) {
  if (typeof base !== "string" || !base.startsWith("/") || base.startsWith("//") || !base.endsWith("/") || !checkPath(base)) {
    throw new Error(`manyui-app: ${name} must be an absolute path ending in "/"`);
  }
  return base;
}

/**
 * The URL of `path` under `base`, kept to the page's origin and the base's
 * path prefix, or null.
 */
export function apiUrl(base, path, query = []) {
  if (!checkPath(path)) return null;
  const root = new URL(base, location.href);
  if (root.origin !== location.origin) return null;
  const prefix = root.pathname.replace(/\/+$/, "");
  const url = new URL(prefix + path, root);
  if (url.origin !== root.origin || !url.pathname.startsWith(prefix + "/")) return null;
  for (const [name, value] of query) url.searchParams.append(name, value);
  return url;
}

/** The URL of `route` under `consoleBase`, on this origin, or null. */
export function routeUrl(consoleBase, route) {
  if (!checkRoute(route)) return null;
  const base = new URL(consoleBase, location.origin);
  const url = new URL(route, base);
  if (url.origin !== location.origin || !url.pathname.startsWith(base.pathname)) return null;
  return url;
}

async function instantiate(source) {
  if (source instanceof WebAssembly.Module) return WebAssembly.instantiate(source, {});
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    return (await WebAssembly.instantiate(source, {})).instance;
  }
  const response = source instanceof Response ? source : await fetch(source);
  if (!response.ok) throw new Error(`manyui-app: fetching the engine failed (${response.status})`);
  return (await WebAssembly.instantiateStreaming(response, {})).instance;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A body read up to `limit` bytes, null past it, undefined if not UTF-8. */
async function readCapped(response, limit) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    response.body?.cancel();
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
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

function json(response) {
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return type === "application/json" || type.endsWith("+json");
}

/** The longest wait between two polls: 5 minutes. */
export const MAX_POLL_DELAY_MS = 300000;

/**
 * The wait before the next poll, in milliseconds: the period after an
 * answer, else what Retry-After says or twice the last wait, never below
 * the period and never above MAX_POLL_DELAY_MS (unless the period is).
 */
export function pollDelay(period, previous, failed, retryAfterMs = null) {
  if (!failed) return period;
  const wanted = retryAfterMs ?? previous * 2;
  return Math.max(period, Math.min(wanted, MAX_POLL_DELAY_MS));
}

/** Seconds or an HTTP date in `Retry-After`, in milliseconds, or null. */
function retryAfter(response) {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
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
 * - `labels`, `consoleLabels`, `activateOn`: as for the component.
 * Bases are absolute paths ending in "/". The product's event streams must
 * answer without redirects, which EventSource cannot refuse.
 * Returns `{open(route), widthClass(), unmount()}`.
 */
export async function mountConsole(root, options) {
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
  const exports = instance.exports;
  const labels = { ...CONSOLE_LABELS, ...options.consoleLabels };
  const writeHeaders = options.writeHeaders ?? {};
  const subscriptions = new Map();
  let drawnAt = 0;
  let staleAfter = null;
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

  const setMenu = (open) => {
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

  const show = (text) => {
    notice.textContent = text;
    notice.hidden = !text;
  };

  const stopAll = () => {
    for (const id of [...subscriptions.keys()]) unsubscribe(id);
  };

  // One call to the engine, in manyui-app/1. An engine that traps may have
  // lost its state: the console stops and says so.
  const call = (request) => {
    if (broken || !mounted) return;
    let answer;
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
      options.onError?.({ code: "engine", detail: String(error?.message ?? error) });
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
    onError: (refusal) => {
      show(labels.refused);
      options.onError?.(refusal);
    },
    onIntent: (event) => call({ call: "intent", intent: event }),
  });

  const routeOf = () => {
    const path = location.pathname + location.search;
    if (!path.startsWith(consoleBase)) return initialRoute;
    const route = path.slice(consoleBase.length);
    return checkRoute(route) ? route : initialRoute;
  };

  function draw(view) {
    const entries = [];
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
  async function perform(request) {
    const url = apiUrl(apiBase, request.path, request.query);
    if (!url) {
      options.onError?.({ code: "path" });
      return { status: 0, response: null };
    }
    const headers = { Accept: "application/json" };
    if (request.method !== "GET") Object.assign(headers, writeHeaders);
    if (request.body !== null) headers["Content-Type"] = "application/json";
    let status = 0;
    let body = "";
    let response = null;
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
  function poll(effect) {
    const period = Math.max(effect.periodMs, 1000);
    const state = { stopped: false, timer: null };
    let delay = period;
    const visible = () =>
      document.visibilityState !== "hidden"
        ? Promise.resolve()
        : new Promise((resolve) => document.addEventListener("visibilitychange", function wait() {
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
    state.stop = () => {
      state.stopped = true;
      clearTimeout(state.timer);
    };
    subscriptions.set(effect.id, state);
    state.timer = setTimeout(run, period);
  }

  function stream(effect) {
    const state = { resume: effect.resume, source: null, retry: null, stopped: false, delay: 1000 };
    const connect = () => {
      const query = [...effect.query];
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
          if (message.data.length > maxBody) {
            options.onError?.({ code: "too-large" });
            return;
          }
          // The event's own ID, where the product sends one; an engine
          // reading the point in the data answers with resumeAt.
          if (message.lastEventId) state.resume = message.lastEventId;
          call({ call: "event", subscription: effect.id, event: name, data: message.data, id: message.lastEventId || null });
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
    state.stop = () => {
      state.stopped = true;
      state.source?.close();
      clearTimeout(state.retry);
    };
    subscriptions.set(effect.id, state);
    connect();
  }

  function unsubscribe(id) {
    subscriptions.get(id)?.stop();
    subscriptions.delete(id);
  }

  function go(route, replace) {
    const url = routeUrl(consoleBase, route);
    if (!url) {
      options.onError?.({ code: "route" });
      return;
    }
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
    call({ call: "open", route });
  }

  function apply(effect, gesture) {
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

  const open = (route) => {
    if (checkRoute(route)) call({ call: "open", route });
    else options.onError?.({ code: "route" });
  };
  const first = routeOf();
  if (first) open(first);

  return {
    open,
    widthClass: () => frame.dataset.width,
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
