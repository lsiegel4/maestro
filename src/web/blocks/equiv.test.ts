import { describe, expect, it } from "vitest";
import { exprEquivalent, gradeExpr, inferVars, mathAnswerMatches, stripLhs, texToPlain } from "./equiv";
import type { ExprQuestion } from "./parse";

const ok = (given: string, accepted: string | string[], vars?: string[]) => mathAnswerMatches(given, Array.isArray(accepted) ? accepted : [accepted], vars);

describe("mathAnswerMatches", () => {
  it("accepts plain matches the way cloze does", () => {
    expect(ok(" 4. ", "4")).toBe(true);
    expect(ok("Paris", "paris")).toBe(true);
    expect(ok("x=4", "x = 4")).toBe(true);
  });
  it("compares numbers by value", () => {
    expect(ok("0.5", "1/2")).toBe(true);
    expect(ok("1/2", ".5")).toBe(true);
    expect(ok("8/2", "4")).toBe(true);
    expect(ok("0.1 + 0.2", "0.3")).toBe(true);
    expect(ok("sqrt(2)/2", "1/sqrt(2)")).toBe(true);
    expect(ok("2^10", "1024")).toBe(true);
    expect(ok("4.01", "4")).toBe(false);
    expect(ok("-4", "4")).toBe(false);
  });
  it("accepts equivalent expressions", () => {
    expect(ok("2(x+1)", "2x+2")).toBe(true);
    expect(ok("2x + 2", "2(x+1)")).toBe(true);
    expect(ok("(x-1)(x+1)", "x^2 - 1")).toBe(true);
    expect(ok("x*x", "x²")).toBe(true);
    expect(ok("(a+b)^2", "a^2 + 2ab + b^2")).toBe(true);
    expect(ok("sin(x)^2", "1 - cos(x)^2")).toBe(true);
    expect(ok("e^(2x)", "exp(x)^2")).toBe(true);
  });
  it("rejects expressions that differ", () => {
    expect(ok("2x+1", "2x+2")).toBe(false);
    expect(ok("x^2 + 1", "(x+1)^2")).toBe(false);
    expect(ok("|x|", "x")).toBe(false);
    expect(ok("x", "4")).toBe(false);
    expect(ok("2y+2", "2x+2")).toBe(false);
  });
  it("strips a leading x = or y = from what the student typed, and from the key", () => {
    expect(ok("x = 4", "4")).toBe(true);
    expect(ok("y=2x+2", "2(x+1)")).toBe(true);
    expect(ok("4", "x = 4")).toBe(true);
    expect(ok("f(x) = x^2", "x*x")).toBe(true);
  });
  it("reads TeX in the key", () => {
    expect(ok("3/2", "\\frac{3}{2}")).toBe(true);
    expect(ok("1.5", "$\\dfrac{3}{2}$")).toBe(true);
    expect(ok("sqrt(2)/2", "\\frac{\\sqrt{2}}{2}")).toBe(true);
    expect(ok("6x", "2 \\cdot 3x")).toBe(true);
    expect(ok("x^10", "x^{10}")).toBe(true);
  });
  it("uses the given variables, and only those", () => {
    expect(ok("2t+2", "2(t+1)", ["t"])).toBe(true);
    expect(ok("x", "4", ["x"])).toBe(false);
    expect(ok("e + 1", "1 + e", ["E"])).toBe(true);
  });
  it("tries every accepted answer and never throws on junk", () => {
    expect(ok("x = -2", ["2", "-2"])).toBe(true);
    for (const junk of ["", "   ", "(((", "x +", "hello", "alert(1)", "1,2", "=", "x ="]) {
      expect(ok(junk, "2x+2")).toBe(false);
    }
    expect(ok("anything", [])).toBe(false);
  });
});

describe("exprEquivalent", () => {
  it("skips points outside a domain but needs some valid ones", () => {
    expect(exprEquivalent("sqrt(x)^2", "x", ["x"])).toBe(true);
    expect(exprEquivalent("ln(x^2)", "2ln(x)", ["x"])).toBe(true);
    expect(exprEquivalent("sqrt(x)", "sqrt(-x)", ["x"])).toBe(false);
    expect(exprEquivalent("1/0", "1/0", [])).toBe(false);
  });
  it("is deterministic", () => {
    const runs = Array.from({ length: 5 }, () => exprEquivalent("x^3 - x", "x(x-1)(x+1)", ["x"]));
    expect(runs).toEqual([true, true, true, true, true]);
  });
  it("returns false when either side does not compile", () => {
    expect(exprEquivalent("x +", "x", ["x"])).toBe(false);
    expect(exprEquivalent("x + y", "x + y", ["x"])).toBe(false);
  });
});

describe("helpers", () => {
  it("infers variables from letters outside function names, leaving e as Euler's number", () => {
    expect(inferVars("2x + 2")).toEqual(["x"]);
    expect(inferVars("a x^2 + b sin(x) + pi")).toEqual(["a", "b", "x"]);
    expect(inferVars("e^(2t)")).toEqual(["t"]);
    expect(inferVars("\\frac{\\sqrt{y}}{2}")).toEqual(["y"]);
    expect(inferVars("42")).toEqual([]);
  });
  it("strips only a simple left-hand side", () => {
    expect(stripLhs("x = 4")).toBe("4");
    expect(stripLhs("f(x)= 2x")).toBe("2x");
    expect(stripLhs("2x = 8")).toBe("2x = 8");
    expect(stripLhs("x == 4")).toBe("x == 4");
  });
  it("turns TeX into plain syntax", () => {
    expect(texToPlain("$\\frac{a}{b+1}$")).toBe("((a)/(b+1))");
    expect(texToPlain("\\left( x \\right)^2")).toBe("( x )^2");
    expect(texToPlain("2\\times 3\\pi")).toBe("2* 3pi");
    expect(texToPlain("\\frac{1}")).toBe("frac{1}");
  });
});

describe("gradeExpr", () => {
  const q: ExprQuestion = { type: "expr", q: "Expand $2(x+1)$", answers: ["2x+2"] };
  it("grades with the equivalence checker, or leaves it to the tutor without a key", () => {
    expect(gradeExpr(q, "2 + 2x")).toBe(true);
    expect(gradeExpr(q, "2x+1")).toBe(false);
    expect(gradeExpr({ ...q, answers: [] }, "2x+2")).toBeNull();
  });
});
