import { describe, expect, it } from "vitest";
import { backspaceEdit, indentEdit, newlineEdit, outdentEdit, type EditorState, type TextEdit } from "./editor";

const apply = (s: EditorState, e: TextEdit) => ({ value: s.value.slice(0, e.from) + e.insert + s.value.slice(e.to), start: e.selStart, end: e.selEnd });
/** "|" marks the caret, "[...]" a selection. */
function st(src: string): EditorState {
  if (src.includes("[")) {
    const start = src.indexOf("[");
    const end = src.indexOf("]") - 1;
    return { value: src.replace("[", "").replace("]", ""), start, end };
  }
  const i = src.indexOf("|");
  return { value: src.replace("|", ""), start: i, end: i };
}

describe("editor edits", () => {
  it("soft-tabs to the next stop", () => {
    expect(apply(st("a|"), indentEdit(st("a|"), "  "))).toEqual({ value: "a ", start: 2, end: 2 });
    expect(apply(st("|x"), indentEdit(st("|x"), "    ")).value).toBe("    x");
  });
  it("indents and outdents selected lines", () => {
    const s = st("[a\nb]\n\nc");
    const r = apply(s, indentEdit(s, "  "));
    expect(r.value).toBe("  a\n  b\n\nc");
    expect(r.value.slice(r.start, r.end)).toBe("  a\n  b");
    const back = apply(r, outdentEdit(r, "  "));
    expect(back.value).toBe("a\nb\n\nc");
  });
  it("outdents the caret line", () => {
    const s = st("    re|turn x");
    const r = apply(s, outdentEdit(s, "    "));
    expect(r).toEqual({ value: "return x", start: 2, end: 2 });
  });
  it("keeps indentation on Enter and indents after openers", () => {
    expect(apply(st("  x = 1|"), newlineEdit(st("  x = 1|"), "  ", "js")).value).toBe("  x = 1\n  ");
    expect(apply(st("def f():|"), newlineEdit(st("def f():|"), "    ", "python")).value).toBe("def f():\n    ");
    const pair = st("if (a) {|}");
    expect(apply(pair, newlineEdit(pair, "  ", "js"))).toEqual({ value: "if (a) {\n  \n}", start: 11, end: 11 });
    expect(apply(st("    return 1|"), newlineEdit(st("    return 1|"), "    ", "python")).value).toBe("    return 1\n");
  });
  it("backspaces whole indent stops in leading space only", () => {
    expect(apply(st("    |x"), backspaceEdit(st("    |x"), "    ")!).value).toBe("x");
    expect(apply(st("      |"), backspaceEdit(st("      |"), "    ")!).value).toBe("    ");
    expect(backspaceEdit(st("a  |"), "  ")).toBeNull();
  });
});
