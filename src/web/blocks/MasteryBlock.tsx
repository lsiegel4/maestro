// <mastery> block: the offer, then the questions one at a time with no feedback. All answers go to
// the tutor together at the end; stopping early sends nothing.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { formatAnswers } from "../../shared/mastery";
import { MicButton, useVoiceInput } from "../chat/Voice";
import { BlockMessage, LockedSlip, Placeholder, isMac } from "./common";
import { parseMastery, type MasteryQuestion } from "./mastery";
import { Md } from "./Md";
import type { InteractiveBlockProps } from "./types";
import "./mastery.css";

const DONT_KNOW = "I don't know";

export function MasteryBlock(props: InteractiveBlockProps) {
  const { body, attrs, closed, submittedDisplay, onActive } = props;
  const questions = useMemo(() => (closed ? parseMastery(body) : null), [body, closed]);
  /** null: not started. */
  const [answers, setAnswers] = useState<string[] | null>(null);
  const [declined, setDeclined] = useState(false);
  const [sent, setSent] = useState<string[] | null>(null);
  const topic = typeof attrs.topic === "string" ? attrs.topic.trim() : "";
  const retry = attrs.retry !== undefined;
  const display = retry ? "Answered the second try" : "Finished the mastery check";

  // While the questions are up, the message box and the board step aside: no hints during the check.
  const active = !!answers && !sent && !submittedDisplay;
  useEffect(() => {
    if (!active) return;
    onActive?.(true);
    return () => onActive?.(false);
  }, [active, onActive]);

  if (sent && questions) {
    return (
      <LockedSlip display={display}>
        <details className="mb-details">
          <summary>Your answers</summary>
          <ol className="ms-answers">
            {questions.map((q, i) => (
              <li key={i}>
                <Md text={q.q} />
                <p>{sent[i]}</p>
              </li>
            ))}
          </ol>
        </details>
      </LockedSlip>
    );
  }
  if (submittedDisplay) return <LockedSlip display={submittedDisplay} />;
  if (!closed) return <Placeholder label="Mastery check" text="Writing the questions…" rows={2} />;
  if (!questions) return <BlockMessage text="The mastery check didn't come through. Ask the tutor to send it again." />;

  if (!answers) {
    const n = questions.length;
    const start = (
      <button type="button" className="mb-btn mb-btn-primary" onClick={() => setAnswers([])}>
        {retry ? "Try again" : "Start the check"}
      </button>
    );
    if (declined) {
      return (
        <section className="mb-slip ms-declined">
          <p className="mb-muted">No problem. It's here when you want it.</p>
          {start}
        </section>
      );
    }
    return (
      <section className="mb-slip">
        <h3 className="ms-title">{retry ? "A small slip. One more try" : "Ready for the mastery check?"}</h3>
        <p className="mb-muted">
          {n} {retry ? "new " : ""}
          {n === 1 ? "question" : "questions"}
          {topic && ` on ${topic}`}
          {retry ? "." : `, about ${n} ${n === 1 ? "minute" : "minutes"}. No hints, and you see how you did at the end.`}
        </p>
        <div className="mb-actions ms-start">
          {start}
          {!retry && (
            <button type="button" className="mb-btn" onClick={() => setDeclined(true)}>
              Not yet
            </button>
          )}
        </div>
      </section>
    );
  }

  const at = answers.length;
  const answer = (text: string) => {
    const all = [...answers, text];
    if (all.length < questions.length) return setAnswers(all);
    props.onSubmit({ text: formatAnswers(topic, questions.map((q, i) => ({ ...q, answer: all[i]! })), retry), display });
    setSent(all);
  };
  return <Question key={at} question={questions[at]!} at={at} total={questions.length} onAnswer={answer} onStop={() => setAnswers(null)} />;
}

function Question({ question, at, total, onAnswer, onStop }: { question: MasteryQuestion; at: number; total: number; onAnswer(text: string): void; onStop(): void }) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const voice = useVoiceInput(field, setText);
  const id = useId();
  useEffect(() => field.current?.focus({ preventScroll: true }), []);

  const next = (value: string) => {
    voice.cancel();
    onAnswer(value);
  };
  const submit = () => text.trim() && next(text.trim());
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <section className="mb-slip" aria-labelledby={`${id}-pos`}>
      <div className="mb-head">
        <span id={`${id}-pos`}>
          Mastery check: question {at + 1} of {total}
        </span>
        <button type="button" className="mb-link" onClick={onStop}>
          Stop the check
        </button>
      </div>
      <div className="ms-steps" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} data-on={i <= at || undefined} />
        ))}
      </div>
      {question.kind && <p className="mb-muted">{question.kind}</p>}
      <div className="ms-q" id={`${id}-q`}>
        <Md text={question.q} />
      </div>
      <textarea
        ref={field}
        className="mb-textarea"
        aria-label="Your answer"
        aria-describedby={`${id}-q`}
        rows={4}
        maxLength={4000}
        placeholder={voice.hint ?? "Your answer, in your own words…"}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="mb-actions">
        <div className="mb-actions-left">
          <MicButton voice={voice} className="mb-btn mb-mic" label />
          <button type="button" className="mb-link" onClick={() => next(DONT_KNOW)}>
            {DONT_KNOW}
          </button>
        </div>
        <button type="button" className="mb-btn mb-btn-primary" disabled={!text.trim()} onClick={submit} title={`${isMac ? "⌘" : "Ctrl"} Enter`}>
          {at + 1 < total ? "Next question" : "Finish"}
        </button>
      </div>
    </section>
  );
}
