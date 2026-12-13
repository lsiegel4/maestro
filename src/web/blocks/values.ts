// Comparing and displaying values produced by student code (JS or Python), plus
// turning runtime errors into one short, readable line. Pure, unit tested.
import { repairJson } from "./parse";

export type CodeLang = "js" | "python";

/** Marker the workers use for values that cannot cross postMessage as they are. */
export interface TaggedValue {
  __maestro: "function" | "symbol" | "circular" | "error" | "promise" | "repr";
  text: string;
}

export function isTagged(v: unknown): v is TaggedValue {
  return typeof v === "object" && v !== null && typeof (v as TaggedValue).__maestro === "string" && typeof (v as TaggedValue).text === "string";
}

const isListLike = (v: object): boolean => Array.isArray(v) || v instanceof Set || (ArrayBuffer.isView(v) && !(v instanceof DataView));
const toList = (v: object): unknown[] => (Array.isArray(v) ? v : Array.from(v as Iterable<unknown>));

function numEq(a: number, b: number): boolean {
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  if (Number.isInteger(a) && Number.isInteger(b)) return a === b;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

function plainEntries(v: object): [string, unknown][] {
  const entries = v instanceof Map ? [...v].map(([k, x]) => [String(k), x] as [string, unknown]) : Object.entries(v);
  return entries.filter(([, x]) => x !== undefined);
}

/**
 * Deep equality between a result and an expected value from JSON. Lenient where the
 * languages differ but the meaning does not: null ~ undefined (Python None), tuples and
 * lists are both arrays, a set equals a list with the same members, Map ~ object,
 * floats compare with a tiny tolerance, BigInt compares with integer numbers.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === "number" && typeof b === "number") return numEq(a, b);
  if (typeof a === "bigint" || typeof b === "bigint") {
    const x = typeof a === "bigint" ? a : typeof a === "number" && Number.isInteger(a) ? BigInt(a) : null;
    const y = typeof b === "bigint" ? b : typeof b === "number" && Number.isInteger(b) ? BigInt(b) : null;
    if (x !== null && y !== null && x === y) return true;
    return (typeof a === "bigint" || typeof a === "number") && (typeof b === "bigint" || typeof b === "number") && Number(a) === Number(b);
  }
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (isTagged(a) || isTagged(b)) return false;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();

  const la = isListLike(a);
  const lb = isListLike(b);
  if (la || lb) {
    if (!la || !lb) return false;
    const xs = toList(a);
    const ys = toList(b);
    if (xs.length !== ys.length) return false;
    if (a instanceof Set || b instanceof Set) {
      // Unordered: match every member to a distinct partner.
      const used = new Array<boolean>(ys.length).fill(false);
      return xs.every((x) => {
        const j = ys.findIndex((y, k) => !used[k] && deepEqual(x, y));
        if (j < 0) return false;
        used[j] = true;
        return true;
      });
    }
    return xs.every((x, i) => deepEqual(x, ys[i]));
  }

  const ea = plainEntries(a);
  const eb = new Map(plainEntries(b));
  if (ea.length !== eb.size) return false;
  return ea.every(([k, x]) => eb.has(k) && deepEqual(x, eb.get(k)));
}

function pyStr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  const body = s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(new RegExp(q, "g"), "\\" + q);
  return q + body + q;
}

const IDENT_RE = /^[A-Za-z_$][\w$]*$/;

/** Show a value the way the student's language would print it. */
export function formatValue(v: unknown, lang: CodeLang, depth = 0): string {
  const py = lang === "python";
  if (v === undefined) return py ? "None" : "undefined";
  if (v === null) return py ? "None" : "null";
  if (typeof v === "boolean") return py ? (v ? "True" : "False") : String(v);
  if (typeof v === "number") {
    if (Number.isNaN(v)) return py ? "nan" : "NaN";
    if (!Number.isFinite(v)) return (v < 0 ? "-" : "") + (py ? "inf" : "Infinity");
    return String(v);
  }
  if (typeof v === "bigint") return py ? String(v) : `${v}n`;
  if (typeof v === "string") return py ? pyStr(v) : JSON.stringify(v);
  if (typeof v !== "object") return String(v);
  if (isTagged(v)) return v.text;
  if (depth > 6) return "…";
  const f = (x: unknown) => formatValue(x, lang, depth + 1);
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Set) {
    const items = [...v].map(f);
    if (py) return items.length ? `{${items.join(", ")}}` : "set()";
    return `Set(${items.length}) {${items.join(", ")}}`;
  }
  if (isListLike(v)) return `[${toList(v).map(f).join(", ")}]`;
  const entries = v instanceof Map ? [...v].map(([k, x]) => [k, x] as [unknown, unknown]) : Object.entries(v);
  if (entries.length === 0) return "{}";
  if (py) return `{${entries.map(([k, x]) => `${typeof k === "string" ? pyStr(k) : f(k)}: ${f(x)}`).join(", ")}}`;
  if (v instanceof Map) return `Map(${entries.length}) {${entries.map(([k, x]) => `${f(k)} => ${f(x)}`).join(", ")}}`;
  return `{ ${entries.map(([k, x]) => `${typeof k === "string" && IDENT_RE.test(k) ? k : JSON.stringify(k)}: ${f(x)}`).join(", ")} }`;
}

/** formatValue, cut to `max` characters. */
export function formatShort(v: unknown, lang: CodeLang, max = 160): string {
  return clip(formatValue(v, lang), max);
}

export function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** Turn a Python literal ('a', True, None, (1, 2)) into JSON text, best effort. */
export function pyLiteralToJson(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "'" || c === '"') {
      let j = i + 1;
      let body = "";
      while (j < s.length && s[j] !== c) {
        if (s[j] === "\\" && j + 1 < s.length) {
          body += s[j + 1] === "'" ? "'" : s[j]! + s[j + 1]!;
          j += 2;
          continue;
        }
        body += s[j] === '"' ? '\\"' : s[j];
        j++;
      }
      out += `"${body}"`;
      i = j;
      continue;
    }
    out += c === "(" ? "[" : c === ")" ? "]" : c;
  }
  return repairJson(out);
}

function parseLiteral(s: string): { ok: true; value: unknown } | { ok: false } {
  for (const src of [s, pyLiteralToJson(s)]) {
    try {
      return { ok: true, value: JSON.parse(src) };
    } catch {
      /* try the next form */
    }
  }
  return { ok: false };
}

/**
 * Does a test result match its expectation? Beyond deepEqual, accept an expectation the
 * tutor wrote as a string literal of the value ("[1, 2]", "True", "14") when the code
 * returned a non-string, compared by value or by printed form.
 */
export function expectMatches(got: unknown, expect: unknown, lang: CodeLang, gotRepr?: string): boolean {
  if (deepEqual(got, expect)) return true;
  if (typeof expect !== "string" || typeof got === "string") return false;
  const squash = (s: string) => s.replace(/\s+/g, "");
  if (squash(gotRepr ?? formatValue(got, lang)) === squash(expect)) return true;
  const lit = parseLiteral(expect.trim());
  return lit.ok && deepEqual(got, lit.value);
}

// ---------------------------------------------------------------------------------
// Errors

export interface WorkerError {
  name: string;
  message: string;
  stack?: string;
}

/**
 * Line (in the student's code) of the innermost frame that belongs to it. Student code
 * runs inside `new AsyncFunction(...)`, which adds a 2-line header in V8 and Firefox.
 */
export function jsErrorLine(stack: string, lineCount: number): number | null {
  for (const raw of stack.split("\n")) {
    const l = raw.trim();
    let m = /<anonymous>:(\d+):\d+\)?$/.exec(l);
    // V8: exactly one "eval at" is the student's function; two is the test call's own eval.
    if (m && (l.match(/eval at/g) ?? []).length !== 1) m = null;
    m ??= /> (?:Async)?Function:(\d+):\d+$/.exec(l); // Firefox
    if (!m) continue;
    const n = Number(m[1]) - 2;
    if (n >= 1 && n <= lineCount) return n;
  }
  return null;
}

export function describeJsError(err: WorkerError, lineCount: number): string {
  const head = err.name ? `${err.name}: ${err.message}` : err.message;
  const line = jsErrorLine(err.stack ?? "", lineCount);
  return line ? `${head} (line ${line})` : head;
}

/** Last line of a Python traceback, plus the deepest line number in the student's code. */
export function describePythonError(message: string): string {
  const lines = message.replace(/\s+$/, "").split("\n");
  const last = lines[lines.length - 1]!.trim();
  let lineNo: number | null = null;
  for (const l of lines) {
    const m = /File "<main>", line (\d+)/.exec(l);
    if (m) lineNo = Number(m[1]);
  }
  return lineNo ? `${last} (line ${lineNo})` : last;
}
