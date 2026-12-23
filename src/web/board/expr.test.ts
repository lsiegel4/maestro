import { describe, expect, it } from "vitest";
import { compileExpr, compileExprIn, evalConst, exprVars, unknownNames, compileCondition } from "./expr";

const at = (src: string, x: number) => compileExpr(src)!(x);

describe("compileExpr", () => {
  it("handles precedence, power and unary minus", () => {
    expect(at("1 + 2 * 3", 0)).toBe(7);
    expect(at("2^3^2", 0)).toBe(512);
    expect(at("-x^2", 3)).toBe(-9);
    expect(at("2^-1", 0)).toBe(0.5);
    expect(at("(1 + x) / 2", 3)).toBe(2);
    expect(at("x - -1", 1)).toBe(2);
  });

  it("supports implicit multiplication", () => {
    expect(at("2x", 3)).toBe(6);
    expect(at("2(x+1)", 3)).toBe(8);
    expect(at("(x+1)(x-1)", 3)).toBe(8);
    expect(at("2x^2", 3)).toBe(18);
    expect(at("2pi x", 1)).toBeCloseTo(2 * Math.PI);
    expect(at("x sin(x)", Math.PI / 2)).toBeCloseTo(Math.PI / 2);
  });

  it("supports functions and constants", () => {
    expect(at("sin(pi/2)", 0)).toBeCloseTo(1);
    expect(at("cos x", 0)).toBe(1);
    expect(at("sin 2x", Math.PI / 4)).toBeCloseTo(1);
    expect(at("sin(x)^2 + cos(x)^2", 1.234)).toBeCloseTo(1);
    expect(at("exp(1)", 0)).toBeCloseTo(Math.E);
    expect(at("e^x", 1)).toBeCloseTo(Math.E);
    expect(at("ln(e)", 0)).toBeCloseTo(1);
    expect(at("log(1000)", 0)).toBeCloseTo(3);
    expect(at("sqrt(16) + abs(-2) + floor(2.7)", 0)).toBe(8);
    expect(at("asin(1) + acos(1) + atan(0)", 0)).toBeCloseTo(Math.PI / 2);
    expect(at("|x - 3|", 1)).toBe(2);
    expect(at("tan(x)", 0)).toBe(0);
  });

  it("accepts y = and unicode forms", () => {
    expect(at("y = 3x", 2)).toBe(6);
    expect(at("f(x) = x**2", 3)).toBe(9);
    expect(at("2π", 0)).toBeCloseTo(2 * Math.PI);
    expect(at("x² − 1", 3)).toBe(8);
  });

  it("rejects bad input without throwing", () => {
    for (const bad of ["", "x +", "foo(x)", "2 ** ", "(x", "x)", "alert(1)", "x; 1", "constructor"]) {
      expect(compileExpr(bad)).toBeNull();
    }
  });
});

describe("evalConst", () => {
  it("evaluates constants and refuses x", () => {
    expect(evalConst("-pi/2")).toBeCloseTo(-Math.PI / 2);
    expect(evalConst("3/4")).toBe(0.75);
    expect(evalConst("x")).toBeNull();
    expect(evalConst("dashed")).toBeNull();
  });
});

describe("compileExprIn (named variables)", () => {
  it("evaluates several variables, with implicit multiplication", () => {
    const f = compileExprIn("a x^2 + b", ["x", "a", "b"])!;
    expect(f([2, 3, 1])).toBe(13);
    expect(compileExprIn("2(x+1)", ["x"])!([4])).toBe(10);
    expect(compileExprIn("ab", ["a", "b"])!([2, 5])).toBe(10);
  });

  it("reads dotted names whole", () => {
    const f = compileExprIn("2p.x(x - p.x) + p.y", ["x", "p.x", "p.y"])!;
    expect(f([3, 1, 1])).toBe(5);
  });

  it("lets a variable shadow a constant of the same name", () => {
    expect(compileExprIn("e + 1", ["e"])!([4])).toBe(5);
    expect(compileExprIn("e", [])!([])).toBeCloseTo(Math.E);
  });

  it("rejects unknown names instead of guessing", () => {
    expect(compileExprIn("x + y", ["x"])).toBeNull();
    expect(compileExprIn("", ["x"])).toBeNull();
  });
});

describe("exprVars / unknownNames", () => {
  it("lists the variables an expression uses", () => {
    expect(exprVars("2p.x(x - p.x) + a", ["x", "a", "b", "p.x"])).toEqual(["x", "a", "p.x"]);
    expect(exprVars("sin(x) + abs(x)", ["x", "a"])).toEqual(["x"]);
    expect(exprVars("1 +", ["x"])).toEqual([]);
    expect(exprVars("x ? 1", ["x"])).toBeNull();
  });

  it("names what is undefined", () => {
    expect(unknownNames("a x^2 + b", ["x", "a"])).toEqual(["b"]);
    expect(unknownNames("2q.x + slope", ["x"])).toEqual(["q.x", "slope"]);
    expect(unknownNames("sin(pi x)", ["x"])).toEqual([]);
  });
});

describe("compileCondition", () => {
  const ok = (src: string, ...v: number[]) => compileCondition(src, ["a", "p.x"])?.(v);
  it("compares, chains and joins with and", () => {
    expect(ok("a > 2", 3, 0)).toBe(true);
    expect(ok("a > 2", 2, 0)).toBe(false);
    expect(ok("1 < a <= 3", 3, 0)).toBe(true);
    expect(ok("a = 0.3", 0.1 + 0.2, 0)).toBe(true);
    expect(ok("|a - 2| < 0.1 and P.x ≥ 1", 2.05, 1)).toBe(true);
    expect(ok("|a - 2| < 0.1 and P.x >= 1", 2.05, 0)).toBe(false);
  });
  it("is never true for undefined values, and null when unreadable", () => {
    expect(ok("1/a > 0 and sqrt(a) >= 0", -1, 0)).toBe(false);
    expect(ok("a", 1, 0)).toBeUndefined();
    expect(ok("b > 1", 1, 0)).toBeUndefined();
    expect(ok("a > ", 1, 0)).toBeUndefined();
  });
});
