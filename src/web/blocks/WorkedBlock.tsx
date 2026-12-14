// <worked> block: a worked example the student steps through one line at a time ("Next step"
// or Enter), usually followed by the same kind of problem with steps faded. A faded result hides
// the line a move produces: the student types it and it is graded here by value or expression
// equivalence; after two misses the step can be shown instead (scaffolding, not a test). A faded
// move hides the move: the student says in words what was done (not graded). With faded steps
// the student sends the result to the tutor at the end; a fully worked example sends nothing.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { InteractiveBlockProps } from "./types";
import { parseWorked, type Worked, type WorkedStep } from "./parse";
import { mathAnswerMatches } from "./equiv";
import { formatWorkedResult, type WorkedRecord } from "./format";
import { BlockMessage, LockedSlip, Placeholder, useAnnouncer } from "./common";
import { MathSpan, Md } from "./Md";
import { CheckIcon, CrossIcon } from "./icons";

/** Wrong tries before "Show this step" is offered. */
const SHOW_AFTER = 2;

const retryText = (tries: number) => (tries >= SHOW_AFTER ? "Not quite. Try again, or show this step." : "Not quite. Try again.");

interface Finished {
  display: string;
  records: WorkedRecord[];
}

export function WorkedBlock(props: InteractiveBlockProps) {
  const { body, attrs, closed, submittedDisplay } = props;
  const attrsKey = JSON.stringify(attrs);
  // attrs may be a new object on every render: compare it by value.
  const worked = useMemo(() => (closed ? parseWorked(body, attrs) : null), [body, closed, attrsKey]);
  const [finished, setFinished] = useState<Finished | null>(null);
  const sent = useRef(false);
  const onSubmit = useRef(props.onSubmit);
  onSubmit.current = props.onSubmit;

  if (finished && worked) return <WorkedDone worked={worked} {...finished} />;
  if (submittedDisplay) return <LockedSlip display={submittedDisplay} />;
  if (!closed) return <Placeholder label={typeof attrs.title === "string" ? attrs.title : "Worked example"} text="Writing out a worked example…" rows={3} />;
  if (!worked) return <BlockMessage text="This worked example didn't come through. Ask the tutor to send it again." />;
  return (
    <WorkedRunner
      key={body}
      worked={worked}
      onFinish={(records) => {
        if (sent.current) return;
        sent.current = true;
        const result = formatWorkedResult(worked, records);
        onSubmit.current(result);
        setFinished({ display: result.display, records });
      }}
    />
  );
}

function WorkedRunner({ worked, onFinish }: { worked: Worked; onFinish(records: WorkedRecord[]): void }) {
  const { steps } = worked;
  const [cur, setCur] = useState(0);
  const [records, setRecords] = useState<WorkedRecord[]>(() => steps.map(() => ({ tries: [], outcome: null })));
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);
  const [live, announce] = useAnnouncer();
  const root = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>(null);
  const id = useId();
  const step = steps[cur]!;
  const rec = records[cur]!;
  const open = step.fade !== null && rec.outcome === null;
  const last = cur === steps.length - 1;
  const hasFaded = steps.some((s) => s.fade);

  useLayoutEffect(() => {
    const sel = focusNext.current;
    focusNext.current = null;
    if (sel) root.current?.querySelector<HTMLElement>(sel)?.focus();
  });

  const settle = (r: WorkedRecord) => setRecords((prev) => prev.map((x, i) => (i === cur ? r : x)));

  const next = () => {
    if (open) return;
    if (last) {
      if (hasFaded) onFinish(records);
      return;
    }
    const n = steps[cur + 1]!;
    setCur(cur + 1);
    setValue("");
    setWrong(false);
    focusNext.current = `[data-step="${cur + 1}"]${n.fade === "result" ? " input" : n.fade === "move" ? " textarea" : ""}`;
  };

  const check = () => {
    const v = value.trim();
    if (!open || !v) return;
    if (step.fade === "move") {
      settle({ tries: [], outcome: "written", words: v });
      announce("Saved.");
      focusNext.current = "[data-primary]";
      return;
    }
    const tries = [...rec.tries, v];
    if (mathAnswerMatches(v, step.answers, step.vars)) {
      settle({ tries, outcome: "right" });
      announce("Right.");
      focusNext.current = "[data-primary]";
      return;
    }
    settle({ tries, outcome: null });
    setWrong(true);
    announce(retryText(tries.length));
    focusNext.current = `[data-step="${cur}"] input`;
  };

  const reveal = () => {
    if (!open) return;
    settle({ tries: rec.tries, outcome: "revealed" });
    setWrong(false);
    announce("Step shown.");
    focusNext.current = "[data-primary]";
  };

  const primary = () => (open ? check() : next());

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.key !== "Enter" || e.shiftKey || e.altKey) return;
    const t = e.target as HTMLElement;
    if (t instanceof HTMLButtonElement || t.tagName === "SUMMARY") return;
    if (t instanceof HTMLTextAreaElement && !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    primary();
  };

  const label = open ? (step.fade === "move" ? "Continue" : "Check") : !last ? "Next step" : hasFaded ? "Send to tutor" : null;

  return (
    <section className="mb-slip mb-worked" ref={root} onKeyDown={onKeyDown} aria-label={`Worked example: ${worked.title}`}>
      <div className="mb-ex-head">
        <h3 className="mb-ex-title">{worked.title}</h3>
        <span className="mb-muted mb-pos">
          Step {cur + 1} of {steps.length}
        </span>
      </div>
      {worked.problem && <Md text={worked.problem} className="mb-prompt" />}
      <ol className="mb-wk-steps">
        {steps.slice(0, cur + 1).map((st, i) => (
          <StepItem
            key={i}
            step={st}
            n={i + 1}
            record={records[i]!}
            field={
              i === cur && open
                ? {
                    value,
                    wrong,
                    id,
                    onChange: (v) => {
                      setValue(v);
                      setWrong(false);
                    },
                  }
                : undefined
            }
          />
        ))}
      </ol>
      <div className="mb-actions">
        <div className="mb-actions-left">
          {open && step.fade === "result" && rec.tries.length >= SHOW_AFTER && (
            <button type="button" className="mb-link" onClick={reveal}>
              Show this step
            </button>
          )}
          {!label && <span className="mb-note">End of the example.</span>}
        </div>
        {label && (
          <button type="button" className="mb-btn mb-btn-primary" data-primary disabled={open && !value.trim()} onClick={primary} aria-keyshortcuts="Enter">
            {label}
          </button>
        )}
      </div>
      {live}
    </section>
  );
}

interface Field {
  value: string;
  /** The last check was wrong and the input is unchanged since. */
  wrong: boolean;
  id: string;
  onChange(v: string): void;
}

/** One step. With `field`, the step is open and its faded part is an input. */
function StepItem({ step, n, record, field }: { step: WorkedStep; n: number; record: WorkedRecord; field?: Field }) {
  const fbId = field && `${field.id}-fb`;
  return (
    <li className={`mb-wk-step${field ? " is-open" : ""}`} data-step={n - 1} tabIndex={-1}>
      <span className="mb-wk-step-num" aria-hidden="true">
        {n}
      </span>
      <div className="mb-wk-step-body">
        {field && step.fade === "move" ? (
          <label className="mb-field">
            <span className="mb-turn">Your turn: what was done here?</span>
            <textarea className="mb-textarea" rows={2} value={field.value} onChange={(e) => field.onChange(e.target.value)} placeholder="In your own words" />
          </label>
        ) : (
          step.text && <Md text={step.text} />
        )}
        {record.words && (
          <p className="mb-own">
            <span className="mb-own-label">You wrote:</span> {record.words}
          </p>
        )}
        {field && step.fade === "result" ? (
          <label className="mb-field">
            <span className="mb-turn">Your turn: what do you get?</span>
            <span className="mb-answer-row">
              {step.prompt && <MathSpan tex={step.prompt} display={false} />}
              <input
                type="text"
                className={`mb-input${field.wrong ? " is-wrong" : ""}`}
                value={field.value}
                onChange={(e) => field.onChange(e.target.value)}
                aria-invalid={field.wrong || undefined}
                aria-describedby={field.wrong ? fbId : undefined}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            </span>
          </label>
        ) : (
          step.math && (
            <div className="mb-wk-step-math">
              <MathSpan tex={step.math} display />
              {record.outcome === "right" && (
                <span className="mb-mark">
                  <CheckIcon />
                  <span className="mb-sr">(you worked this out)</span>
                </span>
              )}
              {record.outcome === "revealed" && <span className="mb-tag">shown</span>}
            </div>
          )
        )}
        {field?.wrong && (
          <div className="mb-feedback is-wrong" id={fbId} key={`r${record.tries.length}`}>
            <CrossIcon />
            <p>{retryText(record.tries.length)}</p>
          </div>
        )}
      </div>
    </li>
  );
}

function WorkedDone({ worked, display, records }: { worked: Worked } & Finished) {
  const [live, announce] = useAnnouncer();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The example was just finished from inside this slip: keep keyboard focus here.
    ref.current?.focus({ preventScroll: true });
    announce(`${display}. Sent to the tutor.`);
  }, [announce, display]);

  return (
    <LockedSlip display={display}>
      <div ref={ref} tabIndex={-1} className="mb-review-wrap">
        <details className="mb-details">
          <summary>Review the steps</summary>
          {worked.problem && <Md text={worked.problem} className="mb-prompt" />}
          <ol className="mb-wk-steps">
            {worked.steps.map((st, i) => (
              <StepItem key={i} step={st} n={i + 1} record={records[i]!} />
            ))}
          </ol>
        </details>
      </div>
      {live}
    </LockedSlip>
  );
}
