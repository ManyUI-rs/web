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

export interface ConsoleOptions {
  /** The `web` module from `init`. */
  manyui: ManyUI;
  /** The product engine's .wasm, built with `manyui_app::export_engine!`. */
  engine: string | URL | Response | BufferSource | WebAssembly.Module;
  /** The product API's base on this origin; default "/". */
  apiBase?: string;
  /** The URL path routes live under; default "/". */
  consoleBase?: string;
  /** Where hand-offs go on this origin; default "/". */
  webBase?: string;
  /** The route when the URL holds none. */
  initialRoute?: string;
  /** Headers on every request but GET: the product's CSRF header. */
  writeHeaders?: Record<string, string>;
  /** The product answered 401. */
  onSignIn?: () => void;
  onError?: (error: { code: string }) => void;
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
