/** A `manyui-intent/1` event for the host (see manyui-intent-1.schema.json). */
export type Event =
  | { type: "choice"; version: "manyui-intent/1"; screen_id: string; choice: string }
  | {
      type: "item";
      version: "manyui-intent/1";
      screen_id: string;
      revision?: number;
      widget: string;
      action:
        | { type: "select" | "activate" | "toggle" | "parent"; item: string }
        | { type: "sort"; column: number; direction: "ascending" | "descending" }
        | { type: "need"; first: number; count: number }
        | { type: "back" };
    };

/** Why a document or request was refused: a stable code and IDs, no text. */
export interface Refusal {
  code: string;
  widget?: string;
  item?: string;
  line?: number;
  column?: number;
}

/** The focused row or selected tile of each tree, table and tiles widget. */
export type Focus = Record<string, string | null>;

export type Answer =
  | { ok: true; focus: Focus; event?: Event | null }
  | { ok: false; error: Refusal };

export type ListKeyName =
  | "up" | "down" | "page_up" | "page_down" | "home" | "end"
  | "left" | "right" | "activate" | "sort_next" | "sort_reverse";
export type TileKeyName = "up" | "down" | "left" | "right" | "activate" | "back";

export type Request =
  | { op: "key"; widget: string; key: ListKeyName | TileKeyName; page?: number }
  | { op: "point"; widget: string; item: string }
  | { op: "choose"; choice: string }
  | { op: "shown" }
  | { op: "clear" };

export function init(
  source: string | URL | Response | ArrayBuffer | ArrayBufferView | WebAssembly.Module,
): Promise<ManyUI>;

export class ManyUI {
  engine(): Engine;
}

export class Engine {
  show(document: string | object): Answer;
  call(request: Request): Answer;
  drop(): void;
}
