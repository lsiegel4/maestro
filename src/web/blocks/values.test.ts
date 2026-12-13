import { describe, expect, it } from "vitest";
import { deepEqual, describeJsError, describePythonError, expectMatches, formatValue, jsErrorLine } from "./values";

describe("deepEqual", () => {
  it("handles primitives, floats and None", () => {
    expect(deepEqual(0.1 + 0.2, 0.3)).toBe(true);
    expect(deepEqual(1e12 + 1, 1e12)).toBe(false);
    expect(deepEqual(NaN, NaN)).toBe(true);
    expect(deepEqual(undefined, null)).toBe(true);
    expect(deepEqual(true, 1)).toBe(false);
    expect(deepEqual("1", 1)).toBe(false);
    expect(deepEqual(2n ** 70n, 1180591620717411303424)).toBe(true);
  });
  it("compares structures", () => {
    expect(deepEqual([1, [2, 3]], [1, [2, 3]])).toBe(true);
    expect(deepEqual([1, 2], [2, 1])).toBe(false);
    expect(deepEqual(new Set([2, 1]), [1, 2])).toBe(true);
    expect(deepEqual(new Map([["a", 1]]), { a: 1 })).toBe(true);
    expect(deepEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual(new Uint8Array([1, 2]), [1, 2])).toBe(true);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
    expect(deepEqual({ __maestro: "function", text: "[Function f]" }, "[Function f]")).toBe(false);
  });
});

describe("formatValue", () => {
  it("prints like the student's language", () => {
    expect(formatValue({ a: [1, "x"], "b c": null }, "js")).toBe('{ a: [1, "x"], "b c": null }');
    expect(formatValue({ a: [1, "x"], n: undefined, t: true }, "python")).toBe("{'a': [1, 'x'], 'n': None, 't': True}");
    expect(formatValue(new Set(), "python")).toBe("set()");
    expect(formatValue("it's", "python")).toBe('"it\'s"');
    expect(formatValue({ __maestro: "function", text: "[Function f]" }, "js")).toBe("[Function f]");
  });
});

describe("expectMatches", () => {
  it("accepts expectations written as literals in strings", () => {
    expect(expectMatches([1, 2], "[1, 2]", "js")).toBe(true);
    expect(expectMatches(true, "True", "python", "True")).toBe(true);
    expect(expectMatches([1, 2], "(1, 2)", "python", "(1, 2)")).toBe(true);
    expect(expectMatches(14, "14", "python", "14")).toBe(true);
    expect(expectMatches({ __maestro: "repr", text: "P(1)" }, "P(1)", "python", "P(1)")).toBe(true);
    expect(expectMatches("14", 14, "js")).toBe(false);
    expect(expectMatches(15, "14", "js")).toBe(false);
  });
});

describe("errors", () => {
  it("finds the student's line in a V8 stack and skips the test call's eval", () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'bar')",
      "    at f (eval at <anonymous> (blob:http://x/1:4:12), <anonymous>:4:16)",
      "    at eval (eval at <anonymous> (eval at <anonymous> (blob:http://x/1:4:12)), <anonymous>:1:1)",
    ].join("\n");
    expect(jsErrorLine(stack, 5)).toBe(2);
    expect(describeJsError({ name: "TypeError", message: "boom", stack }, 5)).toBe("TypeError: boom (line 2)");
    expect(jsErrorLine("    at eval (eval at <anonymous> (eval at <anonymous> (blob:x)), <anonymous>:1:1)", 5)).toBeNull();
    expect(jsErrorLine("f@blob:http://x/1 line 52 > AsyncFunction:5:3", 9)).toBe(3);
  });
  it("shortens Python tracebacks", () => {
    const tb = 'Traceback (most recent call last):\n  File "<maestro>", line 8, in _maestro_eval\n  File "<test>", line 1, in <module>\n  File "<main>", line 7, in h\nZeroDivisionError: division by zero\n';
    expect(describePythonError(tb)).toBe("ZeroDivisionError: division by zero (line 7)");
    expect(describePythonError("OSError: x")).toBe("OSError: x");
  });
});
