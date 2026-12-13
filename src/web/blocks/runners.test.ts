import { afterEach, describe, expect, it } from "vitest";
import { collectMessage, gradeRun, jsWorkerMain, type RawRun } from "./runners";
import type { ExerciseTest } from "./parse";

const SOURCE = `(${jsWorkerMain.toString()})();`;
const saved = { ...console };
afterEach(() => Object.assign(console, saved));

/** Run the worker program in-process with a fake worker scope (same source string the Blob gets). */
async function runInFakeWorker(code: string, calls: string[]): Promise<RawRun> {
  const run: RawRun = { results: calls.map(() => undefined), logs: [], logsTruncated: false, timedOut: false };
  let done!: () => void;
  const finished = new Promise<void>((r) => (done = r));
  const scope: Record<string, unknown> = {
    postMessage: (m: unknown) => {
      if (collectMessage(run, structuredClone(m))) done();
    },
    fetch: () => "network",
  };
  new Function("self", SOURCE)(scope);
  expect(scope.fetch).toBeUndefined();
  (scope.onmessage as (e: unknown) => void)({ data: { code, calls } });
  await finished;
  Object.assign(console, saved);
  return run;
}

describe("JS worker program", () => {
  it("runs student code, test calls and captures console.log", async () => {
    const code = "const sq = (n) => n * n;\nexport function f(n) {\n  console.log('n is', n, {a: [1]});\n  return [sq(n), {k: 'v'}];\n}\nasync function g() { return new Set([1]); }";
    const run = await runInFakeWorker(code, ["f(3)", "g()", "nope(1)"]);
    expect(run.results[0]).toEqual({ ok: true, value: [9, { k: "v" }], repr: undefined });
    expect(run.results[1]).toMatchObject({ ok: true, value: new Set([1]) });
    expect(run.results[2]).toMatchObject({ ok: false, error: { name: "ReferenceError" } });
    expect(run.logs).toEqual(["n is 3 { a: [1] }"]);
  });
  it("reports syntax and top-level errors once", async () => {
    const run = await runInFakeWorker("let x = ;", ["x"]);
    expect(run.error?.name).toBe("SyntaxError");
    expect(run.results).toEqual([undefined]);
  });
  it("makes returned functions and cycles cloneable", async () => {
    const run = await runInFakeWorker("function f(){ const o = {}; o.self = o; return [f, o]; }", ["f()"]);
    expect(run.results[0]).toMatchObject({ ok: true, value: [{ __maestro: "function", text: "[Function f]" }, { self: { __maestro: "circular" } }] });
  });
});

describe("gradeRun", () => {
  const tests: ExerciseTest[] = [
    { call: "f(1)", expect: [1, 2], hasExpect: true },
    { call: "f(2)", expect: 3, hasExpect: true },
    { call: "f(3)", expect: undefined, hasExpect: false },
    { call: "f(4)", expect: 1, hasExpect: true },
  ];
  it("compares results and describes errors", () => {
    const raw: RawRun = {
      results: [{ ok: true, value: [1, 2], repr: "(1, 2)" }, { ok: true, value: 4 }, { ok: false, error: { name: "ValueError", message: 'Traceback:\n  File "<main>", line 3, in f\nValueError: bad' } }, undefined],
      logs: [],
      logsTruncated: false,
      timedOut: true,
    };
    const s = gradeRun(raw, tests, "python", "a\nb\nc");
    expect(s.tests.map((t) => t.status)).toEqual(["pass", "fail", "error", "not-run"]);
    expect(s.tests[0]!.got).toBe("(1, 2)");
    expect(s.tests[1]!.got).toBe("4");
    expect(s.tests[2]!.error).toBe("ValueError: bad (line 3)");
    expect(s.passed).toBe(1);
    expect(s.timedOut).toBe(true);
  });
});
