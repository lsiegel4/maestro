import { describe, expect, it } from "vitest";
import { answerMatches, gradeCloze, gradeMulti, gradeOrder, normalizeAnswer, seededShuffle } from "./grading";
import type { ClozeQuestion, MultiQuestion, OrderQuestion } from "./parse";

describe("answerMatches", () => {
  it("is case-, whitespace- and punctuation-tolerant", () => {
    expect(answerMatches("  Dense. ", "dense")).toBe(true);
    expect(answerMatches("“less  dense”", "less dense")).toBe(true);
    expect(answerMatches("x=2", "x = 2")).toBe(true);
    expect(answerMatches("The mitochondria", "mitochondria")).toBe(true);
    expect(answerMatches("¿Dónde?", "dónde")).toBe(true);
  });
  it("compares plain numbers by value", () => {
    expect(answerMatches("0.50", ".5")).toBe(true);
    expect(answerMatches("1,000", "1000")).toBe(true);
    expect(answerMatches("-5", "5")).toBe(false);
  });
  it("does not over-normalize", () => {
    expect(answerMatches("a", "an")).toBe(false);
    expect(answerMatches("", "")).toBe(false);
    expect(answerMatches("f(x)", "f(x")).toBe(false);
    expect(normalizeAnswer(".5")).toBe(".5");
  });
});

describe("graders", () => {
  it("grades multi as a set", () => {
    const q: MultiQuestion = { type: "multi", q: "", choices: ["a", "b", "c"], answer: [0, 2] };
    expect(gradeMulti(q, [2, 0])).toBe(true);
    expect(gradeMulti(q, [0])).toBe(false);
    expect(gradeMulti({ ...q, answer: null }, [0])).toBeNull();
  });
  it("grades cloze per blank with alternatives", () => {
    const q: ClozeQuestion = { type: "cloze", q: "", parts: ["", " and ", ""], blanks: [["dense", "compact"], ["4"]] };
    expect(gradeCloze(q, ["Compact", "4.0"])).toEqual({ correct: true, perBlank: [true, true] });
    expect(gradeCloze(q, ["heavy", "4"])).toEqual({ correct: false, perBlank: [false, true] });
    expect(gradeCloze({ ...q, blanks: [["x"], []] }, ["x", "y"]).correct).toBeNull();
  });
  it("grades order by text and counts items in place", () => {
    const q: OrderQuestion = { type: "order", q: "", items: ["a", "b", "c"] };
    expect(gradeOrder(q, [0, 1, 2])).toMatchObject({ correct: true, inPlace: 3 });
    expect(gradeOrder(q, [0, 2, 1])).toMatchObject({ correct: false, inPlace: 1 });
    expect(gradeOrder({ ...q, items: ["x", "x", "y"] }, [1, 0, 2]).correct).toBe(true);
  });
  it("shuffles deterministically and never starts solved", () => {
    expect(seededShuffle(5, 42)).toEqual(seededShuffle(5, 42));
    for (let seed = 0; seed < 200; seed++) {
      const p = seededShuffle(2, seed);
      expect(p).toEqual([1, 0]);
    }
    expect([...seededShuffle(6, 7)].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
