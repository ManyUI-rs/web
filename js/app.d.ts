import type { Labels } from "./component.js";
import type { ManyUI } from "./engine.js";

export const COMPACT_BELOW: 600;
export const EXPANDED_FROM: 960;
export type WidthClass = "compact" | "medium" | "expanded";
export function widthClass(width: number): WidthClass;

export interface ConsoleLabels {
  menu: string;
  navigation: string;
  stale: string;
  signIn: string;
  refused: string;
  unreachable: string;
}
export const CONSOLE_LABELS: ConsoleLabels;

/** Whether `path` may be requested under the API base (MUI-039). */
export function checkPath(path: string): boolean;
/** `path` under `base`, kept to this origin and the base's prefix, or null. */
export function apiUrl(base: string, path: string, query?: [string, string][]): URL | null;
/**
 * Whether `route` may be used (MUI-040), as manyui-app's Route: relative
 * (no leading "/"), no dot segment or encoded separator in its path, no
 * control, bidirectional character, raw space, backslash or "#".
 */
export function checkRoute(route: string): boolean;
/** `route` under `consoleBase`, on this origin, or null. */
export function routeUrl(consoleBase: string, route: string): URL | null;
/** The longest wait between two polls: 5 minutes. */
export const MAX_POLL_DELAY_MS: number;
/** The wait before the next poll: the period, or Retry-After or doubling, kept between the period and MAX_POLL_DELAY_MS. */
export function pollDelay(period: number, previous: number, failed: boolean, retryAfterMs?: number | null): number;
/** The default largest response body: 4 MiB. */
export const MAX_BODY_BYTES: number;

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
}

export interface Console {
  open(route: string): void;
  widthClass(): WidthClass;
  /** Stop requests and streams and remove the console; idempotent. */
  unmount(): void;
}

export function mountConsole(element: HTMLElement, options: ConsoleOptions): Promise<Console>;
