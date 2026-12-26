/*! SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
 * SPDX-License-Identifier: MIT */
import type { Refusal } from "./engine.js";
/** A range's role, never a colour (MUI-056). */
export type RangeRole = "normal" | "warning" | "alarm";
/** The CSS colour each role is drawn in, from the component's scheme. */
export type RangeColours = Record<RangeRole, string>;
/** The `instrument` widget of `manyui-document/1`, as the engine validated it. */
export interface InstrumentWidget {
    type: "instrument";
    id: string;
    kind: string;
    name: string;
    text: string;
    display?: string;
    ranges?: {
        from: number;
        to: number;
        role: RangeRole;
    }[];
    traits?: Record<string, unknown>;
}
/** A concrete widget of the contract: its kind and its traits' defaults. */
export interface ContractWidget {
    kind: string;
    defaults: Record<string, unknown>;
}
/** The contract read, or why it is refused. */
export type ContractRead = {
    ok: true;
    kinds: Map<string, ContractWidget>;
} | {
    ok: false;
    code: "instruments.contract" | "instruments.version";
};
/**
 * Read a `contract.json`: `format` must be 1 and `version` equal to
 * `version`, the one manyui-core pins; the kinds are those of its widgets
 * that are not abstract, with their traits' defaults.
 */
export declare function readContract(json: unknown, version: string): ContractRead;
/** The width of a text in CSS pixels, in the font it is drawn in. */
export type Measure = (text: string) => number;
/**
 * A stack light's `size`: the contract's height, and a width that holds its
 * widest row, or the contract's width if wider. The library draws its rows
 * at a fixed size (120 × 200 by default), which cuts a label longer than a
 * colour name; the size is the renderer's, never the document's (MUI-056).
 */
export declare function stackLightSize(traits: Record<string, unknown>, contract: ContractWidget, width: Measure): [number, number];
/**
 * The traits of an instrument's model: the document's, which manyui-core
 * validated, then those the host writes. `label` is the document's `name`;
 * `mode` is "indicator"; `_heartbeat` is 0 and `_session` empty; the ranges
 * by role become the module's `ranges`, coloured from `colours`, when the
 * kind has that trait. A role without a colour is drawn as the library
 * draws a range. A stack light gets a `size` that holds its rows
 * (`stackLightSize`, with `width` measuring them).
 */
export declare function instrumentTraits(widget: InstrumentWidget, contract: ContractWidget, colours: RangeColours, width?: Measure): Record<string, unknown>;
/** A listener of the model, as AFM modules give them. */
export type Handler = (...args: unknown[]) => void;
/**
 * An instrument's AFM model (the anywidget front-end module interface):
 * the traits, read only. `set`, `save_changes` and `send` do nothing in
 * stage 1, since nothing leaves an instrument; they never throw, because
 * the library's pointer handlers call them.
 */
export declare class InstrumentModel {
    #private;
    /** Only Jupyter has a widget manager; this host has none. */
    readonly widget_manager: undefined;
    /** `defaults` answer `get` for the traits the document leaves out. */
    constructor(traits: Record<string, unknown>, defaults?: Record<string, unknown>);
    get(name: string): unknown;
    set(_name: string, _value: unknown): void;
    save_changes(): void;
    send(_content?: unknown, _callbacks?: unknown, _buffers?: unknown): void;
    /** Listen to `event` (`change:<trait>`, `change`, `msg:custom`, …). */
    on(event: string, callback: Handler): void;
    /**
     * Stop listening: `callback` on `event`; every listener of `event`
     * without a callback; `callback` on every event without an event; every
     * listener with neither.
     */
    off(event?: string | null, callback?: Handler | null): void;
    /**
     * The traits of a new revision: each trait that changed (or left, and so
     * reads its default) fires `change:<trait>` with the model and its value,
     * then `change` fires once. A trait unchanged keeps its value, the same
     * object, so that the module does not read it again. Returns the names
     * changed.
     */
    update(traits: Record<string, unknown>): string[];
    /** Drop every listener: the model is gone. */
    close(): void;
}
/** What the component gives the host. */
export interface HostOptions {
    /** Absolute URLs on the page's origin. */
    files: {
        module: string;
        css: string;
        contract: string;
    };
    /** The contract version manyui-core pins (`ManyUI.instrumentContract`). */
    version: string | null;
    /** Why the option is refused before anything loads, if it is. */
    refused?: string;
    /** Where the stylesheet's `<link>` goes: the component's element. */
    element: HTMLElement;
    /** A failure: the instruments concerned are drawn as text. */
    onError: (refusal: Refusal) => void;
    /** The bundle is loaded, or an instrument failed late: draw again. */
    onRedraw: () => void;
}
/**
 * The instruments of one component. Nothing is fetched until a document
 * holding an instrument is drawn; then the contract, the stylesheet and the
 * module, once. Until they are loaded, and for good after any failure,
 * `view` gives null and the component draws the text equivalent.
 */
export declare class InstrumentHost {
    #private;
    constructor(options: HostOptions);
    /** Before a draw. */
    begin(): void;
    /** After a draw: the instruments it did not draw have left. */
    end(): void;
    /**
     * The container in which the module draws `widget`, kept across
     * revisions, or null to draw its text equivalent. `colours` gives the
     * ranges' colours.
     */
    view(widget: InstrumentWidget, colours: () => RangeColours): HTMLElement | null;
    /**
     * The colours changed (a scheme, or the page's colours read again): every
     * drawing goes, its cleanups run, and the next draw renders each anew in
     * them. New `ranges` alone did not redraw a gauge's ranges on the build
     * machine (anywidget-instruments defers a change, for one while the
     * instrument is out of the viewport); a new render is what reliably
     * does. Instruments that failed stay text.
     */
    restyle(): void;
    /** A refused document: nothing is drawn any more. */
    clear(): void;
    /** Unmount: every instrument and the stylesheet go. Idempotent. */
    close(): void;
}
