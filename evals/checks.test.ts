import { describe, expect, it } from "vitest";
import { analyzeTurn, scoreConversation, type TurnRecord } from "./checks";

describe("analyzeTurn", () => {
  it("counts tools, visuals and prose", () => {
    const a = analyzeTurn('Look at this.\n<board title="x">\nrect 380 260 240 110 label="block"\n</board>\nWhat pushes up on the block?');
    expect(a.blocks).toEqual(["board"]);
    expect(a.usesTool && a.visual).toBe(true);
    expect(a.questions).toBe(1);
    expect(a.endsWithPrompt).toBe(true);
    expect(a.filler).toBeNull();
  });

  it("flags filler openers, extra questions and a missing prompt", () => {
    const a = analyzeTurn("Great question! Is it A? Or B? Think about it.");
    expect(a.filler?.toLowerCase()).toBe("great");
    expect(a.questions).toBe(2);
    expect(a.endsWithPrompt).toBe(false);
  });

  it("treats a trailing interactive block as the prompt", () => {
    const a = analyzeTurn("Pick one.\n<choices>\nyes\nno\n</choices>");
    expect(a.endsWithPrompt).toBe(true);
    expect(a.blockErrors).toEqual([]);
  });

  it("reports broken blocks", () => {
    expect(analyzeTurn("<quiz>\n{not json at all\n</quiz>").blockErrors[0]).toMatch(/quiz/);
    expect(analyzeTurn("<choices>\nonly one\n</choices>").blockErrors[0]).toMatch(/choices/);
    expect(analyzeTurn("<skills>\nTracing = 2 (loses track of returns)\nnot a skill\n</skills>").blockErrors).toEqual(["skills: 1 malformed lines"]);
  });
});

describe("scoreConversation", () => {
  it("summarizes turns", () => {
    const t = (index: number, text: string, ttftMs: number): TurnRecord => ({ ...analyzeTurn(text), index, text, ttftMs });
    const s = scoreConversation([t(1, "Why?", 500), t(2, "<choices>\na\nb\n</choices>", 700), t(3, '<board>\ntext 500 300 "hi"\n</board>\nAnd?', 900)]);
    expect(s.toolRate).toBeCloseTo(2 / 3);
    expect(s.firstToolTurn).toBe(2);
    expect(s.firstVisualTurn).toBe(3);
    expect(s.medianTtftMs).toBe(700);
  });
});
