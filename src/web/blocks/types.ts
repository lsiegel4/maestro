// Shared props for interactive blocks rendered inline in the conversation.

export interface BlockResult {
  /** Compact text sent to the tutor, starting with "[quiz result]", "[exercise result]" or "[worked result]". */
  text: string;
  /** Short summary shown in the student's transcript, e.g. "Quiz: 3 of 4 right". */
  display: string;
}

export interface InteractiveBlockProps {
  /** Raw block body (JSON). Only parse once `closed` is true. */
  body: string;
  attrs: Record<string, string | true>;
  closed: boolean;
  truncated: boolean;
  /** Set when the transcript already contains a result for this block (e.g. after reload):
   *  render a compact, locked "done" state showing this summary. */
  submittedDisplay?: string;
  onSubmit(result: BlockResult): void;
  /** The student is in a part that needs the message box and the board out of the way. */
  onActive?(active: boolean): void;
}
