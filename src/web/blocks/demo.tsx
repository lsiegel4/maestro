// Dev-only demo of the quiz and exercise blocks: http://localhost:5317/blocks/demo.html
import { StrictMode, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "../styles/tokens.css";
import { QuizBlock } from "./QuizBlock";
import { ExerciseBlock } from "./ExerciseBlock";
import type { BlockResult } from "./types";

const FULL_QUIZ = JSON.stringify(
  {
    questions: [
      { type: "mcq", q: "Ice floats on water because it is…", choices: ["heavier", "less dense", "colder"], answer: 1, explain: "Floating compares **density**, not weight." },
      { type: "multi", q: "Which of these are true of water at $4\\,^\\circ\\mathrm{C}$?", choices: ["It is at its densest", "It is a solid", "It sinks below colder water"], answer: [0, 2] },
      { type: "cloze", q: "Ice is less ___ than liquid water, so it ___.", answers: [["dense"], ["floats", "rises"]], explain: "Lower density means it floats." },
      { type: "order", q: "Order the steps as a lake freezes", items: ["Surface water cools to 4 °C and sinks", "The surface cools below 4 °C and stays on top", "Ice forms at the surface"] },
      { type: "short", q: "In one or two sentences: why do lakes freeze from the top down?", rubric: "mentions density max at 4°C and that colder water stays on top" },
    ],
  },
  null,
  1,
);

// The tutor model is not always tidy: fenced, answer as text/letter, missing type, trailing comma.
const TOLERANT_QUIZ = '```json\n{"questions":[\n {"q":"Which planet is largest?","options":["Mars","Jupiter","Venus"],"answer":"Jupiter"},\n {"type":"mcq","q":"`typeof null` in JavaScript is…","choices":["A) \\"null\\"","B) \\"object\\"","C) \\"undefined\\""],"answer":"B"},\n {"q":"The chemical symbol for gold is {{Au}}."},\n]}\n```';

const BROKEN_QUIZ = '{"questions":[{"type":"mcq","q":"Broken because the model forgot to close it';
const TRUNCATED_QUIZ = '{"questions":[{"type":"mcq","q":"What is 2 + 2?","choices":["3","4","5"],"answer":1},{"type":"cloze","q":"The capital of France is ___.","answers":[["Paris"]]},{"type":"mcq","q":"Cut off he';

const JS_EXERCISE = JSON.stringify({
  prompt: "Write `isPalindrome(s)` that returns **true** when `s` reads the same backwards, ignoring case and spaces.\nTry an infinite loop to see the timeout.",
  starter: "function isPalindrome(s) {\n  // your code\n}\n",
  tests: [
    { call: 'isPalindrome("racecar")', expect: true },
    { call: 'isPalindrome("Never odd or even")', expect: true },
    { call: 'isPalindrome("maestro")', expect: false },
  ],
  hint: "Normalize first: `s.toLowerCase().replace(/ /g, \"\")`. Then compare with its reverse.",
});

const PY_EXERCISE = JSON.stringify({
  prompt: "Write `sum_squares(n)` returning $1^2 + 2^2 + \\dots + n^2$.",
  starter: "def sum_squares(n):\n    pass\n",
  tests: [
    { call: "sum_squares(3)", expect: 14 },
    { call: "sum_squares(0)", expect: 0 },
    { call: "sum_squares(10)", expect: 385 },
  ],
  hint: "What does `range(1, n + 1)` give you?",
});

const TEXT_EXERCISE = JSON.stringify({ prompt: "Translate into French:\n**The cat sleeps on the warm windowsill.**", hint: "Windowsill: le rebord de la fenêtre." });

function useStream(full: string, cps = 400) {
  const [n, setN] = useState(0);
  const [run, setRun] = useState(0);
  useEffect(() => {
    setN(0);
    const step = Math.max(1, Math.round(cps / 30));
    const id = setInterval(() => setN((x) => (x >= full.length ? x : x + step)), 1000 / 30);
    return () => clearInterval(id);
  }, [full, cps, run]);
  const done = n >= full.length;
  // The segmenter only passes complete lines while streaming.
  const partial = full.slice(0, n);
  const body = done ? full : partial.slice(0, partial.lastIndexOf("\n") + 1);
  return { body, closed: done, restart: () => setRun((r) => r + 1), run };
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section style={{ marginBottom: "var(--s-7)" }}>
      <h2 style={{ fontSize: "var(--text-sm)", color: "var(--ink-2)", margin: "0 0 var(--s-1)", fontWeight: 600 }}>{title}</h2>
      {note && <p style={{ fontSize: "var(--text-xs)", color: "var(--ink-3)", margin: 0 }}>{note}</p>}
      {children}
    </section>
  );
}

function Demo() {
  const [log, setLog] = useState<(BlockResult & { from: string })[]>([]);
  const submit = (from: string) => (r: BlockResult) => setLog((l) => [{ ...r, from }, ...l]);
  const stream = useStream(FULL_QUIZ);

  return (
    <div style={{ display: "flex", gap: "var(--s-6)", padding: "var(--s-6) var(--s-4)", flexWrap: "wrap", justifyContent: "center" }}>
      <main style={{ width: "100%", maxWidth: "var(--measure)" }}>
        <h1 style={{ fontSize: "var(--text-lg)", margin: "0 0 var(--s-5)" }}>Quiz and exercise blocks</h1>

        <Section title="Streaming quiz, every question type" note="The body streams in, then closes. Number keys pick, Enter means Think so.">
          <button className="mb-btn" style={{ marginTop: 8 }} onClick={stream.restart}>
            Replay stream
          </button>
          <QuizBlock key={stream.run} body={stream.body} attrs={{}} closed={stream.closed} truncated={false} onSubmit={submit("streaming quiz")} />
        </Section>

        <Section title="Tolerant parsing" note="Fenced JSON, answer as text and as a letter, missing type, inline cloze answer, trailing comma.">
          <QuizBlock body={TOLERANT_QUIZ} attrs={{}} closed truncated={false} onSubmit={submit("tolerant quiz")} />
        </Section>

        <Section title="JavaScript exercise">
          <ExerciseBlock body={JS_EXERCISE} attrs={{ lang: "js", title: "Palindromes" }} closed truncated={false} onSubmit={submit("js exercise")} />
        </Section>

        <Section title="Python exercise" note="Pyodide loads from the CDN on the first Run.">
          <ExerciseBlock body={PY_EXERCISE} attrs={{ lang: "python", title: "Sum of squares" }} closed truncated={false} onSubmit={submit("python exercise")} />
        </Section>

        <Section title="Text exercise">
          <ExerciseBlock body={TEXT_EXERCISE} attrs={{ lang: "text", title: "Translate" }} closed truncated={false} onSubmit={submit("text exercise")} />
        </Section>

        <Section title="Still streaming">
          <ExerciseBlock body={'{"prompt":"Write'} attrs={{ lang: "js", title: "Fizzbuzz" }} closed={false} truncated={false} onSubmit={submit("streaming exercise")} />
        </Section>

        <Section title="Already submitted (after a reload)">
          <QuizBlock body={FULL_QUIZ} attrs={{}} closed truncated={false} submittedDisplay="Quiz: 3 of 4 right, 1 answer sent to the tutor" onSubmit={submit("locked quiz")} />
          <ExerciseBlock body={PY_EXERCISE} attrs={{ lang: "python" }} closed truncated={false} submittedDisplay="Exercise: 3 of 3 tests passing" onSubmit={submit("locked exercise")} />
        </Section>

        <Section title="Truncated stream" note="The stream ended mid-quiz: complete questions are kept.">
          <QuizBlock body={TRUNCATED_QUIZ} attrs={{}} closed truncated onSubmit={submit("truncated quiz")} />
        </Section>

        <Section title="Invalid JSON">
          <QuizBlock body={BROKEN_QUIZ} attrs={{}} closed truncated={false} onSubmit={submit("broken quiz")} />
          <ExerciseBlock body={'{"prompt": "x", "tests": [ {"call": '} attrs={{ lang: "js" }} closed truncated={false} onSubmit={submit("broken exercise")} />
        </Section>
      </main>

      <aside style={{ width: "100%", maxWidth: "var(--measure)" }} aria-label="onSubmit log">
        <h2 style={{ fontSize: "var(--text-sm)", color: "var(--ink-2)", margin: "0 0 var(--s-3)" }}>onSubmit payloads</h2>
        {log.length === 0 && <p style={{ color: "var(--ink-3)", fontSize: "var(--text-sm)" }}>Nothing submitted yet.</p>}
        {log.map((r, i) => (
          <div key={log.length - i} data-testid="submission" style={{ borderTop: "1px solid var(--rule)", padding: "var(--s-3) 0" }}>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-3)" }}>{r.from}</div>
            <div style={{ fontWeight: 600 }}>{r.display}</div>
            <pre style={{ fontFamily: "var(--font-code)", fontSize: 12, whiteSpace: "pre-wrap", margin: "var(--s-2) 0 0" }}>{r.text}</pre>
          </div>
        ))}
      </aside>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
