// The compact messages sent back to the tutor ("[quiz result]", "[exercise result]", "[worked result]") and
// the short summaries shown in the student's transcript. Every token here costs the tutor
// latency, so keep them terse but unambiguous. Pure, unit tested.
import type { BlockResult } from "./types";
import type { Exercise, QuizQuestion, Worked } from "./parse";
import type { RunSummary } from "./runners";
import { formatShort } from "./values";

/** Collapse whitespace and cut at a word boundary near `max` characters. */
export function truncate(s: string, max = 80): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s.,;:]+$/, "") + "…";
}

const q = (s: string) => JSON.stringify(s);
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------
// Quiz

export type Confidence = "guess" | "think" | "sure";

export const CONFIDENCE_LABEL: Record<Confidence, string> = { guess: "Guess", think: "Think so", sure: "Sure" };

export interface QuizAttempt {
  /** The answer as the tutor should read it, already quoted, e.g. `"less dense"`. */
  answer: string;
  /** null when it could not be graded locally (no key): the tutor judges it. */
  correct: boolean | null;
  /** How sure the student said they were (mcq, multi, cloze). */
  confidence?: Confidence;
}

export interface QuizRecord {
  attempts: QuizAttempt[];
  /** Free text for short answers. */
  text?: string;
}

/** How a student's input reads in the result message. */
export function describeChoice(choices: string[], picked: number[]): string {
  if (picked.length === 0) return "(nothing)";
  return picked.map((i) => q(truncate(choices[i] ?? `#${i + 1}`, 60))).join(" + ");
}

export function describeBlanks(values: string[]): string {
  return values.map((v) => q(v.trim())).join(" / ");
}

export function describeOrder(items: string[], order: number[]): string {
  return order.map((i) => q(truncate(items[i] ?? "", 40))).join(" > ");
}

export interface QuizTally {
  right: number;
  graded: number;
  /** Answers only the tutor can judge (short answers, questions without a key). */
  toTutor: number;
}

export function tallyQuiz(records: QuizRecord[]): QuizTally {
  let right = 0;
  let graded = 0;
  let toTutor = 0;
  for (const r of records) {
    const last = r.attempts[r.attempts.length - 1];
    if (!last || last.correct === null) toTutor++;
    else {
      graded++;
      if (last.correct) right++;
    }
  }
  return { right, graded, toTutor };
}

export function quizDisplay(t: QuizTally): string {
  const sent = `${plural(t.toTutor, "answer")} sent to the tutor`;
  if (t.graded === 0) return `Quiz: ${sent}`;
  const score = `Quiz: ${t.right} of ${t.graded} right`;
  return t.toTutor ? `${score}, ${sent}` : score;
}

export function formatQuizResult(questions: QuizQuestion[], records: QuizRecord[]): BlockResult {
  const tally = tallyQuiz(records);
  let head = `[quiz result] ${tally.right} of ${tally.graded} right`;
  if (tally.graded === 0) head = `[quiz result] ${plural(tally.toTutor, "answer")} for you to grade`;
  else if (tally.toTutor) head += `; ${tally.toTutor} for you to grade`;
  if (records.some((r) => r.attempts.some((a) => a.confidence))) head += " (confidence: guess, think, sure)";
  const lines = questions.map((question, i) => {
    const r = records[i] ?? { attempts: [] };
    const label = `${i + 1}. ${question.type} ${q(truncate(question.q, 80))}:`;
    if (question.type === "short") {
      const rubric = question.rubric ? `; rubric ${q(question.rubric)}` : "";
      return `${label} student wrote ${q((r.text ?? "").trim())}${rubric}`;
    }
    if (r.attempts.length === 0) return `${label} not answered`;
    const conf = (a: QuizAttempt) => (a.confidence ? ` (${a.confidence})` : "");
    if (r.attempts.every((a) => a.correct === null)) return `${label} ${r.attempts.map((a) => a.answer + conf(a)).join(", then ")}; no answer key, please judge`;
    return `${label} ${r.attempts.map((a) => `${a.answer} ${a.correct ? "right" : "wrong"}${conf(a)}`).join(", then ")}`;
  });
  return { text: [head, ...lines].join("\n"), display: quizDisplay(tally) };
}

// ---------------------------------------------------------------------------------
// Exercise

const MAX_CODE = 8000;
const MAX_OUTPUT = 400;

export interface ExerciseSubmission {
  /** Student code, or the written answer for text exercises. */
  code: string;
  hintUsed: boolean;
  /** The latest run of exactly this code; null when it was not run. */
  run: RunSummary | null;
}

function testsSummary(ex: Exercise, run: RunSummary | null): string {
  const n = ex.tests.length;
  if (n === 0) return run ? (run.error ? "no tests; the code raised an error" : "no tests; ran without errors") : "no tests";
  if (!run) return "tests not run";
  if (run.unavailable) return "tests not run (the runtime failed to load)";
  return `${run.passed} of ${n} tests passing` + (run.timedOut ? " (timed out: possible infinite loop)" : "");
}

export function exerciseDisplay(ex: Exercise, sub: ExerciseSubmission): string {
  if (ex.lang === "text") return "Exercise: sent your answer";
  if (ex.tests.length === 0) return "Exercise: sent your code";
  if (!sub.run || sub.run.unavailable) return "Exercise: sent your code, tests not run";
  return `Exercise: ${sub.run.passed} of ${plural(ex.tests.length, "test")} passing`;
}

export function formatExerciseResult(ex: Exercise, sub: ExerciseSubmission): BlockResult {
  const hint = ex.hint ? (sub.hintUsed ? "; hint used" : "; no hint") : "";
  const body = sub.code.length > MAX_CODE ? sub.code.slice(0, MAX_CODE) + "\n… (cut)" : sub.code;
  const display = exerciseDisplay(ex, sub);

  if (ex.lang === "text") {
    const text = [`[exercise result] text ${q(ex.title)}${hint}`, "answer:", body.trim() || "(empty)"].join("\n");
    return { text, display };
  }

  const run = sub.run;
  const lines = [`[exercise result] ${ex.lang} ${q(ex.title)}: ${testsSummary(ex, run)}${hint}`];
  if (run?.error) lines.push(`error: ${run.error}`);
  if (run && !run.unavailable) {
    const passing = ex.tests.filter((_, i) => run.tests[i]?.status === "pass").map((t) => t.call);
    if (passing.length && passing.length < ex.tests.length) lines.push(`passing: ${passing.join(", ")}`);
    ex.tests.forEach((t, i) => {
      const o = run.tests[i];
      if (!o || o.status === "pass") return;
      if (o.status === "fail") lines.push(`fail: ${t.call} returned ${o.got ?? "?"}, expected ${formatShort(t.expect, ex.lang === "python" ? "python" : "js")}`);
      else if (o.status === "error") lines.push(`error: ${t.call} raised ${o.error ?? "an error"}`);
      else lines.push(`not run: ${t.call}`);
    });
    if (run.output.length) {
      const out = run.output.join("\n");
      lines.push(`output: ${q(out.length > MAX_OUTPUT ? out.slice(0, MAX_OUTPUT) + "…" : out)}`);
    }
  }
  const fence = ex.lang === "python" ? "python" : "js";
  lines.push("code:", "```" + fence, body.replace(/\s+$/, ""), "```");
  return { text: lines.join("\n"), display };
}

// ---------------------------------------------------------------------------------
// Worked example

export interface WorkedRecord {
  /** Results typed for a faded result step, in order (all wrong unless outcome is "right"). */
  tries: string[];
  /** null while the step is open, and for fully worked steps. */
  outcome: "right" | "revealed" | "written" | null;
  /** The student's words for a faded move. */
  words?: string;
}

const tryText = (n: number) => (n === 1 ? "on the first try" : n === 2 ? "on the second try" : `on try ${n}`);

/** Faded steps, and how many of them the student did without having the step shown. */
export function tallyWorked(w: Worked, records: WorkedRecord[]): { faded: number; own: number } {
  const faded = w.steps.filter((s) => s.fade).length;
  const own = records.filter((r) => r.outcome === "right" || r.outcome === "written").length;
  return { faded, own };
}

export function workedDisplay(t: { faded: number; own: number }): string {
  return `Worked example: ${t.own} of ${plural(t.faded, "step")} on my own`;
}

export function formatWorkedResult(w: Worked, records: WorkedRecord[]): BlockResult {
  const tally = tallyWorked(w, records);
  const lines = [`[worked result] ${q(w.title)}: ${tally.own} of ${tally.faded} faded steps done by the student`];
  if (w.problem) lines.push(`problem: ${q(truncate(w.problem, 160))}`);
  w.steps.forEach((step, i) => {
    if (!step.fade) return;
    const r = records[i];
    const label = `${i + 1}. ${step.fade === "move" ? "move to" : "result"} ${q(truncate(step.math, 60))}:`;
    if (!r?.outcome) lines.push(`${label} not reached`);
    else if (r.outcome === "written") lines.push(`${label} student wrote ${q((r.words ?? "").trim())}`);
    else {
      const tries = r.tries.map((t) => q(t.trim()));
      const wrong = r.outcome === "right" ? tries.slice(0, -1) : tries;
      const before = wrong.length ? `${wrong.join(", ")} wrong, then ` : "";
      lines.push(`${label} ${before}${r.outcome === "right" ? `${tries[tries.length - 1]} right ${tryText(tries.length)}` : "revealed"}`);
    }
  });
  return { text: lines.join("\n"), display: workedDisplay(tally) };
}
