// Inline teaching blocks owned by the conversation: board chips, quick replies, skill notes,
// and the wrapper that connects quiz/exercise blocks to the transcript.

import { memo, useCallback, useMemo } from "react";
import type { BlockSegment } from "../../shared/blocks";
import type { MessageKind } from "../../shared/protocol";
import { parseRememberCards } from "../../shared/review";
import { ExerciseBlock } from "../blocks/ExerciseBlock";
import { QuizBlock } from "../blocks/QuizBlock";
import { TeachBackBlock } from "../blocks/TeachBackBlock";
import { WorkedBlock } from "../blocks/WorkedBlock";
import type { BlockResult } from "../blocks/types";
import { sendMessage, setSkillsOpen, showBoard } from "../store/actions";
import { LEVEL_MEANING, parseSkillLines, selectBoards, selectPredictGate, selectResults } from "../store/derive";
import { useStore, type State } from "../store/store";

// ---------------------------------------------------------------- board chip

function selectShownBoardKey(s: State): string | null {
  const boards = selectBoards(s);
  if (s.boardPin && boards.some((b) => b.key === s.boardPin)) return s.boardPin;
  return boards[boards.length - 1]?.key ?? null;
}

export function BoardChip({ boardKey }: { boardKey: string }) {
  const entry = useStore((s) => selectBoards(s).find((b) => b.key === boardKey));
  const shown = useStore((s) => selectShownBoardKey(s) === boardKey);
  const isLatest = useStore((s) => {
    const boards = selectBoards(s);
    return boards[boards.length - 1]?.key === boardKey;
  });
  const gated = useStore((s) => !!entry && selectPredictGate(s, entry));
  if (!entry) return null;
  return (
    <p className="chip-line">
      <button
        type="button"
        className="board-chip"
        aria-current={shown ? "true" : undefined}
        onClick={() => showBoard(isLatest ? null : boardKey)}
      >
        <span className="board-chip-swatch" aria-hidden="true" />
        <span className="board-chip-title">{entry.title}</span>
        {shown && <span className="board-chip-state">{gated ? "Predict first" : entry.live ? "Drawing" : "On the board"}</span>}
      </button>
    </p>
  );
}

// ---------------------------------------------------------------- quick replies

export const Choices = memo(function Choices({ body, disabled }: { body: string; disabled: boolean }) {
  const options = useMemo(
    () => [...new Set(body.split("\n").map((s) => s.trim()).filter(Boolean))].slice(0, 6),
    [body],
  );
  if (options.length === 0) return null;
  return (
    <div className="choices" role="group" aria-label="Quick replies">
      {options.map((o) => (
        <button key={o} type="button" className="choice" disabled={disabled} onClick={() => sendMessage(o, { kind: "choice" })}>
          {o}
        </button>
      ))}
    </div>
  );
});

// ---------------------------------------------------------------- review cards note

/** A quiet line under a reply: what was filed for spaced review. */
export const RememberNote = memo(function RememberNote({ body }: { body: string }) {
  const cards = useMemo(() => parseRememberCards(body), [body]);
  if (cards.length === 0) return null;
  return (
    <p className="chip-line remember-note">
      Saved for review: {cards.length === 1 ? `“${cards[0]!.front}”` : `${cards.length} cards`}
    </p>
  );
});

// ---------------------------------------------------------------- skill map note

export const SkillsNote = memo(function SkillsNote({ body }: { body: string }) {
  const skills = useMemo(() => parseSkillLines(body), [body]);
  if (skills.length === 0) return null;
  const one = skills.length === 1 ? skills[0]! : null;
  return (
    <p className="chip-line">
      <button type="button" className="skills-note" onClick={() => setSkillsOpen(true)}>
        {one ? (
          <>
            <span className="skills-note-name">{one.name}</span>
            <LevelPips level={one.level} />
            <span>{LEVEL_MEANING[one.level]}</span>
          </>
        ) : skills.length >= 3 ? (
          <span>Your skill map: {skills.length} skills</span>
        ) : (
          <span>Skill map updated: {skills.map((s) => s.name).join(", ")}</span>
        )}
      </button>
    </p>
  );
});

export function LevelPips({ level }: { level: number }) {
  return (
    <span className="pips" aria-label={`Level ${level} of 5`} role="img">
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className="pip" data-on={n <= level || undefined} />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- quiz / exercise / worked / teachback

function sameAttrs(a: Record<string, string | true>, b: Record<string, string | true>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

// One-shot blocks: the student works in them, then the result goes to the tutor once.
const INTERACTIVE = {
  quiz: { Block: QuizBlock, result: "quiz-result" },
  exercise: { Block: ExerciseBlock, result: "exercise-result" },
  worked: { Block: WorkedBlock, result: "worked-result" },
  teachback: { Block: TeachBackBlock, result: "teachback-result" },
} as const satisfies Record<string, { Block: unknown; result: MessageKind }>;

export type InteractiveKind = keyof typeof INTERACTIVE;

interface InteractiveProps {
  kind: InteractiveKind;
  messageId: string;
  seg: BlockSegment;
}

export const InteractiveBlock = memo(
  function InteractiveBlock({ kind, messageId, seg }: InteractiveProps) {
    const ref = `${messageId}:${seg.index}`;
    // The submitted summary: from the transcript, or from the optimistic message just sent.
    const submitted = useStore((s) =>
      s.pending?.meta?.ref === ref ? s.pending.meta.display : selectResults(s)[ref],
    );
    const onSubmit = useCallback(
      (r: BlockResult) => {
        sendMessage(r.text, { kind: INTERACTIVE[kind].result, display: r.display, ref });
      },
      [kind, ref],
    );
    const Block = INTERACTIVE[kind].Block;
    return (
      <div className="block-slot" data-kind={kind}>
        <Block body={seg.body} attrs={seg.attrs} closed={seg.closed} truncated={seg.truncated} submittedDisplay={submitted} onSubmit={onSubmit} />
      </div>
    );
  },
  (a, b) =>
    a.kind === b.kind &&
    a.messageId === b.messageId &&
    a.seg.index === b.seg.index &&
    a.seg.body === b.seg.body &&
    a.seg.closed === b.seg.closed &&
    a.seg.truncated === b.seg.truncated &&
    sameAttrs(a.seg.attrs, b.seg.attrs),
);
