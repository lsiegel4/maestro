import { describe, expect, it } from "vitest";
import { distance, markRequest, parseMark, parseSituations, writeRequest } from "./review-prompt.js";

const card = { id: "c", topic: "Recursion", front: "What stops it?", back: "A base case." };

describe("parseSituations", () => {
  it("reads finished situations while the rest is still arriving", () => {
    const reply = `<situation n="1">\n<text>A queue. What happens, and why?</text>\n<needs>Nobody answers.</needs>\n</situation>\n<situation n="2">\n<text>Half`;
    expect([...parseSituations(reply)]).toEqual([[1, { situation: { text: "A queue. What happens, and why?" }, needs: "Nobody answers." }]]);
  });
  it("keeps code indentation and prefers code to a drawing", () => {
    const reply = `<situation n="3"><text>Why?</text>\n<code>\n  if n < 2:\n    return 1\n</code>\n<board>dot 1 1</board><needs>x</needs></situation>`;
    expect(parseSituations(reply).get(3)!.situation).toEqual({ text: "Why?", code: "  if n < 2:\n    return 1" });
  });
  it("skips one without a question or without what the answer needs", () => {
    expect(parseSituations(`<situation n="1"><text>Q?</text></situation><situation n="2"><needs>x</needs></situation>`).size).toBe(0);
  });
});

describe("parseMark", () => {
  it("reads the mark and the sentence, or nothing if either is missing", () => {
    expect(parseMark("<mark>got</mark>\n<say>You saw it.</say>")).toEqual({ got: true, say: "You saw it." });
    expect(parseMark("<mark> Not </mark><say>Look again?</say>")).toEqual({ got: false, say: "Look again?" });
    expect(parseMark("<mark>maybe</mark><say>x</say>")).toBeNull();
    expect(parseMark("<mark>got</mark>")).toBeNull();
  });
});

describe("requests", () => {
  it("moves further from the lesson as reviews add up, and lists what was used", () => {
    expect([0, 1, 2, 3, 9].map(distance)).toEqual(["near", "further", "further", "far", "far"]);
    const text = writeRequest([{ card, used: [] }, { card, used: ["A queue\nat night"] }]);
    expect(text).toContain("Idea 1\ntopic: Recursion\noriginal question: What stops it?\nthe idea, as the student worked it out: A base case.\ndistance: near\n\nIdea 2");
    expect(text).toContain("distance: further\nused (don't come close to these):\n- A queue at night");
  });
  it("asks for a nudge after the first try and a closing after the second", () => {
    const base = { card, situation: { text: "A queue?" }, needs: "a start" };
    expect(markRequest({ ...base, answers: ["dunno"] })).toMatch(/their answer: """dunno"""\nsay: nudge$/);
    const second = markRequest({ ...base, answers: ["", "nobody starts"], nudge: "Who starts?" });
    expect(second).toContain("their first answer: (they didn't remember)\nyou then asked: Who starts?");
    expect(second).toMatch(/say: closing$/);
  });
});
