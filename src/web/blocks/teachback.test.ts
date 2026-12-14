import { describe, expect, it } from "vitest";
import { formatTeachBackResult, parseTeachBack, wordCount } from "./teachback";

describe("teachback", () => {
  it("reads JSON with a prompt and hidden points", () => {
    const tb = parseTeachBack('{"prompt":"Sam thinks ice floats because it is light.","points":["density, not weight","water expands as it freezes"]}', { to: "Sam", title: "Why ice floats" });
    expect(tb).toEqual({ to: "Sam", title: "Why ice floats", prompt: "Sam thinks ice floats because it is light.", points: ["density, not weight", "water expands as it freezes"] });
  });

  it("tolerates fences, a plain-text body and a missing name", () => {
    expect(parseTeachBack('```json\n{"prompt":"Why?","rubric":"one point",}\n```', {})).toEqual({ to: "a classmate", title: "", prompt: "Why?", points: ["one point"] });
    expect(parseTeachBack("Explain recursion to Ana.", { to: "Ana" })?.prompt).toBe("Explain recursion to Ana.");
    expect(parseTeachBack('{"points":["x"]}', {})).toBeNull();
    expect(parseTeachBack('{"prompt": "cut off', {})).toBeNull();
  });

  it("formats the result for the tutor with the points to check", () => {
    const tb = { to: "Sam", title: "Why ice floats", prompt: "Sam thinks it is light.", points: ["density"] };
    const r = formatTeachBackResult(tb, "  It is less dense.  ");
    expect(r.display).toBe("Explained it to Sam");
    expect(r.text).toBe('[teachback] The student explained "Why ice floats" to Sam.\nSam\'s side: Sam thinks it is light.\nTheir explanation:\n"""\nIt is less dense.\n"""\nCheck it against:\n- density');
  });

  it("counts words", () => {
    expect(wordCount("  ")).toBe(0);
    expect(wordCount("ice is less dense")).toBe(4);
  });
});
