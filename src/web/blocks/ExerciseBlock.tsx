// STUB: interface contract only. The exercise builder replaces the implementation.
import type { InteractiveBlockProps } from "./types";

export function ExerciseBlock(props: InteractiveBlockProps) {
  return <pre>{props.closed ? props.body : "Setting up an exercise…"}</pre>;
}
