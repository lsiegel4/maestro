// "While you wait": the student sent Claude Code a prompt in their own project, and Maestro asks one
// question about it. They guess first and talk it through until they get it or stop. After that, once
// Claude is done too, they see how their guess compares.

import { useEffect, useRef } from "react";
import type { WaitProject, WaitQuestion, WaitState } from "../../shared/waiting";
import { Md, MdInline } from "../blocks/Md";
import { answerWait, askAboutProject, connectClaudeCode, holdWait, keepWaitIdea, skipWait, stopWait } from "../store/actions";
import { useStore } from "../store/store";
import { AnswerBox, Tick, Turns } from "./Review";

export function WaitScreen() {
  const wait = useStore((s) => s.wait);
  const q = wait?.question;
  // The student is looking at another window: say it in the tab's title.
  const title = q && !q.result ? (q.done ? "Claude’s done" : "A question for you") : null;
  useEffect(() => {
    if (!title) return;
    const before = document.title;
    document.title = `${title} · Maestro`;
    return () => {
      document.title = before;
    };
  }, [title]);

  return (
    <main className="start">
      <section className="review wait" aria-label="While you wait">
        {!wait || wait.connected === null ? (
          <p className="review-wait" role="status">
            Checking Claude Code…
          </p>
        ) : !wait.connected ? (
          <Connect wait={wait} />
        ) : (
          <>
            {wait.ask ? <NewProject project={wait.ask} /> : q ? <Question key={q.id} q={q} /> : <Nothing wait={wait} />}
            <Projects wait={wait} />
          </>
        )}
      </section>
    </main>
  );
}

function Connect({ wait }: { wait: WaitState }) {
  return (
    <div className="review-card">
      <h1 className="wait-title">Learn while Claude Code works</h1>
      <p className="wait-lead">You send Claude Code a task. While you wait, Maestro asks you one question about it and talks it through with you. Stop whenever you like.</p>
      <ul className="wait-facts">
        <li>
          <strong>What it asks about</strong>
          What could go wrong, what the hard part is, or why something works the way it does. Never file names or syntax.
        </li>
        <li>
          <strong>When it stays quiet</strong>
          Small chores, and after six questions in an hour.
        </li>
        <li>
          <strong>What it can see</strong>
          Only projects you say yes to. There it reads your files and the prompts you send, using your own Claude account. It can’t change anything.
        </li>
      </ul>
      {wait.problem && (
        <p className="review-failed" role="alert">
          {wait.problem}
        </p>
      )}
      <div className="review-actions">
        <button type="button" className="button primary" disabled={wait.connecting} onClick={() => connectClaudeCode(true)}>
          {wait.connecting ? "Connecting…" : "Connect Claude Code"}
        </button>
      </div>
      <p className="review-hint">This adds a small Maestro plugin to your Claude Code. You can take it out here at any time.</p>
    </div>
  );
}

function NewProject({ project }: { project: WaitProject }) {
  return (
    <div className="review-card">
      <p className="review-front">Claude Code is working in {project.name}. Want questions about it?</p>
      <p className="review-hint">Maestro would read this project and the prompts you send there, using your own Claude account. It can’t change anything.</p>
      <div className="review-actions">
        <button type="button" className="button primary" onClick={() => askAboutProject(project.path, true)}>
          Ask me about {project.name}
        </button>
        <button type="button" className="button" onClick={() => askAboutProject(project.path, false)}>
          Not this one
        </button>
      </div>
    </div>
  );
}

function Nothing({ wait: { working, projects } }: { wait: WaitState }) {
  const [head, line] = !working
    ? ["Nothing right now", projects.some((p) => p.on) ? "When Claude Code is busy, a question shows up here." : "Send Claude Code a prompt in one of your projects, and it shows up here."]
    : working.phase === "quiet"
      ? ["Nothing worth asking this time", "The next task gets a fresh look."]
      : [`Claude is working in ${working.project.name}`, "Finding a good question…"];
  return (
    <div className="wait-empty" role="status">
      <h1 className="wait-title">{head}</h1>
      <p className="review-hint">{line}</p>
    </div>
  );
}

function Question({ q }: { q: WaitQuestion }) {
  const solved = q.result && q.result.outcome !== "stopped";
  const card = useRef<HTMLDivElement>(null);
  const over = !!q.result;
  // The talk grows downwards: keep its end, with "Stop here", in sight.
  useEffect(() => {
    if (q.turns.length) card.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [q.turns.length, over]);
  return (
    <div className="review-card" ref={card}>
      <p className="wait-tag">
        <span>{q.project}</span>
        <span className="review-pill" role="status" data-done={q.done || undefined}>
          {q.done ? "Claude’s done. No rush." : "Claude’s working"}
        </span>
      </p>
      <Md text={q.text} className={q.turns.length ? "review-situation small" : "review-situation"} />
      <Turns turns={q.turns} settled={!!solved} />
      {q.result ? (
        <Result q={q} result={q.result} />
      ) : (
        <>
          <AnswerBox
            key={q.turns.length}
            again={false}
            waiting={q.sent !== undefined}
            failed={q.failed}
            unsure="I’m not sure"
            onSend={(text) => answerWait(q.id, text)}
            onType={() => holdWait(q.id)}
          />
          {q.turns.length ? (
            <button type="button" className="button wait-skip" onClick={() => stopWait(q.id)}>
              Stop here
            </button>
          ) : (
            <button type="button" className="text-button wait-skip" onClick={() => skipWait(q.id)}>
              Skip this question
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Result({ q, result }: { q: WaitQuestion; result: NonNullable<WaitQuestion["result"]> }) {
  const stopped = result.outcome === "stopped";
  return (
    <div className="review-result">
      <div className="review-verdict" role="status">
        {!stopped && <Tick />}
        <p className="review-verdict-head">{stopped ? "Good place to pause." : <MdInline text={q.turns.at(-1)!.reply} />}</p>
      </div>
      {q.after && (
        <div className="wait-after" role="status">
          <strong>Now that Claude’s done</strong>
          <p>
            <MdInline text={q.after} />
          </p>
        </div>
      )}
      {(result.idea || result.kept) && (
        <div className="review-idea">
          {result.idea && (
            <p>
              The idea to keep: <strong><MdInline text={result.idea} /></strong>
            </p>
          )}
          {result.kept && <p role="status">It’s in your reviews now. It first comes back tomorrow, somewhere new.</p>}
        </div>
      )}
      <div className="review-actions">
        {!result.kept && (
          <button type="button" className="button primary" onClick={() => keepWaitIdea(q.id)}>
            Bring this back in reviews
          </button>
        )}
        <button type="button" className="button" onClick={() => skipWait(q.id)}>
          Done
        </button>
      </div>
    </div>
  );
}

function Projects({ wait }: { wait: WaitState }) {
  return (
    <details className="wait-projects">
      <summary>Projects and connection</summary>
      {wait.projects.map((p) => (
        <label key={p.path} className="wait-project" title={p.path}>
          <input type="checkbox" checked={p.on} onChange={(e) => askAboutProject(p.path, e.target.checked)} />
          Ask me about {p.name}
        </label>
      ))}
      <p className="review-hint">
        Maestro is connected to Claude Code. If a Claude Code window was already open, type <code>/reload-plugins</code> in it once.
      </p>
      {wait.problem && (
        <p className="review-failed" role="alert">
          {wait.problem}
        </p>
      )}
      <button type="button" className="text-button" disabled={wait.connecting} onClick={() => connectClaudeCode(false)}>
        {wait.connecting ? "Disconnecting…" : "Disconnect Claude Code"}
      </button>
    </details>
  );
}
