import { describe, expect, it } from "vitest";
import type { BlockSegment } from "./blocks.js";
import { mergeSkillBlocks, parseSkillLines } from "./skills.js";

const block = (body: string, topic?: string): BlockSegment => ({
  kind: "block",
  tag: "skills",
  attrs: topic ? { topic } : {},
  body,
  closed: true,
  truncated: false,
  index: 0,
});

describe("skill notes", () => {
  it("reads a note in parentheses after the level", () => {
    expect(parseSkillLines("Tracing calls = 2 (loses track of f(n-1) returns)\nBase case: 4/5 ( )\nX = 2 (")).toEqual([
      { name: "Tracing calls", level: 2, note: "loses track of f(n-1) returns" },
      { name: "Base case", level: 4 },
    ]);
  });

  it("a later line replaces the level and clears or replaces the note", () => {
    const map = mergeSkillBlocks([block("A = 1 (old note)\nB = 2 (keeps)"), block("a = 3\nb = 2 (new note)")]);
    expect(map?.skills).toEqual([
      { name: "A", level: 3 },
      { name: "B", level: 2, note: "new note" },
    ]);
  });
});
