import { describe, expect, it } from "vitest";
import { suggestSettings, type Settings } from "./suggest";

const fast: Settings = { model: "sonnet", effort: "off" };

describe("suggestSettings", () => {
  it("returns null for short or empty text", () => {
    expect(suggestSettings("", fast)).toBeNull();
    expect(suggestSettings("  hi ", fast)).toBeNull();
  });

  it("suggests Careful thinking for proofs, multi-step math, debugging and algorithms", () => {
    for (const text of [
      "Prove that the square root of 2 is irrational",
      "Help me with this integral step by step",
      "Solve a system of equations",
      "I need to debug my React app",
      "My code is not working and I get a traceback",
      "How does dynamic programming work?",
      "Explain big-O of merge sort",
    ]) {
      const s = suggestSettings(text, fast);
      expect(s, text).toMatchObject({ model: "sonnet", effort: "medium", kind: "deep" });
    }
    expect(suggestSettings("Derive the quadratic formula", fast)?.reason).toBe("Proofs go better with Careful thinking.");
    expect(suggestSettings("derivatives and the chain rule", fast)?.reason).toBe(
      "Multi-step math goes better with Careful thinking.",
    );
  });

  it("does not nag when the current settings already think carefully", () => {
    expect(suggestSettings("prove it by induction", { model: "sonnet", effort: "medium" })).toBeNull();
    expect(suggestSettings("prove it by induction", { model: "opus", effort: "high" })).toBeNull();
  });

  it("keeps Opus when suggesting more thinking, but moves off Haiku", () => {
    expect(suggestSettings("prove it by induction", { model: "opus", effort: "off" })).toMatchObject({
      model: "opus",
      effort: "medium",
    });
    expect(suggestSettings("prove it by induction", { model: "haiku", effort: "high" })).toMatchObject({
      model: "sonnet",
      effort: "medium",
    });
  });

  it("suggests Haiku + Instant for drills and vocab", () => {
    for (const text of ["Make flashcards for French food words", "Spanish vocab drill", "quiz me on capitals", "verb conjugations"]) {
      expect(suggestSettings(text, fast), text).toMatchObject({ model: "haiku", effort: "off", kind: "drill" });
    }
    expect(suggestSettings("quiz me on capitals", { model: "haiku", effort: "off" })).toBeNull();
  });

  it("prefers the deep rule when both match", () => {
    expect(suggestSettings("drill me on proofs by induction", fast)?.kind).toBe("deep");
  });

  it("defaults to Sonnet + Instant for everyday topics", () => {
    expect(suggestSettings("Why does ice float?", fast)).toBeNull();
    expect(suggestSettings("What caused World War I", { model: "opus", effort: "high" })).toMatchObject({
      model: "sonnet",
      effort: "off",
      kind: "default",
    });
    expect(suggestSettings("Spanish preterite vs. imperfect", { model: "haiku", effort: "off" })).toMatchObject({
      model: "sonnet",
      kind: "default",
    });
    // Too short to judge a general topic.
    expect(suggestSettings("ok sure", { model: "opus", effort: "high" })).toBeNull();
  });

  it("does not treat the example topics as special", () => {
    for (const text of ["Why does ice float?", "How recursion works", "What caused World War I", "Spanish preterite vs. imperfect"]) {
      expect(suggestSettings(text, fast), text).toBeNull();
    }
  });
});
