/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
import type { Event, ManyUI, Refusal } from "./engine.js";
export interface Size {
    /** The element's size, in CSS pixels. */
    width: number;
    height: number;
    devicePixelRatio: number;
    /** The size a tiles widget gets: lay tiles out for it (MUI-037). */
    tiles: {
        width: number;
        height: number;
    };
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
/** Default English labels; the host may replace any of them. */
export declare const LABELS: Labels;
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
    tilesSize(): {
        width: number;
        height: number;
    };
    /**
     * Change the scheme, as the `scheme` option; nothing once unmounted. The
     * same scheme again reads the colours again, the page's with "inherit",
     * and draws the instruments anew in them.
     */
    scheme(scheme: "inherit" | "light" | "dark" | "auto"): void;
    /** Remove everything; idempotent, so StrictMode can mount twice. */
    unmount(): void;
}
/**
 * Mount a component in `element`. `manyui` is the loaded module (`init`).
 * `onIntent(event)` receives every `manyui-intent/1` event; `onSize(size)`
 * the size of the element and of a tiles area, in CSS pixels, with the
 * device pixel ratio, when mounted and on every resize; `onError(refusal)`
 * why a document was refused (a code and IDs, no text). `externalOrigins`
 * are the origins, such as "https://docs.example", whose external links
 * open (MUI-040, MUI-046); any other external link is shown as text only.
 */
export declare function mount(element: HTMLElement, options: Options): Component;
