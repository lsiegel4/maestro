// Is a typed math answer the same as an accepted one? Accepts a plain match (normalizeAnswer),
// equal numbers, or equivalent expressions: both sides compile over the same variables and
// agree at a few sample points, so `2(x+1)` ~ `2x+2` and `1/2` ~ `0.5`. Used by `expr` quiz
// questions and faded steps of <worked>. Pure, unit tested.
import { compileExprIn } from "../board/expr";
import { answerMatches } from "./grading";
import type { ExprQuestion } from "./parse";

// Names the expression compiler knows, so their letters are not taken for variables.
const NAMES = ["arcsin", "arccos", "arctan", "asin", "acos", "atan", "sinh", "cosh", "tanh", "sin", "cos", "tan", "sec", "csc", "cot"]
  .concat(["exp", "ln", "log10", "log2", "log", "sqrt", "cbrt", "abs", "floor", "ceil", "round", "sign", "pi", "tau"])
  .sort((a, b) => b.length - a.length);
const NAME_RE = new RegExp(NAMES.join("|"), "g");

/** The `{...}` group starting at `i` (spaces skipped): its inside and the index after it. */
function group(s: string, i: number): [string, number] | null {
  while (s[i] === " ") i++;
  if (s[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "{") depth++;
    else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1];
  }
  return null;
}

/** Turn TeX a model may write in an answer (`$\frac{1}{2}$`, `2 \cdot x`, `\sqrt{x}`) into plain input syntax. */
export function texToPlain(s: string): string {
  let t = s.trim().replace(/^\$+|\$+$/g, "");
  for (let m = /\\[dt]?frac/.exec(t); m; m = /\\[dt]?frac/.exec(t)) {
    const a = group(t, m.index + m[0].length);
    const b = a && group(t, a[1]);
    if (!a || !b) break;
    t = t.slice(0, m.index) + `((${a[0]})/(${b[0]}))` + t.slice(b[1]);
  }
  return t
    .replace(/\\(cdot|times)/g, "*")
    .replace(/\\div/g, "/")
    .replace(/\\(left|right|[,;:! ])/g, "")
    .replace(/\\/g, "");
}

/** Drop a leading `x =` or `f(x) =` the student typed before the answer. */
export function stripLhs(s: string): string {
  return s.replace(/^\s*([a-z]|[a-z]\s*\(\s*[a-z]\s*\))\s*=(?!=)/i, "").trim();
}

/** The variables an answer uses: its letters outside function names, except `e` (Euler's number). */
export function inferVars(answer: string): string[] {
  const letters = texToPlain(answer).toLowerCase().replace(NAME_RE, " ").match(/[a-z]/g) ?? [];
  return [...new Set(letters)].filter((v) => v !== "e").sort();
}

const SAMPLES = 6;
const MIN_SAMPLES = 3;
const TOLERANCE = 1e-6;

/**
 * Do two expressions agree at SAMPLES points (pseudo-random, but the same every call)?
 * Points where either side is not finite are skipped; fewer than MIN_SAMPLES usable points is a no.
 */
export function exprEquivalent(a: string, b: string, vars: readonly string[]): boolean {
  const f = compileExprIn(a, vars);
  const g = compileExprIn(b, vars);
  if (!f || !g) return false;
  let seed = 0x2f6b55;
  const rand = () => {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const env = vars.map(() => 0);
  let agree = 0;
  for (let tries = 0; tries < 40 && agree < SAMPLES; tries++) {
    for (let k = 0; k < env.length; k++) env[k] = (rand() * 2 - 1) * 4;
    const x = f(env);
    const y = g(env);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (Math.abs(x - y) > TOLERANCE * Math.max(1, Math.abs(x), Math.abs(y))) return false;
    agree++;
  }
  return agree >= MIN_SAMPLES;
}

/** Does a typed answer match any accepted one? `vars` defaults to the letters of each accepted answer. */
export function mathAnswerMatches(given: string, accepted: readonly string[], vars?: readonly string[]): boolean {
  const g = stripLhs(texToPlain(given));
  return accepted.some((acc) => {
    if (answerMatches(given, acc)) return true;
    const a = stripLhs(texToPlain(acc));
    if (answerMatches(g, a)) return true;
    const names = vars?.length ? vars.map((v) => v.toLowerCase()) : inferVars(a);
    return exprEquivalent(g, a, names);
  });
}

export function gradeExpr(q: ExprQuestion, value: string): boolean | null {
  return q.answers.length === 0 ? null : mathAnswerMatches(value, q.answers, q.vars);
}
