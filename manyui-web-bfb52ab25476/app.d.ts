/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
import type { Labels } from "./component.js";
import type { ManyUI } from "./engine.js";
/** Width classes, in CSS pixels (MUI-044). */
export declare const COMPACT_BELOW: 600;
export declare const EXPANDED_FROM: 960;
/** The default largest response body: 4 MiB. */
export declare const MAX_BODY_BYTES: number;
export type WidthClass = "compact" | "medium" | "expanded";
export declare function widthClass(width: number): WidthClass;
export interface ConsoleLabels {
    menu: string;
    navigation: string;
    stale: string;
    signIn: string;
    refused: string;
    unreachable: string;
}
export declare const CONSOLE_LABELS: ConsoleLabels;
/** Whether `path` may be requested under the API base (MUI-039). */
export declare function checkPath(path: string): boolean;
/**
 * Whether `route` may be used (MUI-040), as manyui-app's Route: relative
 * (no leading "/"), no dot segment or encoded separator in its path, no
 * control, bidirectional character, raw space, backslash or "#".
 */
export declare function checkRoute(route: string): boolean;
/** `path` under `base`, kept to this origin and the base's prefix, or null. */
export declare function apiUrl(base: string, path: string, query?: [string, string][]): URL | null;
/** `route` under `consoleBase`, on this origin, or null. */
export declare function routeUrl(consoleBase: string, route: string): URL | null;
/** The longest wait between two polls: 5 minutes. */
export declare const MAX_POLL_DELAY_MS: number;
/**
 * The wait before the next poll, in milliseconds: the period after an
 * answer, else what Retry-After says or twice the last wait, never below
 * the period and never above MAX_POLL_DELAY_MS (unless the period is).
 */
export declare function pollDelay(period: number, previous: number, failed: boolean, retryAfterMs?: number | null): number;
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
    onError?: (error: {
        code: string;
        detail?: string;
    }) => void;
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
export declare function mountConsole(root: HTMLElement, options: ConsoleOptions): Promise<Console>;
