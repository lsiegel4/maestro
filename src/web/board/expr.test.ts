import { describe, expect, it } from "vitest";
import { compileExpr, evalConst } from "./expr";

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
