// <quiz> block: one question at a time on a paper slip, graded instantly in the browser
// where possible (mcq, multi, cloze, order, expr); short answers go to the tutor. A wrong first
// attempt is marked and the student tries again; the answer and explanation appear only
// after a right answer or a second miss. After the last question the result is sent
// automatically and the slip collapses into a compact summary.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { InteractiveBlockProps } from "./types";
import { parseQuiz, type ClozeQuestion, type OrderQuestion, type QuizQuestion } from "./parse";
import { gradeCloze, gradeMcq, gradeMulti, gradeOrder, hashString, seededShuffle } from "./grading";
import { gradeExpr } from "./equiv";
import { CONFIDENCE_LABEL, describeBlanks, describeChoice, describeOrder, formatQuizResult, truncate, type Confidence, type QuizRecord } from "./format";
import { BlockMessage, LockedSlip, Placeholder, useAnnouncer } from "./common";
import { Md, MdInline } from "./Md";
import { CheckIcon, CrossIcon, DotIcon, DownIcon, GripIcon, UpIcon } from "./icons";

type Status = "answering" | "retry" | "right" | "missed" | "sent";

interface QState {
  selected: number[];
  /** mcq choices already tried and wrong. */
  tried: number[];
  blanks: string[];
  blankMarks: (boolean | null)[] | null;
  order: number[];
  inPlace: number;
  text: string;
  status: Status;
  record: QuizRecord;
}

const isResolved = (s: Status) => s === "right" || s === "missed" || s === "sent";
const usesConfidence = (q: QuizQuestion) => q.type === "mcq" || q.type === "multi" || q.type === "cloze" || q.type === "expr";
const CONFIDENCES: Confidence[] = ["guess", "think", "sure"];

function initState(q: QuizQuestion, seed: number): QState {
  return {
    selected: [],
    tried: [],
    blanks: q.type === "cloze" ? q.blanks.map(() => "") : [],
    blankMarks: null,
    order: q.type === "order" ? seededShuffle(q.items.length, seed) : [],
    inPlace: 0,
    text: "",
    status: "answering",
    record: { attempts: [] },
  };
}

function canCheck(q: QuizQuestion, s: QState): boolean {
  switch (q.type) {
    case "mcq":
      return s.selected.length === 1;
    case "multi":
      return s.selected.length > 0;
    case "cloze":
      return s.blanks.some((b) => b.trim() !== "");
    case "order":
      return true;
    case "short":
    case "expr":
      return s.text.trim() !== "";
  }
}

/** The right answer in words, for the review list. */
function rightAnswer(q: QuizQuestion): string | null {
  switch (q.type) {
    case "mcq":
      return q.answer === null ? null : q.choices[q.answer]!;
    case "multi":
      return q.answer === null ? null : q.answer.map((i) => q.choices[i]).join("; ");
    case "cloze":
      return q.blanks.map((b) => b[0] ?? "?").join(" / ");
    case "order":
      return q.items.join(", ");
    case "short":
      return null;
    case "expr":
      return q.answers[0] ? `$${q.answers[0]}$` : null;
  }
}

function retryText(q: QuizQuestion, s: QState): string {
  switch (q.type) {
    case "mcq":
      return "Not quite. Try another answer.";
    case "multi":
      return "Not quite. Look at each option again.";
    case "cloze":
      return q.blanks.length > 1 ? "Not quite. Check the marked blanks." : "Not quite. Try again.";
    case "order":
      return `Not quite: ${s.inPlace} of ${q.items.length} are in the right place. Try again.`;
    case "expr":
      return "Not quite. Try again.";
    default:
      return "Not quite.";
  }
}

function revealText(q: QuizQuestion): string {
  switch (q.type) {
    case "mcq":
      return "Not quite. The right answer is marked.";
    case "multi":
      return "Not quite. The right options are marked.";
    case "cloze":
      return "Not quite. The accepted answers are shown.";
    case "expr":
      return "Not quite. One right answer:";
    default:
      return "Not quite. Here is the right order:";
  }
}

// ---------------------------------------------------------------------------------

interface Finished {
  display: string;
  records: QuizRecord[];
  questions: QuizQuestion[];
}

export function QuizBlock(props: InteractiveBlockProps) {
  const { body, closed, submittedDisplay } = props;
  const quiz = useMemo(() => (closed ? parseQuiz(body) : null), [body, closed]);
  const seed = useMemo(() => hashString(body), [body]);
  const [finished, setFinished] = useState<Finished | null>(null);
  const sent = useRef(false);
  const onSubmit = useRef(props.onSubmit);
  onSubmit.current = props.onSubmit;

  if (finished) return <QuizDone {...finished} />;
  if (submittedDisplay) return <LockedSlip display={submittedDisplay} />;
  if (!closed) return <Placeholder label="Quick check" text="Preparing a quick check…" rows={3} />;
  if (!quiz) return <BlockMessage text="This quiz didn't come through. Ask the tutor to send it again." />;
  return (
    <QuizRunner
      key={seed}
      questions={quiz.questions}
      seed={seed}
      onFinish={(records) => {
        if (sent.current) return;
        sent.current = true;
        const result = formatQuizResult(quiz.questions, records);
        onSubmit.current(result);
        setFinished({ display: result.display, records, questions: quiz.questions });
      }}
    />
  );
}

function QuizRunner({ questions, seed, onFinish }: { questions: QuizQuestion[]; seed: number; onFinish(records: QuizRecord[]): void }) {
  const [index, setIndex] = useState(0);
  const [states, setStates] = useState(() => questions.map((q, i) => initState(q, seed + i)));
  const [live, announce] = useAnnouncer();
  const root = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>(null);
  const qid = useId();
  const q = questions[index]!;
  const s = states[index]!;
  const last = index === questions.length - 1;
  const resolved = isResolved(s.status);

  useLayoutEffect(() => {
    const sel = focusNext.current;
    focusNext.current = null;
    if (sel) root.current?.querySelector<HTMLElement>(sel)?.focus();
  });

  const patch = (p: Partial<QState>) => setStates((prev) => prev.map((x, i) => (i === index ? { ...x, ...p } : x)));

  const pick = (i: number, fromKey = false) => {
    if (resolved || (q.type !== "mcq" && q.type !== "multi") || i >= q.choices.length) return;
    if (q.type === "mcq") {
      if (s.tried.includes(i)) return;
      patch({ selected: [i] });
    } else {
      patch({ selected: s.selected.includes(i) ? s.selected.filter((x) => x !== i) : [...s.selected, i].sort((a, b) => a - b) });
    }
    if (fromKey) focusNext.current = `[data-choice="${i}"]`;
  };

  const advance = (all: QState[]) => {
    if (last) onFinish(all.map((x) => x.record));
    else {
      setIndex(index + 1);
      focusNext.current = ".mb-q";
    }
  };

  const check = (confidence?: Confidence) => {
    if (resolved || !canCheck(q, s)) return;
    let correct: boolean | null = null;
    let answer = "";
    const p: Partial<QState> = {};
    switch (q.type) {
      case "mcq":
        correct = gradeMcq(q, s.selected[0]!);
        answer = describeChoice(q.choices, s.selected);
        break;
      case "multi":
        correct = gradeMulti(q, s.selected);
        answer = describeChoice(q.choices, s.selected);
        break;
      case "cloze": {
        const v = gradeCloze(q, s.blanks);
        correct = v.correct;
        answer = describeBlanks(s.blanks);
        p.blankMarks = v.correct === null ? null : v.perBlank;
        break;
      }
      case "order": {
        const v = gradeOrder(q, s.order);
        correct = v.correct;
        answer = describeOrder(q.items, s.order);
        p.inPlace = v.inPlace;
        break;
      }
      case "short":
        answer = JSON.stringify(s.text.trim());
        p.record = { attempts: [{ answer, correct: null }], text: s.text.trim() };
        break;
      case "expr":
        correct = gradeExpr(q, s.text);
        answer = JSON.stringify(s.text.trim());
        p.blankMarks = correct === null ? null : [correct];
    }
    if (!p.record) p.record = { attempts: [...s.record.attempts, { answer, correct, confidence }] };
    const status: Status = correct === null ? "sent" : correct ? "right" : s.record.attempts.length >= 1 ? "missed" : "retry";
    p.status = status;
    if (q.type === "mcq" && !correct && correct !== null) {
      p.tried = [...s.tried, s.selected[0]!];
      if (status === "retry") p.selected = [];
    }
    const next = states.map((x, i) => (i === index ? { ...x, ...p } : x));
    setStates(next);
    if (status === "sent") return advance(next);
    if (status === "retry") {
      announce(retryText(q, { ...s, ...p }));
      focusNext.current = q.type === "cloze" ? "input:not(:disabled)" : q.type === "order" ? "[data-move]" : "input:not(:disabled)";
      return;
    }
    if (last) return onFinish(next.map((x) => x.record));
    announce(status === "right" ? `Right. ${q.explain ?? ""}` : `${revealText(q)} ${q.explain ?? ""}`);
    focusNext.current = "[data-next]";
  };

  const primary = () => {
    if (resolved) advance(states);
    else check(usesConfidence(q) ? "think" : undefined);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    const typing = t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type === "text");
    if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key) && (q.type === "mcq" || q.type === "multi")) {
      e.preventDefault();
      pick(Number(e.key) - 1, true);
      return;
    }
    if (e.key !== "Enter" || e.shiftKey || e.altKey || t instanceof HTMLButtonElement) return;
    if (t instanceof HTMLTextAreaElement && !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    primary();
  };

  const feedback =
    s.status === "retry" ? (
      <div className="mb-feedback is-wrong" key={`r${s.record.attempts.length}`}>
        <CrossIcon />
        <p>{retryText(q, s)}</p>
      </div>
    ) : s.status === "right" || s.status === "missed" ? (
      <div className={`mb-feedback ${s.status === "right" ? "is-right" : "is-wrong"}`}>
        {s.status === "right" ? <CheckIcon /> : <CrossIcon />}
        <div>
          <p className="mb-verdict">{s.status === "right" ? "Right." : revealText(q)}</p>
          {s.status === "missed" && q.type === "expr" && q.answers[0] && (
            <p className="mb-reveal-answer">
              <MdInline text={`$${q.answers[0]}$`} />
            </p>
          )}
          {s.status === "missed" && q.type === "order" && (
            <ol className="mb-reveal-list">
              {q.items.map((it, i) => (
                <li key={i}>
                  <MdInline text={it} />
                </li>
              ))}
            </ol>
          )}
          {q.explain && <Md text={q.explain} className="mb-explain" />}
        </div>
      </div>
    ) : null;

  return (
    <section className="mb-slip mb-quiz" ref={root} onKeyDown={onKeyDown} aria-label="Quick check">
      <div className="mb-head">
        <span>Quick check</span>
        {questions.length > 1 && (
          <span className="mb-pos" aria-label={`Question ${index + 1} of ${questions.length}`}>
            {index + 1} of {questions.length}
          </span>
        )}
      </div>
      <div className="mb-q" id={qid} tabIndex={-1} key={index}>
        {q.type === "cloze" ? <ClozeText q={q} s={s} resolved={resolved} onChange={(i, v) => patch({ blanks: s.blanks.map((b, j) => (j === i ? v : b)), blankMarks: s.blankMarks?.map((m, j) => (j === i ? null : m)) ?? null })} /> : <Md text={q.q} />}
      </div>
      {q.type === "multi" && !resolved && <p className="mb-note">Select all that apply.</p>}

      {(q.type === "mcq" || q.type === "multi") && (
        <fieldset className="mb-choices" aria-labelledby={qid}>
          {q.choices.map((c, i) => {
            const chosen = s.selected.includes(i);
            const key = q.type === "mcq" ? q.answer : null;
            const keys = q.type === "multi" ? q.answer : null;
            const isKey = key === i || (keys?.includes(i) ?? false);
            let mark: "right" | "wrong" | "reveal" | null = null;
            if (q.type === "mcq" && s.tried.includes(i)) mark = "wrong";
            if (s.status === "right" && chosen) mark = "right";
            if (s.status === "missed") {
              if (isKey) mark = chosen && q.type === "multi" ? "right" : "reveal";
              else if (chosen) mark = "wrong";
            }
            const disabled = resolved || (q.type === "mcq" && s.tried.includes(i));
            return (
              <label key={i} className={`mb-choice${chosen ? " is-chosen" : ""}${mark ? ` is-${mark}` : ""}${disabled ? " is-locked" : ""}`}>
                <input
                  type={q.type === "mcq" ? "radio" : "checkbox"}
                  name={`${qid}-c`}
                  className="mb-sr"
                  checked={chosen}
                  disabled={disabled}
                  data-choice={i}
                  onChange={() => pick(i)}
                />
                <span className={q.type === "mcq" ? "mb-ind mb-ind-radio" : "mb-ind mb-ind-check"} aria-hidden="true" />
                <span className="mb-choice-text">
                  <MdInline text={c} />
                </span>
                {mark ? (
                  <span className="mb-mark">
                    {mark === "wrong" ? <CrossIcon /> : <CheckIcon />}
                    <span className="mb-sr">{mark === "wrong" ? "(wrong)" : mark === "right" ? "(right)" : "(right answer)"}</span>
                  </span>
                ) : (
                  i < 9 && !resolved && <kbd className="mb-key" aria-hidden="true">{i + 1}</kbd>
                )}
              </label>
            );
          })}
        </fieldset>
      )}

      {q.type === "order" && (
        <OrderList
          q={q}
          order={s.order}
          locked={resolved}
          marks={s.status === "missed" ? gradeOrder(q, s.order).perItem : s.status === "right" ? s.order.map(() => true) : null}
          onMove={(from, to) => {
            const order = [...s.order];
            const [moved] = order.splice(from, 1);
            order.splice(to, 0, moved!);
            patch({ order });
            announce(`${truncate(q.items[moved!]!, 60)}: position ${to + 1} of ${order.length}`);
          }}
        />
      )}

      {q.type === "short" && (
        <textarea
          className="mb-textarea"
          value={s.text}
          onChange={(e) => patch({ text: e.target.value })}
          aria-labelledby={qid}
          rows={4}
          placeholder="Your answer, in your own words"
        />
      )}

      {q.type === "expr" && (
        <>
          <input
            type="text"
            className={`mb-input${s.blankMarks?.[0] === true ? " is-right" : s.blankMarks?.[0] === false ? " is-wrong" : ""}`}
            value={s.text}
            onChange={(e) => patch({ text: e.target.value, blankMarks: null })}
            disabled={resolved}
            aria-labelledby={qid}
            aria-describedby={resolved ? undefined : `${qid}-syntax`}
            aria-invalid={s.blankMarks?.[0] === false ? true : undefined}
            placeholder="Your answer"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {!resolved && (
            <p className="mb-note" id={`${qid}-syntax`}>
              Type it plainly: <code className="mb-code-inline">x^2</code> for powers, <code className="mb-code-inline">sqrt(x)</code> for roots.
            </p>
          )}
        </>
      )}

      {feedback}

      <div className="mb-actions">
        {resolved ? (
          <>
            <span />
            <button type="button" className="mb-btn mb-btn-primary" data-next onClick={() => advance(states)}>
              Next
            </button>
          </>
        ) : usesConfidence(q) ? (
          <>
            <span className="mb-note" id={`${qid}-conf`}>
              How sure are you?
            </span>
            <div className="mb-confidence" role="group" aria-labelledby={`${qid}-conf`}>
              {CONFIDENCES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`mb-btn${c === "think" ? " mb-btn-primary" : ""}`}
                  disabled={!canCheck(q, s)}
                  onClick={() => check(c)}
                  aria-keyshortcuts={c === "think" ? "Enter" : undefined}
                  title={c === "think" ? "Enter" : undefined}
                >
                  {CONFIDENCE_LABEL[c]}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <span className="mb-note">{q.type === "short" ? "Your tutor reads this one." : ""}</span>
            <button type="button" className="mb-btn mb-btn-primary" disabled={!canCheck(q, s)} onClick={() => check()}>
              {q.type === "short" ? (last ? "Finish" : "Next") : "Check"}
            </button>
          </>
        )}
      </div>
      {live}
    </section>
  );
}

function ClozeText({ q, s, resolved, onChange }: { q: ClozeQuestion; s: QState; resolved: boolean; onChange(i: number, v: string): void }) {
  return (
    <p className="mb-cloze">
      {q.parts.map((part, i) => (
        <span key={i}>
          <MdInline text={part} />
          {i < q.blanks.length && (
            <span className="mb-blank-wrap">
              <input
                type="text"
                className={`mb-blank${s.blankMarks?.[i] === true ? " is-right" : s.blankMarks?.[i] === false ? " is-wrong" : ""}`}
                value={s.blanks[i] ?? ""}
                size={Math.max(4, (s.blanks[i] ?? "").length + 1)}
                onChange={(e) => onChange(i, e.target.value)}
                disabled={resolved}
                aria-label={q.blanks.length > 1 ? `Blank ${i + 1} of ${q.blanks.length}` : "Blank"}
                aria-invalid={s.blankMarks?.[i] === false ? true : undefined}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
              {s.status === "missed" && s.blankMarks?.[i] === false && q.blanks[i]![0] && <span className="mb-accepted">{q.blanks[i]![0]}</span>}
            </span>
          )}
        </span>
      ))}
    </p>
  );
}

// ---------------------------------------------------------------------------------
// Ordering: drag (pointer events, so touch works) or move up/down with buttons/arrows.

interface DragState {
  from: number;
  target: number;
  dy: number;
}

function OrderList({ q, order, locked, marks, onMove }: { q: OrderQuestion; order: number[]; locked: boolean; marks: boolean[] | null; onMove(from: number, to: number): void }) {
  const list = useRef<HTMLOListElement>(null);
  const geo = useRef<{ startY: number; tops: number[]; heights: number[] } | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const refocus = useRef<string | null>(null);

  useLayoutEffect(() => {
    const sel = refocus.current;
    refocus.current = null;
    if (sel) list.current?.querySelector<HTMLElement>(sel)?.focus();
  });

  const move = (pos: number, to: number, dir: "up" | "down") => {
    if (to < 0 || to >= order.length) return;
    refocus.current = `[data-item="${order[pos]}"][data-move="${dir}"]`;
    onMove(pos, to);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLLIElement>, pos: number) => {
    const t = e.target as Element;
    if (locked || e.button !== 0 || t.closest("button")) return;
    if (e.pointerType !== "mouse" && !t.closest(".mb-grip")) return;
    const rows = Array.from(list.current!.children) as HTMLElement[];
    const rects = rows.map((r) => r.getBoundingClientRect());
    geo.current = { startY: e.clientY, tops: rects.map((r) => r.top), heights: rects.map((r) => r.height) };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    setDrag({ from: pos, target: pos, dy: 0 });
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLLIElement>) => {
    const g = geo.current;
    if (!drag || !g) return;
    const dy = e.clientY - g.startY;
    const center = g.tops[drag.from]! + g.heights[drag.from]! / 2 + dy;
    let target = 0;
    g.tops.forEach((top, j) => {
      if (j !== drag.from && top + g.heights[j]! / 2 < center) target++;
    });
    setDrag({ ...drag, dy, target });
  };

  const endDrag = (commit: boolean) => {
    if (drag && commit && drag.target !== drag.from) onMove(drag.from, drag.target);
    geo.current = null;
    setDrag(null);
  };

  const shiftFor = (pos: number): number => {
    const g = geo.current;
    if (!drag || !g) return 0;
    if (pos === drag.from) return drag.dy;
    const gap = g.tops.length > 1 ? g.tops[1]! - g.tops[0]! - g.heights[0]! : 0;
    const step = g.heights[drag.from]! + gap;
    if (drag.from < drag.target && pos > drag.from && pos <= drag.target) return -step;
    if (drag.target < drag.from && pos >= drag.target && pos < drag.from) return step;
    return 0;
  };

  return (
    <>
      {!locked && <p className="mb-note">Drag to reorder, or use the arrows.</p>}
      <ol className={`mb-order${drag ? " is-dragging" : ""}`} ref={list}>
        {order.map((itemIdx, pos) => {
          const label = truncate(q.items[itemIdx]!, 60);
          const mark = marks ? (marks[pos] ? "right" : "wrong") : null;
          const dy = shiftFor(pos);
          return (
            <li
              key={itemIdx}
              className={`mb-order-item${drag?.from === pos ? " is-lifted" : ""}${mark ? ` is-${mark}` : ""}`}
              style={dy ? { transform: `translateY(${dy}px)` } : undefined}
              onPointerDown={(e) => onPointerDown(e, pos)}
              onPointerMove={onPointerMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
            >
              {!locked && (
                <span className="mb-grip" aria-hidden="true">
                  <GripIcon />
                </span>
              )}
              <span className="mb-order-pos" aria-hidden="true">
                {pos + 1}
              </span>
              <span className="mb-order-text">
                <MdInline text={q.items[itemIdx]!} />
              </span>
              {mark && (
                <span className="mb-mark">
                  {mark === "right" ? <CheckIcon /> : <CrossIcon />}
                  <span className="mb-sr">{mark === "right" ? "(in place)" : "(out of place)"}</span>
                </span>
              )}
              {!locked &&
                (["up", "down"] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    className="mb-icon-btn"
                    data-move={dir}
                    data-item={itemIdx}
                    aria-label={`Move ${label} ${dir}`}
                    aria-disabled={dir === "up" ? pos === 0 : pos === order.length - 1}
                    onClick={() => move(pos, dir === "up" ? pos - 1 : pos + 1, dir)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                        e.preventDefault();
                        const d = e.key === "ArrowUp" ? "up" : "down";
                        move(pos, d === "up" ? pos - 1 : pos + 1, d);
                      }
                    }}
                  >
                    {dir === "up" ? <UpIcon /> : <DownIcon />}
                  </button>
                ))}
            </li>
          );
        })}
      </ol>
    </>
  );
}

// ---------------------------------------------------------------------------------

function QuizDone({ display, records, questions }: Finished) {
  const [live, announce] = useAnnouncer();
  const ref = useRef<HTMLDivElement>(null);
  const lastQ = questions[questions.length - 1]!;
  const lastR = records[records.length - 1];
  const lastAttempt = lastR?.attempts[lastR.attempts.length - 1];

  useEffect(() => {
    // The quiz was just answered from inside this slip: keep keyboard focus here.
    ref.current?.focus({ preventScroll: true });
    const verdict = lastAttempt?.correct === true ? "Right. " : lastAttempt?.correct === false ? "Not quite. " : "";
    announce(`${verdict}${display}. Sent to the tutor.`);
  }, [announce, display, lastAttempt]);

  return (
    <LockedSlip display={display}>
      <div ref={ref} tabIndex={-1} className="mb-review-wrap">
        <ul className="mb-review">
          {questions.map((q, i) => {
            const r = records[i];
            const a = r?.attempts[r.attempts.length - 1];
            const state = !a || a.correct === null ? "sent" : a.correct ? "right" : "wrong";
            const answer = state === "wrong" ? rightAnswer(q) : null;
            return (
              <li key={i} className={`mb-review-row is-${state}`}>
                {state === "right" ? <CheckIcon /> : state === "wrong" ? <CrossIcon /> : <DotIcon />}
                <span className="mb-sr">{state === "right" ? "Right:" : state === "wrong" ? "Missed:" : "Sent to the tutor:"}</span>
                <span className="mb-review-body">
                  <span className="mb-review-q">
                    <MdInline text={q.q} />
                  </span>
                  {answer && (
                    <span className="mb-review-a">
                      Answer: <MdInline text={answer} />
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {lastAttempt?.correct !== null && lastAttempt !== undefined && lastQ.explain && <Md text={lastQ.explain} className="mb-explain mb-done-explain" />}
      </div>
      {live}
    </LockedSlip>
  );
}
