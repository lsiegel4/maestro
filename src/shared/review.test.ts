import { describe, expect, it } from "vitest";
import { parseRememberCards } from "./review";

describe("parseRememberCards", () => {
  it("pairs Q and A lines and joins continuation lines", () => {
    expect(parseRememberCards("Q: Why does ice float?\nA: It is less dense\nthan liquid water.\n\nq) What sets density?\na. Mass per volume")).toEqual([
      { front: "Why does ice float?", back: "It is less dense than liquid water." },
      { front: "What sets density?", back: "Mass per volume" },
    ]);
  });
  it("drops questions without answers and stray answers", () => {
    expect(parseRememberCards("A: orphan\nQ: no answer\nQ: ok?\nA: yes")).toEqual([{ front: "ok?", back: "yes" }]);
    expect(parseRememberCards("just text")).toEqual([]);
  });
});
