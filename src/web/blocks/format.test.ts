import { describe, expect, it } from "vitest";
import { formatExerciseResult, formatQuizResult, formatWorkedResult, quizDisplay, truncate } from "./format";
import type { Exercise, QuizQuestion, Worked } from "./parse";
import type { RunSummary } from "./runners";

describe("quiz result", () => {
  const qs: QuizQuestion[] = [
    { type: "mcq", q: "Ice floats because it is…", choices: ["heavier", "less dense"], answer: 1 },
    { type: "cloze", q: "Ice is less ___.", parts: ["Ice is less ", "."], blanks: [["dense"]] },
    { type: "short", q: "Why do lakes freeze top-down?", rubric: "density max at 4°C" },
  ];
  it("writes one compact line per question with attempts and confidence", () => {
    const r = formatQuizResult(qs, [
      { attempts: [{ answer: '"heavier"', correct: false, confidence: "sure" }, { answer: '"less dense"', correct: true, confidence: "guess" }] },
      { attempts: [{ answer: '"dense"', correct: true, confidence: "think" }] },
      { attempts: [{ answer: '"because 4C"', correct: null }], text: "Water is densest at 4C,\nso..." },
    ]);
    expect(r.text).toBe(
      [
        "[quiz result] 2 of 2 right; 1 for you to grade (confidence: guess, think, sure)",
        '1. mcq "Ice floats because it is…": "heavier" wrong (sure), then "less dense" right (guess)',
        '2. cloze "Ice is less ___.": "dense" right (think)',
        '3. short "Why do lakes freeze top-down?": student wrote "Water is densest at 4C,\\nso..."; rubric "density max at 4°C"',
      ].join("\n"),
    );
    expect(r.display).toBe("Quiz: 2 of 2 right, 1 answer sent to the tutor");
  });
  it("reports expr answers like other graded types", () => {
    const r = formatQuizResult(
      [{ type: "expr", q: "Expand $2(x+1)$", answers: ["2x+2"] }],
      [{ attempts: [{ answer: '"2x+1"', correct: false, confidence: "think" }, { answer: '"2(x+1)"', correct: true, confidence: "sure" }] }],
    );
    expect(r.text).toBe(
      ['[quiz result] 1 of 1 right (confidence: guess, think, sure)', '1. expr "Expand $2(x+1)$": "2x+1" wrong (think), then "2(x+1)" right (sure)'].join("\n"),
    );
  });
  it("phrases the display plainly", () => {
    expect(quizDisplay({ right: 3, graded: 4, toTutor: 0 })).toBe("Quiz: 3 of 4 right");
    expect(quizDisplay({ right: 0, graded: 0, toTutor: 2 })).toBe("Quiz: 2 answers sent to the tutor");
  });
  it("truncates at word boundaries", () => {
    expect(truncate("one two three four five", 16)).toBe("one two three…");
    expect(truncate("short", 12)).toBe("short");
  });
});

describe("worked result", () => {
  const w: Worked = {
    title: "Two-step equation",
    problem: "Solve $2x + 3 = 11$.",
    steps: [
      { text: "Subtract 3.", math: "2x = 8", fade: null, answers: [], prompt: "" },
      { text: "Divide by 2.", math: "x = 4", fade: "result", answers: ["4"], prompt: "x =" },
      { text: "Subtract 5.", math: "3y = 9", fade: "result", answers: ["9"], prompt: "3y =" },
      { text: "Divide by 3.", math: "y = 3", fade: "result", answers: ["3"], prompt: "y =" },
      { text: "", math: "y = 3", fade: "move", answers: [], prompt: "" },
    ],
  };
  it("says per faded step what the student did", () => {
    const r = formatWorkedResult(w, [
      { tries: [], outcome: null },
      { tries: ["4"], outcome: "right" },
      { tries: ["4", " 9 "], outcome: "right" },
      { tries: ["1", "2"], outcome: "revealed" },
      { tries: [], outcome: "written", words: " divided by 3 " },
    ]);
    expect(r.text).toBe(
      [
        '[worked result] "Two-step equation": 3 of 4 faded steps done by the student',
        'problem: "Solve $2x + 3 = 11$."',
        '2. result "x = 4": "4" right on the first try',
        '3. result "3y = 9": "4" wrong, then "9" right on the second try',
        '4. result "y = 3": "1", "2" wrong, then revealed',
        '5. move to "y = 3": student wrote "divided by 3"',
      ].join("\n"),
    );
    expect(r.display).toBe("Worked example: 3 of 4 steps on my own");
  });
  it("counts later tries and steps not reached", () => {
    const r = formatWorkedResult({ ...w, steps: w.steps.slice(0, 3) }, [
      { tries: [], outcome: null },
      { tries: ["1", "2", "4"], outcome: "right" },
      { tries: [], outcome: null },
    ]);
    expect(r.text.split("\n").slice(2)).toEqual(['2. result "x = 4": "1", "2" wrong, then "4" right on try 3', '3. result "3y = 9": not reached']);
    expect(r.display).toBe("Worked example: 1 of 2 steps on my own");
  });
});

describe("exercise result", () => {
  const ex: Exercise = {
    lang: "python",
    title: "Sum of squares",
    prompt: "",
    starter: "",
    hint: "range",
    tests: [
      { call: "f(3)", expect: 14, hasExpect: true },
      { call: "f(0)", expect: 0, hasExpect: true },
      { call: "f(-1)", expect: 0, hasExpect: true },
    ],
  };
  const run: RunSummary = {
    tests: [{ status: "pass", got: "14" }, { status: "fail", got: "None" }, { status: "error", error: "ValueError: neg (line 2)" }],
    passed: 1,
    output: ["hi"],
    outputTruncated: false,
    timedOut: false,
  };
  it("summarizes tests, hint and code", () => {
    const r = formatExerciseResult(ex, { code: "def f(n):\n    pass\n", hintUsed: true, run });
    expect(r.display).toBe("Exercise: 1 of 3 tests passing");
    expect(r.text).toBe(
      [
        '[exercise result] python "Sum of squares": 1 of 3 tests passing; hint used',
        "passing: f(3)",
        "fail: f(0) returned None, expected 0",
        "error: f(-1) raised ValueError: neg (line 2)",
        'output: "hi"',
        "code:",
        "```python",
        "def f(n):\n    pass",
        "```",
      ].join("\n"),
    );
  });
  it("handles text answers and unrun tests", () => {
    const text = formatExerciseResult({ ...ex, lang: "text", tests: [], hint: "" }, { code: "Le chat dort.", hintUsed: false, run: null });
    expect(text).toEqual({ text: '[exercise result] text "Sum of squares"\nanswer:\nLe chat dort.', display: "Exercise: sent your answer" });
    expect(formatExerciseResult(ex, { code: "x", hintUsed: false, run: null }).display).toBe("Exercise: sent your code, tests not run");
  });
});
