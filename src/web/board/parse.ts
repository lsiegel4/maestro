// Board command language parser (docs/teaching-blocks.md). The tutor model writes these
// lines, so everything here is tolerant: a malformed line yields null, never a throw.

import { compileExprIn, evalConst } from "./expr";

export const CHALK_COLORS = ["white", "yellow", "pink", "blue", "green", "orange", "dim"] as const;
export type ChalkColor = (typeof CHALK_COLORS)[number];
export const SIZES = ["sm", "md", "lg", "xl"] as const;
export type TextSize = (typeof SIZES)[number];
export type Align = "start" | "middle" | "end";

export type Token =
  | { t: "num"; v: number; raw: string }
  | { t: "str"; v: string }
  | { t: "kv"; k: string; v: string }
  | { t: "word"; v: string }
  | { t: "id"; v: string };

interface Base {
  /** Own `#id`, used by later commands to refer to this element. */
  id?: string;
}

export type Command = Base &
  (
    | { cmd: "text"; x: number; y: number; text: string; size: TextSize; align: Align; color: ChalkColor }
    | { cmd: "eq"; x: number; y: number; tex: string; size: TextSize; align: Align; color: ChalkColor }
    | { cmd: "line"; x1: number; y1: number; x2: number; y2: number; color: ChalkColor; dashed: boolean }
    | { cmd: "arrow"; x1: number; y1: number; x2: number; y2: number; label?: string; color: ChalkColor; dashed: boolean; both: boolean }
    | { cmd: "rect"; x: number; y: number; w: number; h: number; label?: string; color: ChalkColor; fill: boolean; dashed: boolean }
    | { cmd: "circle"; cx: number; cy: number; r: number; label?: string; color: ChalkColor; fill: boolean; dashed: boolean }
    | { cmd: "dot"; x: number; y: number; label?: string; color: ChalkColor }
    | { cmd: "path"; points: [number, number][]; color: ChalkColor; smooth: boolean; closed: boolean; dashed: boolean; fill: boolean }
    | { cmd: "node"; x: number; y: number; label: string; color: ChalkColor }
    | { cmd: "edge"; from: string; to: string; label?: string; color: ChalkColor; directed: boolean; dashed: boolean }
    | { cmd: "table"; x: number; y: number; rows: string[][]; color: ChalkColor; size: TextSize }
    | {
        cmd: "axes";
        x: number;
        y: number;
        w: number;
        h: number;
        xmin: number;
        xmax: number;
        ymin: number;
        ymax: number;
        xlabel?: string;
        ylabel?: string;
        grid: boolean;
        color: ChalkColor;
      }
    | { cmd: "plot"; expr: string; color: ChalkColor; from?: number | string; to?: number | string; dashed: boolean }
    /** Coordinates (and a plot's from/to) are numbers or expressions over variables (`point "a" "a^2"`). */
    | { cmd: "point"; px: number | string; py: number | string; label?: string; color: ChalkColor; drag: boolean; snap?: number; on?: string }
    | { cmd: "slider"; name: string; label: string; min: number; max: number; value?: number; step?: number; play: boolean; color: ChalkColor }
    | { cmd: "goal"; condition: string; label: string }
    | { cmd: "highlight"; target: string; color: ChalkColor }
    | { cmd: "erase"; target: string }
    | { cmd: "move"; target: string; dx: number; dy: number }
    | { cmd: "clear" }
    | { cmd: "step"; caption: string }
    | { cmd: "wait"; seconds: number }
  );

export type CommandName = Command["cmd"];

const OPEN_QUOTES = new Set(['"', "“", "”", "„"]);
const CLOSE_QUOTES = new Set(['"', "“", "”"]);
const NUM_RE = /^[-+−]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/** Reads a quoted string starting at `i` (which must be a quote). Returns [value, nextIndex]. */
function readQuoted(s: string, i: number): [string, number] {
  let out = "";
  let j = i + 1;
  while (j < s.length) {
    const c = s[j]!;
    if (c === "\\" && j + 1 < s.length) {
      const n = s[j + 1]!;
      // Only quotes are unescaped here. Everything else stays verbatim, because LaTeX in
      // `eq` relies on backslashes (\nabla, \neq). Text commands apply `unescapeText`.
      if (n === '"' || n === "”") out += n;
      else out += c + n;
      j += 2;
      continue;
    }
    if (CLOSE_QUOTES.has(c)) return [out, j + 1];
    out += c;
    j++;
  }
  return [out, j]; // unterminated: take the rest
}

/** `\n` becomes a line break and `\\` a backslash, for plain-text strings (not LaTeX). */
export function unescapeText(s: string): string {
  return s.replace(/\\(n|\\)/g, (_m, c: string) => (c === "n" ? "\n" : "\\"));
}

const isSpace = (c: string) => c === " " || c === "\t" || c === "\r" || c === ",";

/** Splits one command line into tokens. Commas outside strings count as whitespace. */
export function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const s = line;
  while (i < s.length) {
    const c = s[i]!;
    if (isSpace(c)) {
      i++;
      continue;
    }
    if (OPEN_QUOTES.has(c)) {
      const [v, next] = readQuoted(s, i);
      tokens.push({ t: "str", v });
      i = next;
      continue;
    }
    // A bare run up to whitespace, but a quoted value after `=` belongs to it.
    let j = i;
    let word = "";
    let kvValue: string | null = null;
    while (j < s.length && !isSpace(s[j]!)) {
      const ch = s[j]!;
      if (ch === "=" && kvValue === null && word.length > 0 && /^[a-zA-Z_][\w-]*$/.test(word)) {
        const after = s[j + 1];
        if (after !== undefined && OPEN_QUOTES.has(after)) {
          const [v, next] = readQuoted(s, j + 1);
          kvValue = v;
          j = next;
          break;
        }
        kvValue = "";
        j++;
        continue;
      }
      if (kvValue !== null) kvValue += ch;
      else word += ch;
      j++;
    }
    i = j;
    if (kvValue !== null) {
      tokens.push({ t: "kv", k: word.toLowerCase(), v: kvValue });
    } else if (word.startsWith("#") && word.length > 1) {
      tokens.push({ t: "id", v: word.slice(1) });
    } else if (NUM_RE.test(word)) {
      tokens.push({ t: "num", v: Number(word.replace("−", "-")), raw: word });
    } else if (word.length > 0) {
      tokens.push({ t: "word", v: word });
    }
  }
  return tokens;
}

const COLOR_ALIASES: Record<string, ChalkColor> = {
  red: "pink",
  magenta: "pink",
  purple: "pink",
  cyan: "blue",
  teal: "blue",
  gray: "dim",
  grey: "dim",
  amber: "orange",
  gold: "yellow",
};

export function parseColor(v: string | undefined, fallback: ChalkColor = "white"): ChalkColor {
  if (!v) return fallback;
  const k = v.trim().toLowerCase();
  if ((CHALK_COLORS as readonly string[]).includes(k)) return k as ChalkColor;
  return COLOR_ALIASES[k] ?? fallback;
}

function parseSize(v: string | undefined): TextSize {
  const k = v?.trim().toLowerCase();
  if (k === "small" || k === "s") return "sm";
  if (k === "large" || k === "l") return "lg";
  if (k === "medium" || k === "m") return "md";
  return (SIZES as readonly string[]).includes(k ?? "") ? (k as TextSize) : "md";
}

function parseAlign(v: string | undefined): Align {
  const k = v?.trim().toLowerCase();
  if (k === "middle" || k === "center" || k === "centre") return "middle";
  if (k === "end" || k === "right") return "end";
  return "start";
}

/** Structured view over a token list: positional numbers/strings, options, flags, ids. */
class Args {
  nums: number[] = [];
  strs: string[] = [];
  words: string[] = [];
  ids: string[] = [];
  kv = new Map<string, string>();
  flags = new Set<string>();

  constructor(tokens: Token[]) {
    for (const tok of tokens) {
      if (tok.t === "num") this.nums.push(tok.v);
      else if (tok.t === "str") this.strs.push(tok.v);
      else if (tok.t === "id") this.ids.push(tok.v);
      else if (tok.t === "kv") this.kv.set(tok.k, tok.v);
      else {
        // Bare words are flags, or constant expressions standing in for numbers (`-pi`, `2pi`).
        const w = tok.v;
        const lower = w.toLowerCase();
        const c = /[a-z]/i.test(w) && !KNOWN_FLAGS.has(lower) ? evalConst(w) : null;
        if (c !== null) this.nums.push(c);
        else {
          this.flags.add(lower);
          this.words.push(w);
        }
      }
    }
  }
  flag(name: string): boolean {
    if (this.flags.has(name)) return true;
    const v = this.kv.get(name);
    return v !== undefined && v !== "false" && v !== "0" && v !== "no";
  }
  opt(name: string): string | undefined {
    const v = this.kv.get(name);
    return v === undefined || v === "" ? undefined : v;
  }
  num(name: string): number | undefined {
    const v = this.opt(name);
    if (v === undefined) return undefined;
    const n = NUM_RE.test(v) ? Number(v.replace("−", "-")) : evalConst(v);
    return n !== null && Number.isFinite(n) ? n : undefined;
  }
  get color(): ChalkColor {
    return parseColor(this.opt("color") ?? this.opt("colour"));
  }
  /** Label from `label=`, else the first positional string. */
  label(strIndex = 0): string | undefined {
    const v = this.opt("label") ?? this.strs[strIndex];
    return v === undefined ? undefined : unescapeText(v);
  }
  /** Plain-text option or positional string (unescaped). */
  text(strIndex: number, opt: string): string | undefined {
    const v = this.strs[strIndex] ?? this.opt(opt);
    return v === undefined ? undefined : unescapeText(v);
  }
}

const KNOWN_FLAGS = new Set(["dashed", "fill", "filled", "smooth", "closed", "both", "grid", "directed", "drag", "draggable", "play"]);

/** Variable names: a lowercase letter, then letters, digits or _. */
export const VAR_NAME = /^[a-z][a-z0-9_]*$/;

/** x is the plot variable; constants and functions keep their meaning. */
export function isReservedName(name: string): boolean {
  return name === "x" || evalConst(name) !== null || compileExprIn(`${name}(1)`, []) !== null;
}

/** `slider NAME MIN MAX ...` as a command, or what is wrong with it (shared with the linter). */
function readSlider(tokens: Token[]): Extract<Command, { cmd: "slider" }> | string {
  const first = tokens[0];
  const raw = first && (first.t === "word" || first.t === "str") ? first.v.trim() : undefined;
  if (!raw) return "slider needs a name first: slider a MIN MAX";
  const name = raw.toLowerCase();
  if (!VAR_NAME.test(name)) return `slider name "${raw}" must be a letter followed by letters, digits or _`;
  if (isReservedName(name)) return `slider name "${raw}" is already x, a constant or a function`;
  const a = new Args(tokens.slice(1));
  const [min, max] = a.nums;
  if (!finite(min, max)) return "slider needs MIN and MAX numbers after its name";
  if (min! >= max!) return "slider MIN must be less than MAX";
  const step = a.num("step");
  return {
    cmd: "slider",
    name,
    label: a.label() ?? raw,
    min: min!,
    max: max!,
    value: a.num("value"),
    step: step !== undefined && step > 0 ? Math.min(step, max! - min!) : undefined,
    play: a.flag("play"),
    color: a.color,
  };
}

/** Why a `slider` line is not accepted, or null when it is (or is not a slider). */
export function sliderProblem(line: string): string | null {
  const tokens = tokenize(line.trim());
  const head = tokens[0];
  if (!head || head.t !== "word" || head.v.toLowerCase() !== "slider") return null;
  const r = readSlider(tokens.slice(1));
  return typeof r === "string" ? r : null;
}

function finite(...ns: (number | undefined)[]): boolean {
  return ns.every((n) => n !== undefined && Number.isFinite(n));
}

/** Target reference for highlight/erase/move/edge: `#id`, falling back to a bare word. */
function refs(a: Args): string[] {
  return a.ids.length > 0 ? a.ids : a.words.filter((w) => !KNOWN_FLAGS.has(w.toLowerCase()));
}

/** Parses one command line. Returns null for blank, comment, unknown or malformed lines. */
export function parseLine(line: string): Command | null {
  try {
    return parseLineUnsafe(line);
  } catch {
    return null;
  }
}

function parseLineUnsafe(raw: string): Command | null {
  const line = raw.trim();
  if (line === "" || line.startsWith("//") || line.startsWith("# ") || line === "#") return null;
  const tokens = tokenize(line);
  const head = tokens[0];
  if (!head || head.t !== "word") return null;
  const name = head.v.toLowerCase();
  const a = new Args(tokens.slice(1));
  const n = a.nums;
  const color = a.color;
  const dashed = a.flag("dashed");
  const fill = a.flag("fill") || a.flag("filled");

  // Own id. For commands whose ids are references (edge, highlight...), see below.
  const ownId = a.ids[0];

  switch (name) {
    case "text": {
      const text = a.text(0, "text");
      if (!finite(n[0], n[1]) || text === undefined) return null;
      return { cmd: "text", x: n[0]!, y: n[1]!, text, size: parseSize(a.opt("size")), align: parseAlign(a.opt("align") ?? a.opt("anchor")), color, id: ownId };
    }
    case "eq":
    case "math":
    case "latex": {
      const tex = a.strs[0] ?? a.opt("tex");
      if (!finite(n[0], n[1]) || tex === undefined) return null;
      return { cmd: "eq", x: n[0]!, y: n[1]!, tex, size: parseSize(a.opt("size")), align: parseAlign(a.opt("align")), color, id: ownId };
    }
    case "line":
    case "arrow": {
      if (!finite(n[0], n[1], n[2], n[3])) return null;
      const [x1, y1, x2, y2] = n as [number, number, number, number];
      if (name === "line") return { cmd: "line", x1, y1, x2, y2, color, dashed, id: ownId };
      return { cmd: "arrow", x1, y1, x2, y2, label: a.label(), color, dashed, both: a.flag("both"), id: ownId };
    }
    case "rect":
    case "box": {
      if (!finite(n[0], n[1], n[2], n[3])) return null;
      let [x, y, w, h] = n as [number, number, number, number];
      if (w < 0) (x += w), (w = -w);
      if (h < 0) (y += h), (h = -h);
      return { cmd: "rect", x, y, w, h, label: a.label(), color, fill, dashed, id: ownId };
    }
    case "circle": {
      if (!finite(n[0], n[1], n[2]) || n[2]! <= 0) return null;
      return { cmd: "circle", cx: n[0]!, cy: n[1]!, r: n[2]!, label: a.label(), color, fill, dashed, id: ownId };
    }
    case "dot": {
      if (!finite(n[0], n[1])) return null;
      return { cmd: "dot", x: n[0]!, y: n[1]!, label: a.label(), color, id: ownId };
    }
    case "path":
    case "polyline":
    case "polygon": {
      const points: [number, number][] = [];
      for (let i = 0; i + 1 < n.length; i += 2) points.push([n[i]!, n[i + 1]!]);
      if (points.length < 2) return null;
      return { cmd: "path", points, color, smooth: a.flag("smooth"), closed: a.flag("closed") || name === "polygon", dashed, fill, id: ownId };
    }
    case "node": {
      const label = a.text(0, "label");
      if (!finite(n[0], n[1]) || label === undefined) return null;
      return { cmd: "node", x: n[0]!, y: n[1]!, label, color, id: ownId };
    }
    case "edge": {
      const r = refs(a);
      if (r.length < 2) return null;
      return {
        cmd: "edge",
        from: r[0]!,
        to: r[1]!,
        label: a.label(),
        color,
        directed: a.flag("directed") || a.flag("arrow"),
        dashed,
        id: a.ids[2],
      };
    }
    case "table": {
      if (!finite(n[0], n[1]) || a.strs.length === 0) return null;
      const rows = a.strs.map((r) => r.split("|").map((c) => unescapeText(c.trim())));
      return { cmd: "table", x: n[0]!, y: n[1]!, rows, color, size: parseSize(a.opt("size") ?? "sm"), id: ownId };
    }
    case "axes": {
      if (!finite(n[0], n[1], n[2], n[3], n[4], n[5], n[6], n[7])) return null;
      const [x, y, w, h, xmin, xmax, ymin, ymax] = n as number[];
      if (w! <= 0 || h! <= 0 || xmax! <= xmin! || ymax! <= ymin!) return null;
      return {
        cmd: "axes",
        x: x!,
        y: y!,
        w: w!,
        h: h!,
        xmin: xmin!,
        xmax: xmax!,
        ymin: ymin!,
        ymax: ymax!,
        xlabel: a.opt("xlabel") === undefined ? undefined : unescapeText(a.opt("xlabel")!),
        ylabel: a.opt("ylabel") === undefined ? undefined : unescapeText(a.opt("ylabel")!),
        grid: a.flag("grid"),
        color,
        id: ownId,
      };
    }
    case "plot":
    case "graph": {
      let expr = a.strs[0] ?? a.opt("expr") ?? a.opt("y") ?? a.opt("f");
      if (expr === undefined) {
        // Unquoted expression: re-join the bare tokens (e.g. `plot x^2 color=blue`).
        const bare = tokens.slice(1).filter((t) => t.t === "word" || t.t === "num");
        expr = bare.map((t) => (t.t === "num" ? t.raw : (t as { v: string }).v)).join(" ");
      }
      if (!expr.trim()) return null;
      return { cmd: "plot", expr, color, from: a.num("from") ?? a.opt("from"), to: a.num("to") ?? a.opt("to"), dashed, id: ownId };
    }
    case "point": {
      // The first two numbers or expressions, in order; a quoted label may follow.
      const coords: (number | string)[] = [];
      let strCoords = 0;
      for (const tok of tokens.slice(1)) {
        if (coords.length === 2) break;
        if (tok.t === "num") coords.push(tok.v);
        else if (tok.t === "str" || (tok.t === "word" && !KNOWN_FLAGS.has(tok.v.toLowerCase()))) {
          const src = tok.v.trim();
          if (!src) return null;
          coords.push(evalConst(src) ?? src);
          if (tok.t === "str") strCoords++;
        }
      }
      const [px, py] = coords;
      if (px === undefined || py === undefined || (typeof px === "number" && !Number.isFinite(px)) || (typeof py === "number" && !Number.isFinite(py))) return null;
      const lbl = a.opt("label") ?? a.strs[strCoords];
      const snap = a.num("snap");
      const on = a.opt("on");
      return {
        cmd: "point",
        px,
        py,
        label: lbl === undefined ? undefined : unescapeText(lbl),
        color,
        drag: a.flag("drag") || a.flag("draggable") || on !== undefined,
        snap: snap !== undefined && snap > 0 ? snap : undefined,
        on,
        id: ownId,
      };
    }
    case "slider": {
      const r = readSlider(tokens.slice(1));
      return typeof r === "string" ? null : r;
    }
    case "goal": {
      const [condition, second] = a.strs;
      const label = a.opt("label") ?? second;
      if (!condition?.trim() || !label?.trim()) return null;
      return { cmd: "goal", condition: condition.trim(), label: unescapeText(label).trim() };
    }
    case "highlight":
    case "erase":
    case "move": {
      const target = refs(a)[0];
      if (target === undefined) return null;
      if (name === "highlight") return { cmd: "highlight", target, color: parseColor(a.opt("color"), "yellow") };
      if (name === "erase") return { cmd: "erase", target };
      if (!finite(n[0], n[1])) return null;
      return { cmd: "move", target, dx: n[0]!, dy: n[1]! };
    }
    case "clear":
      return { cmd: "clear" };
    case "step":
      return { cmd: "step", caption: a.text(0, "caption")?.replace(/\s*\n\s*/g, " ") ?? "" };
    case "wait":
    case "pause": {
      const s = n[0] ?? 1;
      return Number.isFinite(s) ? { cmd: "wait", seconds: Math.max(0, Math.min(s, 15)) } : null;
    }
    default:
      return null;
  }
}

/** Parses a whole board body. Malformed lines are skipped. */
export function parseBoard(source: string): Command[] {
  const out: Command[] = [];
  for (const line of source.split("\n")) {
    const c = parseLine(line);
    if (c) out.push(c);
  }
  return out;
}
