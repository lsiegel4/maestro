import { describe, expect, it } from "vitest";
import { parseSegments } from "./blocks";
import { formatAnswers, parseMarks, selectVerdicts } from "./mastery";
import type { ChatMessage } from "./protocol";

let n = 0;
const tutor = (text: string): ChatMessage => ({ id: `t${++n}`, sessionId: "s", role: "tutor", text, status: "done", createdAt: n });
const verdict = (...lines: string[]) => tutor(`<verdict topic="Quadratics">\n${lines.join("\n")}\n</verdict>`);
const answers = (count: number, retry = false, answer = "because"): ChatMessage => ({
  id: `u${++n}`,
  sessionId: "s",
  role: "user",
  text: formatAnswers("Quadratics", Array.from({ length: count }, (_, i) => ({ skill: `S${i + 1}`, q: "Why?", rubric: "r", answer })), retry),
  meta: { kind: "mastery-result" },
  status: "done",
  createdAt: n,
});
const mastered = (...ms: ChatMessage[]) => selectVerdicts(ms, (m) => parseSegments(m.text, true)).map((v) => v.mastered);

describe("parseMarks", () => {
  it("reads marks with their notes and skips other lines", () => {
    expect(parseMarks("Factoring = pass (solved one)\n- Roots: MISS (look at Sam's last step)\nthe end\nGraphs = passed")).toEqual([
      { skill: "Factoring", pass: true, note: "solved one" },
      { skill: "Roots", pass: false, note: "look at Sam's last step" },
      { skill: "Graphs", pass: true },
    ]);
  });
});

describe("selectVerdicts", () => {
  it("masters a topic when every question passes", () => {
    expect(mastered(answers(3), verdict("A = pass", "B = pass", "C = pass"))).toEqual([true]);
    expect(mastered(answers(3), verdict("A = pass", "B = miss", "C = pass"))).toEqual([false]);
  });
  it("needs submitted answers and a mark for each skill", () => {
    expect(mastered(verdict("A = pass"))).toEqual([false]);
    expect(mastered(answers(3), verdict("A = pass", "B = pass"))).toEqual([false]);
    expect(mastered(answers(2), verdict("A = miss", "B = pass"), verdict("A = pass", "B = pass"))).toEqual([false, false]);
  });
  it("finishes on a recheck of just the missed parts", () => {
    const first = [answers(4), verdict("A = pass", "B = miss", "C = miss", "D = pass")];
    expect(mastered(...first, answers(2), verdict("B = pass", "C = pass"))).toEqual([false, true]);
    expect(mastered(...first, answers(1), verdict("B = pass"))).toEqual([false, false]);
  });
  it("marks a second try together with its check", () => {
    expect(mastered(answers(3), tutor("One more."), answers(1, true), verdict("A = pass"))).toEqual([false]);
    expect(mastered(answers(3), tutor("One more."), answers(1, true), verdict("A = pass", "B = pass", "C = pass"))).toEqual([true]);
  });
  it("takes one mark for two questions on the same skill", () => {
    const two = answers(2);
    two.text = two.text.replace("2. S2", "2. s1");
    expect(mastered(two, verdict("S1 = pass"))).toEqual([true]);
  });
  it("isn't thrown off by numbered lines in an answer", () => {
    expect(mastered(answers(1, false, "two steps:\n1. add\n2. divide"), verdict("A = pass"))).toEqual([true]);
  });
});
