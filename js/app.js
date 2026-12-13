// A product console in a page (MUI-038 to MUI-044): the host of a
// product's console engine, compiled to WebAssembly with manyui-app's
// `export_engine!`. The engine turns API answers into views and intents
// into requests; this host performs the requests on the page's own origin
// with the product's session (its cookie, and its CSRF header on writes),
// keeps the route in the URL, and draws each view with the `web` component,
// on a phone or a computer. It decides nothing: the product's API does.
import { mount } from "./component.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** Width classes, in CSS pixels (MUI-044). */
export const COMPACT_BELOW = 600;
export const EXPANDED_FROM = 960;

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

// What MUI-039 refuses in a path, before any URL is built.
const FORBIDDEN = /[\u0000- \u007f-\u009f\\;?#]/u;
const BIDI = /[‪-‮⁦-⁩‎‏؜]/u;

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
    if (decoded === "." || decoded === ".." || FORBIDDEN.test(decoded.replace(/ /g, "")) || BIDI.test(decoded)) {
      return false;
    }
  }
  return true;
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

/**
 * Mount a console in `root`. Options:
 * - `manyui`: the `web` module from `init`;
 * - `engine`: the product engine's .wasm (URL, Response, bytes or Module);
 * - `apiBase`: the product API's base on this origin, such as "/";
 * - `consoleBase`: the URL path routes live under, such as "/console/";
 * - `webBase`: where hand-offs go on this origin (default "/");
 * - `writeHeaders`: headers on every request but GET, such as the
 *   product's CSRF header `{"X-ClusterConsole-Session": "1"}`;
 * - `onSignIn`: called when the product answers 401;
 * - `labels`, `consoleLabels`, `activateOn`: as for the component.
 * Returns `{open(route), widthClass(), unmount()}`.
 */
export async function mountConsole(root, options) {
  const instance = await instantiate(options.engine);
  const exports = instance.exports;
  const labels = { ...CONSOLE_LABELS, ...options.consoleLabels };
  const consoleBase = options.consoleBase ?? "/";
  const apiBase = options.apiBase ?? "/";
  const webBase = options.webBase ?? "/";
  const writeHeaders = options.writeHeaders ?? {};
  const subscriptions = new Map();
  let drawnAt = 0;
  let staleAfter = null;
  let mounted = true;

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

  // One call to the engine, in manyui-app/1.
  const call = (request) => {
    const bytes = encoder.encode(JSON.stringify(request));
    const ptr = exports.manyui_app_alloc(bytes.length);
    new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
    const length = exports.manyui_app_call(ptr, bytes.length);
    const at = exports.manyui_app_answer();
    const answer = JSON.parse(decoder.decode(new Uint8Array(exports.memory.buffer, at, length)));
    if (!answer.ok) {
      show(labels.refused);
      options.onError?.(answer.error);
      return;
    }
    if (answer.view) draw(answer.view);
    for (const effect of answer.effects) apply(effect);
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

  const href = (route) => consoleBase + route;
  const routeOf = () => {
    const path = location.pathname + location.search;
    return path.startsWith(consoleBase) ? path.slice(consoleBase.length) : "";
  };

  function draw(view) {
    list.replaceChildren(
      ...view.navigation.map((entry) => {
        const item = element("li");
        const link = element("a", "manyui-console-link", entry.label);
        link.href = href(entry.route);
        if (entry.current) link.setAttribute("aria-current", "page");
        link.addEventListener("click", (event) => {
          if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          setMenu(false);
          call({ call: "intent", intent: { type: "navigate", route: entry.route } });
        });
        item.append(link);
        return item;
      }),
    );
    if (component.render(view.document)) show("");
    drawnAt = Date.now();
    staleAfter = view.staleAfterMs;
  }

  async function perform(request) {
    const url = apiUrl(apiBase, request.path, request.query);
    if (!url) {
      options.onError?.({ code: "path" });
      return;
    }
    const headers = { Accept: "application/json" };
    if (request.method !== "GET") Object.assign(headers, writeHeaders);
    if (request.body !== null) headers["Content-Type"] = "application/json";
    let status = 0;
    let body = "";
    try {
      // No redirect is followed: one to another origin would carry the
      // session (MUI-039).
      const response = await fetch(url, {
        method: request.method,
        credentials: "same-origin",
        redirect: "error",
        headers,
        body: request.body ?? undefined,
      });
      status = response.status;
      body = await response.text();
    } catch {
      show(labels.unreachable);
    }
    if (mounted) call({ call: "response", request: request.id, status, body });
  }

  function subscribe(effect) {
    unsubscribe(effect.id);
    if (effect.kind === "poll") {
      const timer = setInterval(() => perform(effect.request), Math.max(effect.periodMs, 1000));
      subscriptions.set(effect.id, { stop: () => clearInterval(timer) });
      return;
    }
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
      source.addEventListener("message", (message) => {
        state.delay = 1000;
        if (message.lastEventId) state.resume = message.lastEventId;
        call({ call: "event", subscription: effect.id, data: message.data, resume: message.lastEventId || null });
      });
      source.addEventListener("error", () => {
        // Resume from the last event, never by fetching everything again.
        source.close();
        if (state.stopped) return;
        state.retry = setTimeout(connect, state.delay);
        state.delay = Math.min(state.delay * 2, 30000);
      });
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

  function apply(effect) {
    switch (effect.type) {
      case "request":
        perform(effect);
        break;
      case "subscribe":
        subscribe(effect);
        break;
      case "unsubscribe":
        unsubscribe(effect.id);
        break;
      case "redraw":
        break;
      case "navigate":
        history.pushState(null, "", href(effect.route));
        call({ call: "open", route: effect.route });
        break;
      case "replace":
        history.replaceState(null, "", href(effect.route));
        call({ call: "open", route: effect.route });
        break;
      case "signIn":
        show(labels.signIn);
        options.onSignIn?.();
        break;
      case "handOff": {
        const url = apiUrl(webBase, effect.path);
        if (url) location.assign(url);
        break;
      }
      default:
        // An effect this host does not know does nothing.
        break;
    }
  }

  const onPopState = () => call({ call: "open", route: routeOf() || options.initialRoute });
  addEventListener("popstate", onPopState);

  const staleTimer = setInterval(() => {
    if (staleAfter !== null && drawnAt && Date.now() - drawnAt > staleAfter && notice.hidden) {
      show(labels.stale);
    }
  }, 1000);

  const open = (route) => call({ call: "open", route });
  open(routeOf() || options.initialRoute);

  return {
    open,
    widthClass: () => frame.dataset.width,
    unmount() {
      if (!mounted) return;
      mounted = false;
      for (const id of [...subscriptions.keys()]) unsubscribe(id);
      clearInterval(staleTimer);
      removeEventListener("popstate", onPopState);
      observer.disconnect();
      component.unmount();
      frame.remove();
    },
  };
}
