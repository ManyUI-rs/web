import type { Event, ManyUI, Refusal } from "./engine.js";

export interface Size {
  /** The element's size, in CSS pixels. */
  width: number;
  height: number;
  devicePixelRatio: number;
  /** The size a tiles widget gets: lay tiles out for it (MUI-037). */
  tiles: { width: number; height: number };
}

export interface Labels {
  warning: string;
  unknown: string;
  notProvided: string;
  check: Record<"passed" | "failed" | "skipped" | "pending", string>;
  step: Record<"started" | "done" | "failed", string>;
  equivalent: string;
}

export const LABELS: Labels;

export interface Options {
  /** The module returned by `init`. */
  manyui: ManyUI;
  /** Every event, to check against the document shown and decide on. */
  onIntent?: (event: Event) => void;
  /** When mounted and on every resize. */
  onSize?: (size: Size) => void;
  /** Why a document was refused: nothing is drawn. */
  onError?: (refusal: Refusal) => void;
  labels?: Partial<Labels>;
  /**
   * How a pointer opens a tile: "double" (the default) selects on a click
   * and activates on a double click; "click" activates on a single click,
   * once the selection is drawn (MUI-034). Rows always need a double click.
   */
  activateOn?: "double" | "click";
}

export interface Component {
  /** Draw a document, for instance each revision; false if refused. */
  render(document: string | object): boolean;
  /** The size a tiles widget gets, in CSS pixels. */
  tilesSize(): { width: number; height: number };
  /** Remove everything; idempotent, so StrictMode can mount twice. */
  unmount(): void;
}

export function mount(element: HTMLElement, options: Options): Component;
