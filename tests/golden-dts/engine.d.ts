/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
/** A `manyui-intent/1` event for the host (see manyui-intent-1.schema.json). */
export type Event = {
    type: "choice";
    version: "manyui-intent/1";
    screen_id: string;
    choice: string;
} | {
    type: "item";
    version: "manyui-intent/1";
    screen_id: string;
    revision?: number;
    widget: string;
    action: {
        type: "select" | "activate" | "toggle" | "parent";
        item: string;
    } | {
        type: "sort";
        column: number;
        direction: "ascending" | "descending";
    } | {
        type: "need";
        first: number;
        count: number;
    } | {
        type: "back";
    } | {
        type: "follow";
    } | {
        type: "filter";
        option: string;
    } | {
        type: "page";
        step: "previous" | "next";
    };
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
export type Untrusted = Record<string, {
    lines: string[];
} | {
    columns: Record<string, string[]>;
}>;
/**
 * The document shown, as the page draws it (MUI-057), when a text of it must
 * not be drawn as given: the same `manyui-document/1` object, with every text
 * holding a control escaped with manyui-core's `escape_controls`, literal
 * text with `escape_untrusted`, and a text entry's caret moved with its
 * value. IDs, routes and URLs are unchanged. Absent for any other document.
 */
export type Display = Record<string, unknown>;
export type Answer = {
    ok: true;
    focus: Focus;
    event?: Event | null;
    untrusted?: Untrusted;
    display?: Display;
} | {
    ok: false;
    error: Refusal;
};
export type ListKeyName = "up" | "down" | "page_up" | "page_down" | "home" | "end" | "left" | "right" | "activate" | "sort_next" | "sort_reverse";
export type TileKeyName = "up" | "down" | "left" | "right" | "activate" | "back";
export type Request = {
    op: "key";
    widget: string;
    key: ListKeyName | TileKeyName;
    page?: number;
} | {
    op: "point";
    widget: string;
    item: string;
} | {
    op: "choose";
    choice: string;
} | {
    op: "follow";
    widget: string;
} | {
    op: "filter";
    widget: string;
    option: string;
} | {
    op: "page";
    widget: string;
    step: "previous" | "next";
} | {
    op: "shown";
} | {
    op: "clear";
};
/**
 * Load the module from `source`: the URL of `manyui_web.wasm` on the host's
 * origin, a `Response`, its bytes, or a compiled `WebAssembly.Module`.
 * Nothing is fetched implicitly (MUI-036).
 */
export declare function init(source: string | URL | Response | ArrayBuffer | ArrayBufferView | WebAssembly.Module): Promise<ManyUI>;
/** A loaded module; engines share its memory. */
export declare class ManyUI {
    #private;
    /** The exports of an instance of `manyui_web.wasm`; `init` gives one. */
    constructor(exports: WebAssembly.Exports);
    /** A new engine, one per component. */
    engine(): Engine;
}
/** One component's document and controller. */
export declare class Engine {
    #private;
    /** The exports of an instance of `manyui_web.wasm`; `ManyUI.engine` gives one. */
    constructor(exports: WebAssembly.Exports);
    /**
     * Show a `manyui-document/1` document (a string, or an object to
     * serialize). Answers `{ok: true, focus}`, with `untrusted`, the escaped
     * untrusted text, when the document holds some, or `{ok: false, error}`;
     * on an error nothing is shown any more.
     */
    show(document: string | object): Answer;
    /**
     * A key, a pointer, a choice, a link followed, a filter's option, a
     * pager's move, `shown` after each draw, or `clear`.
     * Answers `{ok: true, event, focus}`, where `event` is `manyui-intent/1`
     * or null, or `{ok: false, error}`.
     */
    call(request: Request): Answer;
    /** Drop the engine and its document. Idempotent. */
    drop(): void;
}
