// STUB: interface contract only. The quiz builder replaces the implementation.
import type { InteractiveBlockProps } from "./types";

export function QuizBlock(props: InteractiveBlockProps) {
  return <pre>{props.closed ? props.body : "Preparing a quick check…"}</pre>;
}
