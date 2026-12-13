import { describe, expect, it } from "vitest";
import { fixLatexEscapes, parseExercise, parseLooseJson, parseQuiz, repairJson } from "./parse";

describe("parseLooseJson", () => {
  it("parses plain JSON and strips code fences", () => {
    expect(parseLooseJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseLooseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it("repairs common model mistakes", () => {
    expect(parseLooseJson('{"a":[1,2,],}')).toEqual({ a: [1, 2] });
    expect(parseLooseJson('{"s":"line1\nline2"}')).toEqual({ s: "line1\nline2" });
    expect(parseLooseJson('{"x": None, "y": True, "z": False}')).toEqual({ x: null, y: true, z: false });
    expect(parseLooseJson('{type: "mcq", // note\n "q": "Hi"}')).toEqual({ type: "mcq", q: "Hi" });
    expect(parseLooseJson('Here: {"a":1} done')).toEqual({ a: 1 });
    expect(parseLooseJson('{"q":"$\\sqrt{2}$"}')).toEqual({ q: "$\\sqrt{2}$" });
  });
  it("keeps strings intact while repairing", () => {
    expect(repairJson('{"t":"None, True, a: b"}')).toBe('{"t":"None, True, a: b"}');
  });
  it("returns undefined for hopeless input", () => {
    expect(parseLooseJson("not json")).toBeUndefined();
    expect(parseLooseJson("")).toBeUndefined();
  });
});

describe("fixLatexEscapes", () => {
  it("restores single-backslash LaTeX inside math", () => {
    expect(fixLatexEscapes("$\frac{1}{2}$")).toBe("$\\frac{1}{2}$");
    expect(fixLatexEscapes("$a \times b$")).toBe("$a \\times b$");
    expect(fixLatexEscapes("$x \neq y$")).toBe("$x \\neq y$");
  });
  it("leaves real newlines and prices alone", () => {
    expect(fixLatexEscapes("Costs $5\nthen $6")).toBe("Costs $5\nthen $6");
    expect(fixLatexEscapes("a\nb")).toBe("a\nb");
  });
});

describe("parseQuiz", () => {
  const doc = `{"questions":[
    {"type":"mcq","q":"Ice floats because it is…","choices":["heavier","less dense","colder"],"answer":1,"explain":"Density."},
    {"type":"multi","q":"Which are true?","choices":["A","B","C"],"answer":[0,2]},
    {"type":"cloze","q":"Ice is less ___ than liquid water.","answers":[["dense"]]},
    {"type":"order","q":"Order the steps","items":["cooling","bonds lock","lattice forms"]},
    {"type":"short","q":"Explain why lakes freeze top-down.","rubric":"density max at 4°C"}
  ]}`;
  it("reads the documented shapes", () => {
    const quiz = parseQuiz(doc)!;
    expect(quiz.questions.map((q) => q.type)).toEqual(["mcq", "multi", "cloze", "order", "short"]);
    expect(quiz.questions[0]).toMatchObject({ answer: 1, explain: "Density." });
    expect(quiz.questions[1]).toMatchObject({ answer: [0, 2] });
    expect(quiz.questions[2]).toMatchObject({ parts: ["Ice is less ", " than liquid water."], blanks: [["dense"]] });
    expect(quiz.questions[4]).toMatchObject({ rubric: "density max at 4°C" });
  });
  it("resolves answers given as text, letter, numeric string, 1-based index or flags", () => {
    const one = (q: object) => parseQuiz(JSON.stringify({ questions: [q] }))!.questions[0]!;
    const choices = ["heavier", "less dense", "colder"];
    expect(one({ type: "mcq", q: "Q", choices, answer: "Less dense" })).toMatchObject({ answer: 1 });
    expect(one({ type: "mcq", q: "Q", choices, answer: "B" })).toMatchObject({ answer: 1 });
    expect(one({ type: "mcq", q: "Q", choices, answer: "2" })).toMatchObject({ answer: 2 });
    expect(one({ type: "multi", q: "Q", choices, answer: [1, 3] })).toMatchObject({ answer: [0, 2] });
    expect(one({ q: "Q", options: [{ text: "a" }, { text: "b", correct: true }] })).toMatchObject({ type: "mcq", answer: 1 });
    expect(one({ type: "mcq", q: "Q", choices, answer: "nope" })).toMatchObject({ answer: null });
    expect(one({ type: "mcq", q: "Q", choices: ["A) x", "B) y"], answer: 0 })).toMatchObject({ choices: ["x", "y"] });
  });
  it("infers types and tolerates aliases", () => {
    const quiz = parseQuiz('[{"question":"Pick","options":["a","b"],"answer":[0,1]},{"q":"Water is ___.","answer":"wet"},{"q":"Sort","steps":["1","2"]},{"q":"Why?"}, "Bare question?"]')!;
    expect(quiz.questions.map((q) => q.type)).toEqual(["multi", "cloze", "order", "short", "short"]);
  });
  it("handles cloze answer shapes", () => {
    const cloze = (q: object) => parseQuiz(JSON.stringify(q))!.questions[0] as { blanks: string[][]; parts: string[] };
    expect(cloze({ type: "cloze", q: "a ___ b", answers: ["x", "y"] }).blanks).toEqual([["x", "y"]]);
    expect(cloze({ type: "cloze", q: "a ___ b ___", answers: ["x", "y"] }).blanks).toEqual([["x"], ["y"]]);
    expect(cloze({ type: "cloze", q: "H{{2|two}}O is ___", answers: undefined }).blanks.length).toBe(2);
    expect(cloze({ type: "cloze", q: "Capital of France?", answers: ["Paris"] }).parts.length).toBe(2);
  });
  it("applies an order permutation when items are listed shuffled", () => {
    const q = parseQuiz('{"q":"Sort","type":"order","items":["c","a","b"],"answer":[1,2,0]}')!.questions[0];
    expect(q).toMatchObject({ items: ["a", "b", "c"] });
  });
  it("salvages complete questions from a truncated or broken body", () => {
    const cut = '{"questions":[{"type":"mcq","q":"One","choices":["a","b"],"answer":0},{"type":"short","q":"Two"},{"type":"mcq","q":"Thr';
    expect(parseQuiz(cut)!.questions.map((q) => q.q)).toEqual(["One", "Two"]);
  });
  it("returns null when nothing is usable", () => {
    expect(parseQuiz("{oops")).toBeNull();
    expect(parseQuiz('{"questions":[]}')).toBeNull();
  });
});

describe("parseExercise", () => {
  it("reads the documented shape with attrs", () => {
    const ex = parseExercise('{"prompt":"Write f","starter":"def f(n):\\n    pass\\n","tests":[{"call":"f(3)","expect":14}],"hint":"range"}', { lang: "python", title: "Sum" })!;
    expect(ex).toMatchObject({ lang: "python", title: "Sum", tests: [{ call: "f(3)", expect: 14, hasExpect: true }], hint: "range" });
  });
  it("tolerates aliases, string tests and missing expect", () => {
    const ex = parseExercise('{"task":"Do it","code":"function f(){}","tests":["f() === undefined",{"input":"f(1)","expected":[1]},{"call":"f(2)"}]}')!;
    expect(ex.lang).toBe("js");
    expect(ex.prompt).toBe("Do it");
    expect(ex.tests).toEqual([
      { call: "f() === undefined", expect: true, hasExpect: true },
      { call: "f(1)", expect: [1], hasExpect: true },
      { call: "f(2)", expect: undefined, hasExpect: false },
    ]);
  });
  it("takes plain prose as a text prompt and rejects broken JSON", () => {
    expect(parseExercise("Translate: the cat sleeps.", { lang: "text" })).toMatchObject({ lang: "text", prompt: "Translate: the cat sleeps." });
    expect(parseExercise('{"prompt": "x", "tests": [', { lang: "js" })).toBeNull();
  });
});
