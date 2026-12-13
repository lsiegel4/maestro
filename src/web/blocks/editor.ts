// Pure editing operations for the code textarea: indent, outdent, newline with
// auto-indent, and soft-tab backspace. Each returns one replacement plus the new
// selection, so the component can apply it with execCommand and keep native undo.

export interface EditorState {
  value: string;
  start: number;
  end: number;
}

export interface TextEdit {
  /** Replace value[from, to) with `insert`, then select [selStart, selEnd). */
  from: number;
  to: number;
  insert: string;
  selStart: number;
  selEnd: number;
}

export const indentUnit = (lang: "js" | "python") => (lang === "python" ? "    " : "  ");

const lineStart = (v: string, pos: number) => v.lastIndexOf("\n", pos - 1) + 1;
const lineEnd = (v: string, pos: number) => {
  const i = v.indexOf("\n", pos);
  return i < 0 ? v.length : i;
};

/** Whole lines touched by the selection. A selection ending at column 0 excludes that line. */
function touched(s: EditorState): { from: number; to: number; starts: number[] } {
  const from = lineStart(s.value, s.start);
  const endPos = s.end > s.start && s.value[s.end - 1] === "\n" ? s.end - 1 : s.end;
  const to = lineEnd(s.value, endPos);
  const starts = [from];
  for (let i = s.value.indexOf("\n", from); i >= 0 && i < to; i = s.value.indexOf("\n", i + 1)) starts.push(i + 1);
  return { from, to, starts };
}

export function indentEdit(s: EditorState, unit: string): TextEdit {
  if (s.start === s.end) {
    // Soft tab to the next indent stop.
    const col = s.start - lineStart(s.value, s.start);
    const pad = " ".repeat(unit.length - (col % unit.length));
    const at = s.start + pad.length;
    return { from: s.start, to: s.end, insert: pad, selStart: at, selEnd: at };
  }
  // Any selection indents the whole lines it touches (and keeps them selected).
  const { from, to, starts } = touched(s);
  const lines = s.value.slice(from, to).split("\n");
  const insert = lines.map((l) => (l.length ? unit + l : l)).join("\n");
  const shift = (p: number) => p + starts.filter((ls, i) => ls < p && lines[i]!.length > 0).length * unit.length;
  return { from, to, insert, selStart: shift(s.start), selEnd: shift(s.end) };
}

export function outdentEdit(s: EditorState, unit: string): TextEdit {
  const { from, to, starts } = touched(s);
  const lines = s.value.slice(from, to).split("\n");
  const removed = lines.map((l) => {
    if (l.startsWith("\t")) return 1;
    const m = /^ */.exec(l)![0].length;
    return Math.min(m, unit.length);
  });
  const insert = lines.map((l, i) => l.slice(removed[i])).join("\n");
  const shift = (p: number) => p - starts.reduce((acc, ls, i) => acc + Math.min(removed[i]!, Math.max(0, p - ls)), 0);
  return { from, to, insert, selStart: shift(s.start), selEnd: shift(s.end) };
}

const OPENERS: Record<string, string> = { "{": "}", "[": "]", "(": ")" };

export function newlineEdit(s: EditorState, unit: string, lang: "js" | "python"): TextEdit {
  const ls = lineStart(s.value, s.start);
  const line = s.value.slice(ls, s.start);
  let indent = /^[ \t]*/.exec(line)![0];
  const before = line.replace(/\s+$/, "");
  const codeBefore = lang === "python" ? before.replace(/\s*#.*$/, "") : before.replace(/\s*\/\/.*$/, "");
  const last = codeBefore.slice(-1);
  const next = s.value.slice(s.end, lineEnd(s.value, s.end)).trimStart()[0];

  if (last in OPENERS && next === OPENERS[last]) {
    // Between a pair: open an indented line and put the closer on its own line.
    const head = "\n" + indent + unit;
    const insert = head + "\n" + indent;
    const at = s.start + head.length;
    return { from: s.start, to: s.end, insert, selStart: at, selEnd: at };
  }
  if (last in OPENERS || (lang === "python" && last === ":")) indent += unit;
  else if (lang === "python" && /^\s*(return|pass|break|continue|raise)\b/.test(before) && indent.length >= unit.length) {
    indent = indent.slice(unit.length);
  }
  const insert = "\n" + indent;
  const at = s.start + insert.length;
  return { from: s.start, to: s.end, insert, selStart: at, selEnd: at };
}

/** Backspace inside leading spaces deletes back to the previous indent stop. */
export function backspaceEdit(s: EditorState, unit: string): TextEdit | null {
  if (s.start !== s.end) return null;
  const before = s.value.slice(lineStart(s.value, s.start), s.start);
  if (!before.length || /[^ ]/.test(before)) return null;
  const n = before.length % unit.length || unit.length;
  const at = s.start - n;
  return { from: at, to: s.start, insert: "", selStart: at, selEnd: at };
}
