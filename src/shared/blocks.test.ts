import { describe, expect, it } from "vitest";
import { parseSegments, plainText } from "./blocks";

describe("parseSegments", () => {
  it("splits text and a closed block", () => {
    const segs = parseSegments('Look:\n<board title="Forces">\nrect 1 2 3 4\n</board>\nWhat do you see?', true);
    expect(segs).toEqual([
      { kind: "text", text: "Look:" },
      { kind: "block", tag: "board", attrs: { title: "Forces" }, body: "rect 1 2 3 4", closed: true, truncated: false, index: 0 },
      { kind: "text", text: "What do you see?" },
    ]);
  });

  it("withholds a partial block line while streaming", () => {
    const segs = parseSegments("<board>\nrect 1 2 3 4\narrow 1 2", false);
    expect(segs).toEqual([{ kind: "block", tag: "board", attrs: {}, body: "rect 1 2 3 4", closed: false, truncated: false, index: 0 }]);
  });

  it("holds back a partial opening tag so it never flashes as text", () => {
    expect(parseSegments("Hi\n<boa", false)).toEqual([{ kind: "text", text: "Hi" }]);
    expect(parseSegments('Hi\n<board title="x', false)).toEqual([{ kind: "text", text: "Hi" }]);
  });

  it("streams a normal partial text line", () => {
    expect(parseSegments("Hello wor", false)).toEqual([{ kind: "text", text: "Hello wor" }]);
    expect(parseSegments("a < b and", false)).toEqual([{ kind: "text", text: "a < b and" }]);
  });

  it("marks an unclosed block truncated when the stream ends", () => {
    const segs = parseSegments("<quiz>\n{\"questions\":[", true);
    expect(segs[0]).toMatchObject({ kind: "block", tag: "quiz", closed: true, truncated: true });
  });

  it("treats unknown tags as text and parses bare flags", () => {
    const segs = parseSegments("<foo>\nbar\n</foo>\n<board extend>\n</board>", true);
    expect(segs[0]).toEqual({ kind: "text", text: "<foo>\nbar\n</foo>" });
    expect(segs[1]).toMatchObject({ tag: "board", attrs: { extend: true } });
  });

  it("numbers blocks in order", () => {
    const segs = parseSegments("<choices>\na\n</choices>\n<skills>\nX = 1\n</skills>", true);
    expect(segs.map((s) => (s.kind === "block" ? s.index : -1))).toEqual([0, 1]);
  });

  it("plainText drops blocks", () => {
    expect(plainText("One.\n<choices>\na\n</choices>\nTwo?")).toBe("One.\n\nTwo?");
  });
});
