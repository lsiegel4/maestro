// Tolerant parsing of the JSON bodies the tutor writes inside <quiz>, <exercise> and <worked>
// (docs/teaching-blocks.md). The model is usually right, but not always: it may wrap the
// JSON in a code fence, leave a trailing comma, put raw newlines in strings, write
// Python literals, give an answer as the choice text instead of its index, and so on.
// Everything here is pure so it can be unit tested and memoized.

// ---------------------------------------------------------------------------------
// Quiz model (normalized)

interface QuestionBase {
  /** Question text (light Markdown). */
  q: string;
  explain?: string;
}

export interface McqQuestion extends QuestionBase {
  type: "mcq";
  choices: string[];
  /** Index of the right choice, or null when no usable key was given (sent to the tutor). */
  answer: number | null;
}

export interface MultiQuestion extends QuestionBase {
  type: "multi";
  choices: string[];
  /** Sorted indices of the right choices, or null when no usable key was given. */
  answer: number[] | null;
}

export interface ClozeQuestion extends QuestionBase {
  type: "cloze";
  /** Text around the blanks: parts.length === blanks.length + 1. */
  parts: string[];
  /** Accepted answers per blank. An empty list means that blank has no key. */
  blanks: string[][];
}

export interface OrderQuestion extends QuestionBase {
  type: "order";
  /** Items in the correct order (the UI shuffles them). */
  items: string[];
}

export interface ShortQuestion extends QuestionBase {
  type: "short";
  /** For the tutor only. Never shown to the student. */
  rubric: string;
}

export interface ExprQuestion extends QuestionBase {
  type: "expr";
  /** Accepted answers (expressions or values). An empty list means no key (sent to the tutor). */
  answers: string[];
  /** Variable names (lowercase). Undefined: taken from the letters of each accepted answer. */
  vars?: string[];
}

export type QuizQuestion = McqQuestion | MultiQuestion | ClozeQuestion | OrderQuestion | ShortQuestion | ExprQuestion;

export interface Quiz {
  questions: QuizQuestion[];
}

// ---------------------------------------------------------------------------------
// Exercise model (normalized)

export type ExerciseLang = "js" | "python" | "text";

export interface ExerciseTest {
  call: string;
  expect: unknown;
  /** False when the tutor gave no expected value: the test passes if the call does not throw. */
  hasExpect: boolean;
}

export interface Exercise {
  lang: ExerciseLang;
  title: string;
  prompt: string;
  starter: string;
  tests: ExerciseTest[];
  hint: string;
}

// ---------------------------------------------------------------------------------
// Worked example model (normalized)

export interface WorkedStep {
  /** The move, light Markdown. Hidden when fade is "move". */
  text: string;
  /** The line the move produces, TeX (display math). Hidden until answered when fade is "result". */
  math: string;
  /** "result": the student types the line; "move": the student says what was done; null: fully worked. */
  fade: "result" | "move" | null;
  /** Accepted results (fade "result" only). */
  answers: string[];
  /** TeX shown before the answer input, like "x =". */
  prompt: string;
  /** Variable names (lowercase). Undefined: taken from the letters of each accepted answer. */
  vars?: string[];
}

export interface Worked {
  title: string;
  problem: string;
  steps: WorkedStep[];
}

// ---------------------------------------------------------------------------------
// Loose JSON

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function tryParse(s: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
}

/** Remove a wrapping Markdown code fence (```json ... ```), if any. */
export function stripFences(text: string): string {
  const t = text.trim();
  const m = /^```[\w-]*[ \t]*\n([\s\S]*?)\n?```\s*$/.exec(t);
  if (m) return m[1]!;
  // An opening fence without a closing one (truncated stream).
  return t.replace(/^```[\w-]*[ \t]*\n/, "");
}

const PY_LITERALS: Record<string, string> = { True: "true", False: "false", None: "null" };

/**
 * Best-effort repair of almost-JSON: comments, trailing commas, raw control characters
 * and invalid escapes inside strings, unquoted keys, and Python's True/False/None.
 */
export function repairJson(src: string): string {
  let out = "";
  let i = 0;
  const n = src.length;
  const lastSignificant = () => {
    for (let k = out.length - 1; k >= 0; k--) {
      const c = out[k]!;
      if (!/\s/.test(c)) return c;
    }
    return "";
  };
  while (i < n) {
    const c = src[i]!;
    if (c === '"') {
      // Copy a string, fixing its contents.
      out += '"';
      i++;
      while (i < n) {
        const d = src[i]!;
        if (d === "\\") {
          const e = src[i + 1];
          if (e === undefined) {
            i++;
            break;
          }
          if ('"\\/bfnrt'.includes(e)) out += "\\" + e;
          else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) out += "\\u";
          else out += "\\\\" + (e === "\n" ? "\\n" : e); // invalid escape: keep the backslash literally
          i += 2;
          continue;
        }
        if (d === '"') break;
        if (d === "\n") out += "\\n";
        else if (d === "\r") out += "\\r";
        else if (d === "\t") out += "\\t";
        else if (d < " ") out += "\\u" + d.charCodeAt(0).toString(16).padStart(4, "0");
        else out += d;
        i++;
      }
      out += '"';
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (c === "}" || c === "]") {
      out = out.replace(/,\s*$/, "");
      out += c;
      i++;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[\w$]/.test(src[j]!)) j++;
      const word = src.slice(i, j);
      let k = j;
      while (k < n && /\s/.test(src[k]!)) k++;
      const prev = lastSignificant();
      if (src[k] === ":" && (prev === "{" || prev === ",")) out += JSON.stringify(word);
      else out += PY_LITERALS[word] ?? word;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Parse JSON the way a forgiving reader would. Returns undefined when nothing usable is found. */
export function parseLooseJson(text: string): unknown {
  let s = stripFences(text).trim();
  if (!s) return undefined;
  const direct = tryParse(s);
  if (direct.ok) return direct.value;
  const start = s.search(/[[{]/);
  if (start < 0) return undefined;
  const end = Math.max(s.lastIndexOf("}"), s.lastIndexOf("]"));
  if (end > start) s = s.slice(start, end + 1);
  else s = s.slice(start);
  const cut = tryParse(s);
  if (cut.ok) return cut.value;
  const fixed = tryParse(repairJson(s));
  return fixed.ok ? fixed.value : undefined;
}

/** Index of the brace/bracket matching the one at `open`, or -1 (string-aware). */
function matchingClose(s: string, open: number): number {
  const stack: string[] = [];
  let inStr = false;
  for (let i = open; i < s.length; i++) {
    const c = s[i]!;
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") stack.push("}");
    else if (c === "[") stack.push("]");
    else if (c === "}" || c === "]") {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/**
 * Pull every complete JSON object accepted by `accept` out of broken or truncated text,
 * outermost first (objects nested in an accepted one are not visited separately).
 */
export function salvageObjects(text: string, accept: (o: Obj) => boolean): Obj[] {
  const found: Obj[] = [];
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      continue;
    }
    if (c !== "{") continue;
    const end = matchingClose(text, i);
    if (end < 0) continue;
    const v = parseLooseJson(text.slice(i, end + 1));
    if (isObj(v) && accept(v)) {
      found.push(v);
      i = end;
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------
// Small coercions

function first(o: Obj, ...keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

function str(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join("\n");
  if (isObj(v)) return str(first(v, "text", "label", "value", "choice", "option", "content"));
  return "";
}

/**
 * Models sometimes write LaTeX with single backslashes in JSON, so "\frac" arrives as a
 * form feed followed by "rac", "\times" as a tab followed by "imes", and so on. Undo that
 * inside $...$ math, and for form feeds / backspaces (never wanted in text) everywhere.
 */
export function fixLatexEscapes(s: string): string {
  if (!/[\f\b\t\n\r]/.test(s)) return s;
  const CTRL: Record<string, string> = { "\f": "\\f", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\r": "\\r" };
  // Inline math follows the Markdown rules: no space just inside the dollars, no digit after.
  const MATH = /\$\$[\s\S]*?\$\$|\$(?=[^\s$]|[\f\b\t\n\r][A-Za-z])[^$]*?[^\s$]\$(?!\d)/g;
  let t = s.replace(MATH, (m) => m.replace(/[\f\b\t\n\r](?=[A-Za-z])/g, (c) => CTRL[c]!));
  t = t.replace(/[\f\b](?=[A-Za-z])/g, (c) => CTRL[c]!);
  return t;
}

const text = (v: unknown) => fixLatexEscapes(str(v)).trim();

const TEX_CTRL: Record<string, string> = { "\f": "\\f", "\b": "\\b", "\t": "\\t", "\n": "\\n", "\r": "\\r" };

/** A TeX string (no $ delimiters): single-backslash escapes undone everywhere, $...$ or \(...\) wrapping dropped. */
const tex = (v: unknown) =>
  str(v)
    .replace(/[\f\b\t\n\r](?=[A-Za-z])/g, (c) => TEX_CTRL[c]!)
    .trim()
    .replace(/^(\$\$?|\\[([])\s*([\s\S]*?)\s*(\$\$?|\\[)\]])$/, "$2");

/** Accepted answers: one or a list, numbers allowed. Not split on "|" (that is |x| in math). */
function answerList(v: unknown): string[] {
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  return list.map(tex).filter(Boolean);
}

function varList(v: unknown): string[] | undefined {
  const list = Array.isArray(v) ? v.map(str) : typeof v === "string" ? v.split(/[\s,]+/) : [];
  const out = list.map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z][a-z0-9]*$/.test(x));
  return out.length ? out : undefined;
}

// ---------------------------------------------------------------------------------
// Quiz normalization

const TYPE_ALIASES: Record<string, QuizQuestion["type"]> = {
  mcq: "mcq",
  single: "mcq",
  choice: "mcq",
  radio: "mcq",
  multiple_choice: "mcq",
  multiplechoice: "mcq",
  truefalse: "mcq",
  true_false: "mcq",
  tf: "mcq",
  multi: "multi",
  multiple: "multi",
  checkbox: "multi",
  checkboxes: "multi",
  select_all: "multi",
  multi_select: "multi",
  multiselect: "multi",
  cloze: "cloze",
  fill: "cloze",
  blank: "cloze",
  blanks: "cloze",
  fill_in: "cloze",
  fill_in_the_blank: "cloze",
  fillblank: "cloze",
  order: "order",
  ordering: "order",
  sequence: "order",
  sort: "order",
  rank: "order",
  short: "short",
  short_answer: "short",
  text: "short",
  free: "short",
  open: "short",
  free_text: "short",
  explain: "short",
  expr: "expr",
  expression: "expr",
  math: "expr",
  formula: "expr",
  numeric: "expr",
  number: "expr",
};

function normType(v: unknown): QuizQuestion["type"] | undefined {
  if (typeof v !== "string") return undefined;
  const k = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return TYPE_ALIASES[k] ?? TYPE_ALIASES[k.replace(/_/g, "")];
}

const LABEL_RE = /^\(?([A-Za-z]|\d{1,2})[).:]\s+/;

/** Drop "A) ", "B) "... prefixes when every choice has them in sequence (we show our own keys). */
function stripChoiceLabels(choices: string[]): string[] {
  if (choices.length < 2) return choices;
  const labels = choices.map((c) => LABEL_RE.exec(c)?.[1]);
  if (labels.some((l) => l === undefined)) return choices;
  const seq = (l: string, i: number) =>
    l.toLowerCase() === String.fromCharCode(97 + i) || l === String(i + 1);
  if (!labels.every((l, i) => seq(l!, i))) return choices;
  return choices.map((c) => c.replace(LABEL_RE, ""));
}

const looseEq = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** Resolve one answer key (index, numeric string, letter, or choice text) to a choice index. */
export function resolveChoice(ans: unknown, choices: string[], oneBased = false): number | null {
  const n = choices.length;
  if (typeof ans === "number") {
    if (!Number.isInteger(ans)) return null;
    const i = oneBased ? ans - 1 : ans;
    return i >= 0 && i < n ? i : null;
  }
  if (typeof ans === "boolean") {
    const i = choices.findIndex((c) => looseEq(c, String(ans)));
    return i >= 0 ? i : null;
  }
  if (isObj(ans)) {
    const idx = first(ans, "index", "i");
    if (typeof idx === "number") return resolveChoice(idx, choices, oneBased);
    return resolveChoice(str(ans), choices, oneBased);
  }
  if (typeof ans !== "string") return null;
  const s = ans.trim();
  if (!s) return null;
  const exact = choices.findIndex((c) => looseEq(c, s));
  if (exact >= 0) return exact;
  if (/^\d+$/.test(s)) return resolveChoice(Number(s), choices, oneBased);
  const letter = /^\(?([A-Za-z])[).:]?$/.exec(s);
  if (letter) {
    const i = letter[1]!.toLowerCase().charCodeAt(0) - 97;
    return i < n ? i : null;
  }
  const labelled = LABEL_RE.exec(s);
  if (labelled) {
    const rest = s.replace(LABEL_RE, "");
    const i = choices.findIndex((c) => looseEq(c, rest));
    if (i >= 0) return i;
  }
  return null;
}

function resolveChoices(ans: unknown, choices: string[]): number[] | null {
  const list = Array.isArray(ans) ? ans : ans === undefined ? [] : [ans];
  if (list.length === 0) return null;
  // Indices written 1-based (one equals the length, none is 0): shift them all.
  const nums = list.filter((x): x is number => typeof x === "number");
  const oneBased = nums.length === list.length && nums.includes(choices.length) && !nums.includes(0);
  const out = new Set<number>();
  for (const a of list) {
    const i = resolveChoice(a, choices, oneBased);
    if (i === null) return null;
    out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

const BLANK_RE = /_{3,}/;

function toBlankLists(ans: unknown, markers: number): string[][] {
  const alts = (v: unknown): string[] => {
    if (Array.isArray(v)) return v.map((x) => text(x)).filter(Boolean);
    if (typeof v === "string") return v.split("|").map((x) => x.trim()).filter(Boolean);
    const t = text(v);
    return t ? [t] : [];
  };
  if (ans === undefined) return [];
  if (!Array.isArray(ans)) return [alts(ans)];
  if (ans.length === 0) return [];
  if (ans.every((a) => Array.isArray(a))) return ans.map(alts);
  if (ans.every((a) => !Array.isArray(a) && !isObj(a))) {
    // A flat list: alternatives for a single blank, or one answer per blank.
    if (markers <= 1) return [ans.flatMap(alts)];
    return ans.map(alts);
  }
  return ans.map(alts);
}

function normCloze(q: string, raw: Obj, explain: string | undefined): ClozeQuestion {
  const inline: string[][] = [];
  const withMarkers = q.replace(/\{\{([^{}]*)\}\}/g, (_, inner: string) => {
    inline.push(inner.split("|").map((s) => s.trim()).filter(Boolean));
    return "___";
  });
  let parts = withMarkers.split(BLANK_RE);
  const markers = parts.length - 1;
  let lists = toBlankLists(first(raw, "answers", "answer", "blanks", "solution", "solutions", "correct"), markers);
  if (lists.length === 0 && inline.length > 0) lists = inline;
  const count = Math.max(markers, markers === 0 ? lists.length : 0, 1);
  if (markers === 0) parts = [withMarkers.trimEnd() + " ", ...Array.from({ length: count }, () => "")].slice(0, count + 1);
  // Inputs for extra blanks (no marker) are appended at the end.
  while (parts.length < count + 1) parts.push("");
  const blanks = Array.from({ length: count }, (_, i) => lists[i] ?? []);
  return { type: "cloze", q: withMarkers, parts, blanks, explain };
}

function normOrder(raw: Obj, itemsRaw: unknown[]): string[] {
  const items = itemsRaw.map(text).filter(Boolean);
  const key = first(raw, "answer", "correct", "correct_order", "solution");
  if (Array.isArray(key) && key.length === items.length) {
    // Items listed in display order plus the correct order as a permutation of indices or texts.
    if (key.every((k) => typeof k === "number")) {
      const base = key.includes(items.length) && !key.includes(0) ? 1 : 0;
      const idx = key.map((k) => (k as number) - base);
      if (new Set(idx).size === items.length && idx.every((k) => k >= 0 && k < items.length)) {
        return idx.map((k) => items[k]!);
      }
    } else {
      const texts = key.map(text);
      const sorted = (a: string[]) => [...a].map((x) => x.toLowerCase()).sort().join("\u0000");
      if (sorted(texts) === sorted(items)) return texts;
    }
  }
  return items;
}

export function normalizeQuestion(raw: unknown): QuizQuestion | null {
  if (typeof raw === "string") return raw.trim() ? { type: "short", q: text(raw), rubric: "" } : null;
  if (!isObj(raw)) return null;
  const q = text(first(raw, "q", "question", "prompt", "text", "stem", "title"));
  const explain = text(first(raw, "explain", "explanation", "why", "rationale", "feedback", "reason")) || undefined;
  const choicesRaw = first(raw, "choices", "options", "alternatives");
  const choiceObjs = Array.isArray(choicesRaw) ? choicesRaw : [];
  const choices = stripChoiceLabels(choiceObjs.map(text));
  const flagged = choiceObjs
    .map((c, i) => (isObj(c) && (c.correct === true || c.isCorrect === true || c.is_correct === true) ? i : -1))
    .filter((i) => i >= 0);
  const itemsRaw = first(raw, "items", "steps", "sequence");
  const answerRaw = first(raw, "answer", "correct", "correct_answer", "correctAnswer", "solution", "key");
  const hasChoices = choices.length >= 2 && choices.every(Boolean);

  let type = normType(first(raw, "type", "kind", "format"));
  if (!type || ((type === "mcq" || type === "multi") && !hasChoices)) {
    if (hasChoices) type = Array.isArray(answerRaw) || flagged.length > 1 ? "multi" : "mcq";
    else if (Array.isArray(itemsRaw) && itemsRaw.length >= 2) type = "order";
    else if (BLANK_RE.test(q) || /\{\{[^{}]+\}\}/.test(q) || raw.answers !== undefined || raw.blanks !== undefined) type = "cloze";
    else type = "short";
  }
  if (!q && !hasChoices) return null;

  switch (type) {
    case "mcq":
    case "multi": {
      const key = answerRaw !== undefined ? answerRaw : flagged.length ? flagged : undefined;
      if (type === "mcq" && Array.isArray(key) && key.length > 1) type = "multi";
      if (type === "mcq") {
        const k = Array.isArray(key) ? key[0] : key;
        return { type, q, choices, answer: k === undefined ? null : resolveChoice(k, choices), explain };
      }
      return { type, q, choices, answer: resolveChoices(key, choices), explain };
    }
    case "cloze":
      return normCloze(q, raw, explain);
    case "order": {
      const items = Array.isArray(itemsRaw) ? normOrder(raw, itemsRaw) : [];
      if (items.length >= 2) return { type, q, items, explain };
      return { type: "short", q, rubric: text(answerRaw), explain };
    }
    case "short":
      return { type, q, rubric: text(first(raw, "rubric", "answer", "expected", "model_answer", "sample_answer", "criteria")), explain };
    case "expr": {
      const answers = answerList(first(raw, "answers", "answer", "accept", "accepted", "correct", "correct_answer", "correctAnswer", "solution", "key"));
      const vars = varList(first(raw, "vars", "variables", "var"));
      return vars ? { type, q, answers, vars, explain } : { type, q, answers, explain };
    }
  }
}

/** Normalize an already-parsed value into a quiz, or null when it has no usable question. */
export function normalizeQuiz(raw: unknown): Quiz | null {
  let list: unknown[] | undefined;
  if (Array.isArray(raw)) list = raw;
  else if (isObj(raw)) {
    const qs = first(raw, "questions", "quiz", "items", "qs");
    if (Array.isArray(qs) && !(typeof qs[0] === "string" && first(raw, "q", "question") !== undefined)) list = qs;
    else if (isObj(qs)) return normalizeQuiz(qs);
    else if (first(raw, "q", "question", "prompt") !== undefined) list = [raw];
    else list = Object.values(raw).find((v): v is unknown[] => Array.isArray(v) && v.some(isObj));
  }
  if (!list) return null;
  const questions = list.map(normalizeQuestion).filter((q): q is QuizQuestion => q !== null);
  return questions.length ? { questions } : null;
}

const looksLikeQuestion = (o: Obj) => ["q", "question"].some((k) => typeof o[k] === "string");

/** Parse a quiz body. Falls back to salvaging individual questions from broken JSON. */
export function parseQuiz(body: string): Quiz | null {
  const whole = normalizeQuiz(parseLooseJson(body));
  if (whole) return whole;
  const salvaged = salvageObjects(stripFences(body), looksLikeQuestion);
  return salvaged.length ? normalizeQuiz(salvaged) : null;
}

// ---------------------------------------------------------------------------------
// Exercise normalization

export function normalizeLang(v: unknown): ExerciseLang | undefined {
  if (typeof v !== "string") return undefined;
  const l = v.trim().toLowerCase();
  if (["js", "javascript", "node", "nodejs", "ecmascript", "jsx", "mjs", "ts", "typescript"].includes(l)) return "js";
  if (["py", "python", "python3", "py3"].includes(l)) return "python";
  return l ? "text" : undefined;
}

function guessLang(starter: string, hasTests: boolean): ExerciseLang {
  if (/^\s*(def|class|import|from)\s|\bprint\(|:\s*(#.*)?$/m.test(starter) && !/[{};]\s*$/m.test(starter)) return "python";
  if (/\bfunction\b|=>|\b(const|let|var)\s|console\.log/.test(starter)) return "js";
  return hasTests ? "js" : "text";
}

function normTests(raw: unknown): ExerciseTest[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (isObj(raw)) list = Object.entries(raw).map(([call, expect]) => ({ call, expect }));
  else if (typeof raw === "string") list = [raw];
  const out: ExerciseTest[] = [];
  for (const t of list) {
    if (typeof t === "string") {
      if (t.trim()) out.push({ call: t.trim(), expect: true, hasExpect: true });
      continue;
    }
    if (Array.isArray(t) && t.length === 2 && typeof t[0] === "string") {
      out.push({ call: t[0].trim(), expect: t[1], hasExpect: true });
      continue;
    }
    if (!isObj(t)) continue;
    const call = str(first(t, "call", "input", "expr", "expression", "code", "test", "run")).trim();
    if (!call) continue;
    const keys = ["expect", "expected", "output", "result", "equals", "returns", "answer"];
    const k = keys.find((key) => key in t);
    out.push(k ? { call, expect: t[k], hasExpect: true } : { call, expect: undefined, hasExpect: false });
  }
  return out;
}

export function normalizeExercise(raw: unknown, attrs: Record<string, string | true> = {}): Exercise | null {
  const attrTitle = typeof attrs.title === "string" ? attrs.title.trim() : "";
  const attrLang = normalizeLang(attrs.lang ?? attrs.language);
  if (typeof raw === "string") raw = { prompt: raw };
  if (!isObj(raw)) return null;
  const prompt = text(first(raw, "prompt", "question", "task", "description", "instructions", "q", "text"));
  const starterRaw = first(raw, "starter", "starter_code", "starterCode", "code", "template", "scaffold");
  const starter = Array.isArray(starterRaw) ? starterRaw.map(str).join("\n") : str(starterRaw);
  const tests = normTests(first(raw, "tests", "test", "cases", "examples", "checks"));
  const lang = attrLang ?? normalizeLang(first(raw, "lang", "language")) ?? guessLang(starter, tests.length > 0);
  const hintRaw = first(raw, "hint", "hints", "tip");
  const hint = Array.isArray(hintRaw) ? hintRaw.map(text).filter(Boolean).join("\n\n") : text(hintRaw);
  const title = attrTitle || text(first(raw, "title", "name")) || "Exercise";
  if (!prompt && !starter && tests.length === 0) return null;
  return { lang, title, prompt, starter, tests: lang === "text" ? [] : tests, hint };
}

/** Parse an exercise body. Plain prose (not JSON at all) is taken as the prompt. */
export function parseExercise(body: string, attrs: Record<string, string | true> = {}): Exercise | null {
  const parsed = parseLooseJson(body);
  if (parsed !== undefined) return normalizeExercise(parsed, attrs);
  const plain = stripFences(body).trim();
  if (!plain || /^[[{]/.test(plain)) return null;
  return normalizeExercise({ prompt: plain }, attrs);
}

// ---------------------------------------------------------------------------------
// Worked example normalization

const MOVE_FADES = ["text", "move", "words", "explain", "explanation", "why", "reason", "how"];

/** Plain words in a TeX prompt ("smaller x =") go in \text{}, or TeX runs them together. */
function keepWords(prompt: string): string {
  if (/\\(text|mathrm|operatorname)/.test(prompt)) return prompt;
  return prompt.replace(/(?<![\\a-zA-Z])[a-zA-Z]{3,}(?:[ ,]+[a-zA-Z]{2,})*[ :]*/g, (words) => `\\text{${words}}`);
}

function normalizeStep(raw: unknown): WorkedStep | null {
  if (typeof raw === "string") return raw.trim() ? { text: text(raw), math: "", fade: null, answers: [], prompt: "" } : null;
  if (!isObj(raw)) return null;
  const stepText = text(first(raw, "text", "move", "explain", "explanation", "description", "action", "do"));
  let math = tex(first(raw, "math", "tex", "latex", "line", "result", "eq", "equation"));
  let answers = answerList(first(raw, "answer", "answers", "accept", "accepted", "expected"));
  const prompt = keepWords(tex(first(raw, "prompt", "lhs", "label")));
  const vars = varList(first(raw, "vars", "variables", "var"));
  const f = first(raw, "fade", "faded", "blank", "hide", "hidden");
  const fadeWord = typeof f === "string" ? f.trim().toLowerCase() : "";
  let fade: WorkedStep["fade"] = null;
  if (MOVE_FADES.includes(fadeWord)) fade = "move";
  else if (answers.length) fade = "result";
  else if ((f === true || (fadeWord && !["none", "no", "false", "off"].includes(fadeWord))) && math) {
    // Faded result without an answer: grade against the hidden line (and what follows its last "=").
    fade = "result";
    const eq = math.lastIndexOf("=");
    answers = eq >= 0 && math.slice(eq + 1).trim() ? [math.slice(eq + 1).trim(), math] : [math];
  }
  if (fade === "result" && !math) math = [prompt, answers[0]].filter(Boolean).join(" ");
  if (!stepText && !math) return null;
  const step: WorkedStep = { text: stepText, math, fade, answers: fade === "result" ? answers : [], prompt: fade === "result" ? prompt : "" };
  if (vars && fade === "result") step.vars = vars;
  return step;
}

/** Normalize an already-parsed value into a worked example, or null when it has no usable step. */
export function normalizeWorked(raw: unknown, attrs: Record<string, string | true> = {}): Worked | null {
  if (Array.isArray(raw)) raw = { steps: raw };
  if (!isObj(raw)) return null;
  const stepsRaw = first(raw, "steps", "solution", "lines", "work");
  const steps = (Array.isArray(stepsRaw) ? stepsRaw : []).map(normalizeStep).filter((s): s is WorkedStep => s !== null);
  if (steps.length === 0) return null;
  const attrTitle = typeof attrs.title === "string" ? attrs.title.trim() : "";
  const title = attrTitle || text(first(raw, "title", "name")) || "Worked example";
  return { title, problem: text(first(raw, "problem", "question", "q", "prompt", "task")), steps };
}

/** Parse a worked example body. */
export function parseWorked(body: string, attrs: Record<string, string | true> = {}): Worked | null {
  return normalizeWorked(parseLooseJson(body), attrs);
}
