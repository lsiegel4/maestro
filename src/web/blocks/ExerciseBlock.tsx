// <exercise> block: prompt, editor, Run (JS in a worker, Python in Pyodide), test results,
// an optional hint, and Submit to tutor. Text exercises are a plain answer area.
import { useEffect, useMemo, useRef, useState } from "react";
import type { InteractiveBlockProps } from "./types";
import { parseExercise, type Exercise } from "./parse";
import { formatExerciseResult } from "./format";
import { gradeRun, runCode, type RunHandle, type RunPhase, type RunSummary } from "./runners";
import { formatShort } from "./values";
import { BlockMessage, LockedSlip, Placeholder, isMac, useAnnouncer } from "./common";
import { CodeEditor } from "./CodeEditor";
import { Md } from "./Md";
import { CheckIcon, CrossIcon, DotIcon } from "./icons";

const LANG_LABEL = { js: "JavaScript", python: "Python", text: "" } as const;
const PHASE_TEXT: Record<RunPhase, string> = {
  loading: "Loading Python (first run only)…",
  restarting: "Restarting Python…",
  running: "Running…",
};

interface Done {
  display: string;
  code: string;
  lang: Exercise["lang"];
}

export function ExerciseBlock(props: InteractiveBlockProps) {
  const { body, attrs, closed, submittedDisplay } = props;
  const attrsKey = JSON.stringify(attrs);
  // attrs may be a new object on every render: compare it by value.
  const ex = useMemo(() => (closed ? parseExercise(body, attrs) : null), [body, closed, attrsKey]);
  const [done, setDone] = useState<Done | null>(null);
  const sent = useRef(false);
  const onSubmit = useRef(props.onSubmit);
  onSubmit.current = props.onSubmit;

  if (done) {
    return (
      <LockedSlip display={done.display}>
        <details className="mb-details">
          <summary>{done.lang === "text" ? "Your answer" : "Your code"}</summary>
          <pre className="mb-pre">{done.code}</pre>
        </details>
      </LockedSlip>
    );
  }
  if (submittedDisplay) return <LockedSlip display={submittedDisplay} />;
  if (!closed) return <Placeholder label={typeof attrs.title === "string" ? attrs.title : "Exercise"} text="Setting up an exercise…" rows={2} />;
  if (!ex) return <BlockMessage text="This exercise didn't come through. Ask the tutor to send it again." />;
  return (
    <ExerciseRunner
      key={body}
      ex={ex}
      onDone={(code, run, hintUsed) => {
        if (sent.current) return;
        sent.current = true;
        const result = formatExerciseResult(ex, { code, run, hintUsed });
        onSubmit.current(result);
        setDone({ display: result.display, code, lang: ex.lang });
      }}
    />
  );
}

function ExerciseRunner({ ex, onDone }: { ex: Exercise; onDone(code: string, run: RunSummary | null, hintUsed: boolean): void }) {
  const [code, setCode] = useState(ex.starter);
  const [run, setRun] = useState<RunSummary | null>(null);
  const [ranCode, setRanCode] = useState<string | null>(null);
  const [phase, setPhase] = useState<RunPhase | null>(null);
  const [hintShown, setHintShown] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [live, announce] = useAnnouncer();
  const handle = useRef<RunHandle | null>(null);
  const mounted = useRef(true);
  const isCode = ex.lang !== "text";
  const codeLang = ex.lang === "python" ? "python" : "js";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      handle.current?.cancel();
    };
  }, []);

  const doRun = async (): Promise<RunSummary | null> => {
    if (!isCode || handle.current) return null;
    const snapshot = code;
    const h = runCode(codeLang, snapshot, ex.tests.map((t) => t.call), (p) => mounted.current && setPhase(p));
    handle.current = h;
    const raw = await h.promise;
    handle.current = null;
    if (!mounted.current) return null;
    const summary = gradeRun(raw, ex.tests, codeLang, snapshot);
    setRun(summary);
    setRanCode(snapshot);
    setPhase(null);
    announce(summaryLine(summary, ex.tests.length));
    return summary;
  };

  const submit = async () => {
    if (submitting || !code.trim()) return;
    setSubmitting(true);
    let summary = run;
    if (isCode && (ranCode !== code || !run)) summary = await doRun();
    if (!mounted.current) return;
    onDone(code, summary, hintShown);
  };

  const busy = phase !== null || submitting;
  const stale = run !== null && ranCode !== code;
  const allPass = run !== null && !stale && ex.tests.length > 0 && run.passed === ex.tests.length;
  const runIsPrimary = isCode && ex.tests.length > 0 && !allPass;

  return (
    <section className="mb-slip mb-exercise" aria-label={`Exercise: ${ex.title}`}>
      <div className="mb-ex-head">
        <h3 className="mb-ex-title">{ex.title}</h3>
        {LANG_LABEL[ex.lang] && <span className="mb-muted">{LANG_LABEL[ex.lang]}</span>}
      </div>
      {ex.prompt && <Md text={ex.prompt} className="mb-prompt" />}
      <CodeEditor value={code} onChange={setCode} lang={ex.lang} label={isCode ? `${LANG_LABEL[ex.lang]} code` : "Your answer"} onRun={() => void doRun()} readOnly={submitting} />

      <div className="mb-actions">
        <div className="mb-actions-left">
          {isCode && (
            <>
              <button type="button" className={`mb-btn${runIsPrimary ? " mb-btn-primary" : ""}`} onClick={() => void doRun()} disabled={busy}>
                {phase ? "Running…" : "Run"}
              </button>
              <span className="mb-kbd-hint" aria-hidden="true">
                {isMac ? "⌘" : "Ctrl"} Enter
              </span>
            </>
          )}
          {ex.hint && !hintShown && (
            <button type="button" className="mb-link" onClick={() => setHintShown(true)}>
              Show hint
            </button>
          )}
        </div>
        <button type="button" className={`mb-btn${runIsPrimary ? "" : " mb-btn-primary"}`} onClick={() => void submit()} disabled={busy || !code.trim()}>
          Submit to tutor
        </button>
      </div>

      {hintShown && (
        <div className="mb-hint">
          <span className="mb-hint-label">Hint</span>
          <Md text={ex.hint} />
        </div>
      )}

      {isCode && (phase || run || ex.tests.length > 0) && (
        <div className={`mb-results${stale ? " is-stale" : ""}`}>
          {phase && <p className="mb-status">{PHASE_TEXT[phase]}</p>}
          {!phase && stale && <p className="mb-status">Edited since the last run.</p>}
          {run?.unavailable && <p className="mb-error-box">{run.unavailable}</p>}
          {run?.timedOut && <p className="mb-error-box">Timed out: is there an infinite loop?</p>}
          {run?.error && <pre className="mb-error-box">{run.error}</pre>}
          {ex.tests.length > 0 && (
            <>
              <div className="mb-tests-head">
                <span>Tests</span>
                {run && !run.unavailable && <span className={allPass ? "mb-pass-text" : "mb-muted"}>{summaryLine(run, ex.tests.length)}</span>}
              </div>
              <ul className="mb-tests">
                {ex.tests.map((t, i) => {
                  const o = run?.tests[i];
                  const status = o?.status ?? "pending";
                  const expected = t.hasExpect ? formatShort(t.expect, codeLang, 80) : null;
                  return (
                    <li key={i} className={`mb-test is-${status}`}>
                      {status === "pass" ? <CheckIcon /> : status === "fail" || status === "error" ? <CrossIcon /> : <DotIcon />}
                      <span className="mb-sr">{status === "pass" ? "Passed:" : status === "fail" ? "Failed:" : status === "error" ? "Error:" : "Not run:"}</span>
                      <span className="mb-test-body">
                        <code className="mb-code-inline">{t.call}</code>{" "}
                        {status === "pass" && o?.got !== undefined && (
                          <>
                            returned <code className="mb-code-inline">{o.got}</code>
                          </>
                        )}
                        {status === "fail" && (
                          <>
                            returned <code className="mb-code-inline">{o?.got}</code>, expected <code className="mb-code-inline">{expected}</code>
                          </>
                        )}
                        {status === "error" && <span className="mb-test-error">{o?.error}</span>}
                        {(status === "pending" || status === "not-run") &&
                          (expected !== null ? (
                            <>
                              should return <code className="mb-code-inline">{expected}</code>
                            </>
                          ) : (
                            "should run without errors"
                          ))}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {run && run.output.length > 0 && (
            <>
              <div className="mb-tests-head">
                <span>Output</span>
              </div>
              <pre className="mb-output">
                {run.output.join("\n")}
                {run.outputTruncated ? "\n… (output cut)" : ""}
              </pre>
            </>
          )}
        </div>
      )}
      {live}
    </section>
  );
}

function summaryLine(run: RunSummary, n: number): string {
  if (run.unavailable) return run.unavailable;
  if (n === 0) return run.error ? "Your code raised an error." : "Ran without errors.";
  const base = `${run.passed} of ${n} ${n === 1 ? "test" : "tests"} passing`;
  return run.timedOut ? `${base}. Timed out: is there an infinite loop?` : base;
}
