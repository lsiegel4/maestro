// Inline teaching blocks owned by the conversation: board chips, quick replies, skill notes,
// and the wrapper that connects quiz/exercise blocks to the transcript.

import { memo, useCallback, useMemo, useState } from "react";
import type { BlockSegment } from "../../shared/blocks";
import type { MessageKind } from "../../shared/protocol";
import { parseRememberCards } from "../../shared/review";
import { ExerciseBlock } from "../blocks/ExerciseBlock";
import { CheckIcon } from "../blocks/icons";
import { MasteryBlock } from "../blocks/MasteryBlock";
import { QuizBlock } from "../blocks/QuizBlock";
import { TeachBackBlock } from "../blocks/TeachBackBlock";
import { WorkedBlock } from "../blocks/WorkedBlock";
import type { BlockResult } from "../blocks/types";
import { newChat, openCards, sendMessage, setSkillsOpen, showBoard } from "../store/actions";
import { LEVEL_MEANING, parseSkillLines, selectBoards, selectMastery, selectPredictGate, selectResults } from "../store/derive";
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

// ---------------------------------------------------------------- how the mastery check went

export function VerdictCard({ messageId, index, isLast }: { messageId: string; index: number; isLast: boolean }) {
  const v = useStore((s) => selectMastery(s).find((x) => x.messageId === messageId && x.index === index));
  const [later, setLater] = useState(false);
  if (!v) return null;
  const passed = v.marks.filter((m) => m.pass).length;
  const missed = v.marks.length - passed;
  return (
    <section className="mb-slip" aria-label="How the mastery check went">
      <h3 className="ms-title">
        {v.mastered ? `${v.topic || "This topic"}: mastered` : `${passed} of ${v.marks.length}${missed ? `. ${missed === 1 ? "One part" : `${missed} parts`} to go over` : ""}`}
      </h3>
      {v.mastered && <p className="mb-muted">{passed} of {passed}, on your own.</p>}
      <ul className="ms-marks">
        {[...v.marks].sort((a, b) => Number(b.pass) - Number(a.pass)).map((m) => (
          <li key={m.skill} className="ms-mark" data-pass={m.pass || undefined}>
            <span className="ms-mark-icon" role="img" aria-label={m.pass ? "Solid" : "Not solid yet"}>
              {m.pass && <CheckIcon />}
            </span>
            <span>
              <span className="ms-mark-skill">{m.skill}</span>
              {m.note && <span className="ms-mark-note">{m.note}</span>}
            </span>
          </li>
        ))}
      </ul>
      {v.mastered && <p className="mb-muted">The topic is done. Its cards leave your warm-up, and you can bring them back anytime from Cards.</p>}
      {missed > 0 && <p className="mb-muted">The topic stays open. Once you've gone over {missed === 1 ? "this part, the next check asks only about it" : "these parts, the next check asks only about them"}.</p>}
      {v.mastered && (
        <div className="mb-actions ms-start">
          <button type="button" className="mb-btn mb-btn-primary" onClick={newChat}>
            Start something new
          </button>
          <button type="button" className="mb-btn" onClick={openCards}>
            See it in Cards
          </button>
        </div>
      )}
      {missed > 0 && isLast && !later && (
        <div className="mb-actions ms-start">
          <button type="button" className="mb-btn mb-btn-primary" onClick={() => sendMessage("Let's go over what I missed.", { kind: "choice" })}>
            Go over it now
          </button>
          <button type="button" className="mb-btn" onClick={() => setLater(true)}>
            Later
          </button>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- quiz / exercise / worked / teachback / mastery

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
  mastery: { Block: MasteryBlock, result: "mastery-result" },
} as const satisfies Record<string, { Block: unknown; result: MessageKind }>;

const setChecking = (checking: boolean) => useStore.setState({ checking });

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
        <Block body={seg.body} attrs={seg.attrs} closed={seg.closed} truncated={seg.truncated} submittedDisplay={submitted} onSubmit={onSubmit} onActive={setChecking} />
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
