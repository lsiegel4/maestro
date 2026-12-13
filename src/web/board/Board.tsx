// STUB: interface contract only. The board builder replaces the implementation.
import { forwardRef } from "react";

export interface BoardProps {
  /** Command lines (docs/teaching-blocks.md). Grows while streaming. For `extend` boards the
   *  caller passes the previous board's source + "\n" + this block's body. */
  source: string;
  mode: "board" | "explainer";
  title?: string;
  /** More lines may still arrive. */
  live: boolean;
  /** Student can draw on top of the board with pointer/pen. */
  inkEnabled?: boolean;
  onInkChange?: (hasInk: boolean) => void;
}

export interface BoardHandle {
  /** PNG data URL of the board including student ink, for sending to the tutor. */
  exportPNG(): Promise<string>;
  clearInk(): void;
}

export const Board = forwardRef<BoardHandle, BoardProps>(function Board(props, _ref) {
  return <pre style={{ background: "var(--slate)", color: "var(--chalk)", padding: 16 }}>{props.title}{"\n"}{props.source}</pre>;
});
