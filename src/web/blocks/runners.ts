// Running student code. Student code only ever runs inside a dedicated Web Worker built
// from a Blob, never on the main thread.
//  - JavaScript: a fresh worker per run (clean globals every time), hard timeout.
//  - Python: one shared Pyodide worker per page, loaded from the CDN on the first run.
//    A stuck run is killed by terminating the worker; a fresh one starts in the background.
// Workers send back raw values; comparison against `expect` happens here on the main
// thread with the unit-tested helpers in values.ts.
import type { ExerciseTest } from "./parse";
import { clip, describeJsError, describePythonError, expectMatches, formatValue, type CodeLang, type WorkerError } from "./values";

export const JS_TIMEOUT_MS = 3000;
export const PY_TIMEOUT_MS = 5000;
const PY_LOAD_TIMEOUT_MS = 90_000;

/** Pinned Pyodide release (npm "latest" when written; Python 3.14). */
export const PYODIDE_VERSION = "314.0.8";
export const PYODIDE_INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

export type RawTestResult = { ok: true; value: unknown; repr?: string } | { ok: false; error: WorkerError };

export interface RawRun {
  /** One slot per test; undefined when the run never reached it. */
  results: (RawTestResult | undefined)[];
  logs: string[];
  logsTruncated: boolean;
  /** The code itself failed (syntax error, exception at top level) before the tests. */
  error?: WorkerError;
  timedOut: boolean;
  /** The runtime could not start (Python failed to load). */
  unavailable?: string;
}

export type RunPhase = "loading" | "restarting" | "running";

export interface RunHandle {
  promise: Promise<RawRun>;
  /** Stop caring about the result (and stop the worker when it is not shared). */
  cancel(): void;
}

const emptyRun = (n: number): RawRun => ({ results: Array.from({ length: n }, () => undefined), logs: [], logsTruncated: false, timedOut: false });

/** Fold one worker message into the run. Returns true on "done". */
export function collectMessage(run: RawRun, msg: unknown): boolean {
  if (typeof msg !== "object" || msg === null) return false;
  const m = msg as Record<string, unknown>;
  switch (m.type) {
    case "log":
      if (m.line === null) run.logsTruncated = true;
      else run.logs.push(String(m.line));
      return false;
    case "result": {
      const i = Number(m.index);
      if (Number.isInteger(i) && i >= 0 && i < run.results.length) {
        run.results[i] = m.ok ? { ok: true, value: m.value, repr: typeof m.repr === "string" ? m.repr : undefined } : { ok: false, error: m.error as WorkerError };
      }
      return false;
    }
    case "error":
      run.error = m.error as WorkerError;
      return false;
    case "done":
      return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------
// Worker programs. Each is serialized with Function.prototype.toString, so it must be
// fully self-contained: no imports, no references to anything outside its own body.

/** The JavaScript runner (inside the worker). Exported for tests. */
export function jsWorkerMain(): void {
  const scope: any = self;
  const post = scope.postMessage.bind(scope);
  const MAX_LINES = 200;
  const MAX_CHARS = 20000;
  let lines = 0;
  let chars = 0;
  let cut = false;

  const show = (v: any, depth: number, seen: Set<any>): string => {
    if (typeof v === "string") return depth === 0 ? v : JSON.stringify(v);
    if (typeof v === "bigint") return v + "n";
    if (typeof v === "function") return "[Function" + (v.name ? " " + v.name : "") + "]";
    if (typeof v === "symbol") return v.toString();
    if (v === null || typeof v !== "object") return String(v);
    if (seen.has(v)) return "[Circular]";
    if (depth > 4) return Array.isArray(v) ? "[…]" : "{…}";
    seen.add(v);
    try {
      if (v instanceof Error) return v.name + ": " + v.message;
      if (Array.isArray(v)) return "[" + v.map((x) => show(x, depth + 1, seen)).join(", ") + "]";
      if (v instanceof Map) return "Map(" + v.size + ") {" + [...v].map(([k, x]) => show(k, depth + 1, seen) + " => " + show(x, depth + 1, seen)).join(", ") + "}";
      if (v instanceof Set) return "Set(" + v.size + ") {" + [...v].map((x) => show(x, depth + 1, seen)).join(", ") + "}";
      if (v instanceof Date) return v.toISOString();
      const keys = Object.keys(v);
      if (!keys.length) return "{}";
      return "{ " + keys.map((k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)) + ": " + show(v[k], depth + 1, seen)).join(", ") + " }";
    } finally {
      seen.delete(v);
    }
  };

  const emit = (args: any[]) => {
    if (cut) return;
    let line: string;
    try {
      line = args.map((a) => show(a, 0, new Set())).join(" ");
    } catch {
      line = "[unprintable value]";
    }
    lines += 1;
    chars += line.length;
    if (lines > MAX_LINES || chars > MAX_CHARS) {
      cut = true;
      post({ type: "log", line: null });
      return;
    }
    post({ type: "log", line });
  };
  for (const k of ["log", "info", "debug", "warn", "error", "dir", "table", "trace"]) (console as any)[k] = (...a: any[]) => emit(a);

  const clone = (v: any, depth: number, seen: Set<any>): any => {
    if (typeof v === "function") return { __maestro: "function", text: "[Function" + (v.name ? " " + v.name : "") + "]" };
    if (typeof v === "symbol") return { __maestro: "symbol", text: v.toString() };
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v)) return { __maestro: "circular", text: "[Circular]" };
    if (depth > 20) return { __maestro: "repr", text: "…" };
    seen.add(v);
    try {
      if (Array.isArray(v)) return v.map((x) => clone(x, depth + 1, seen));
      if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return Array.from(v as any, (x) => clone(x, depth + 1, seen));
      if (v instanceof Map) return new Map([...v].map(([k, x]) => [clone(k, depth + 1, seen), clone(x, depth + 1, seen)]));
      if (v instanceof Set) return new Set([...v].map((x) => clone(x, depth + 1, seen)));
      if (v instanceof Date) return new Date(v.getTime());
      if (v instanceof Error) return { __maestro: "error", text: v.name + ": " + v.message };
      if (typeof v.then === "function") return { __maestro: "promise", text: "[Promise]" };
      const out: any = {};
      for (const k of Object.keys(v)) out[k] = clone(v[k], depth + 1, seen);
      return out;
    } finally {
      seen.delete(v);
    }
  };

  const errOf = (e: any) =>
    e && typeof e === "object" && "message" in e
      ? { name: String(e.name || "Error"), message: String(e.message), stack: String(e.stack || "") }
      : { name: "", message: "Threw " + show(e, 1, new Set()) };

  // Best-effort: no network or storage from student code (it runs on the same origin).
  const BLOCKED = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "BroadcastChannel", "Worker", "SharedWorker", "WebTransport"];
  for (let o = scope; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of BLOCKED) {
      if (Object.prototype.hasOwnProperty.call(o, k)) {
        try {
          delete o[k];
        } catch {
          /* not configurable */
        }
      }
    }
  }

  scope.onmessage = async (e: { data: { code: string; calls: string[] } }) => {
    scope.onmessage = null;
    const { code, calls } = e.data;
    const AsyncFunction = (async () => {}).constructor as any;
    let evaluate: ((src: string) => any) | undefined;
    try {
      // Module syntax is a common habit; drop `export` so the declarations still work.
      const body = code.replace(/^([ \t]*)export\s+(?:default\s+)?(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, "$1") + "\n;__maestroExpose((__maestroSrc) => eval(__maestroSrc));";
      const fn = new AsyncFunction("module", "exports", "require", "__maestroExpose", body);
      const mod = { exports: {} };
      const req = (name: string) => {
        throw new Error("require('" + name + "') isn't available here");
      };
      await fn(mod, mod.exports, req, (f: (src: string) => any) => {
        evaluate = f;
      });
    } catch (err) {
      post({ type: "error", error: errOf(err) });
      post({ type: "done" });
      return;
    }
    for (let i = 0; i < calls.length; i++) {
      try {
        if (!evaluate) throw new Error("Your code stopped before the tests could run.");
        let v = evaluate(calls[i]!);
        if (v && typeof v.then === "function") v = await v;
        const value = clone(v, 0, new Set());
        try {
          post({ type: "result", index: i, ok: true, value });
        } catch {
          post({ type: "result", index: i, ok: true, value: { __maestro: "repr", text: show(v, 1, new Set()) } });
        }
      } catch (err) {
        post({ type: "result", index: i, ok: false, error: errOf(err) });
      }
    }
    post({ type: "done" });
  };
}

/** The Python runner (inside a module worker): loads Pyodide on "init", then serves "run". */
export function pyWorkerMain(): void {
  const scope: any = self;
  const post = scope.postMessage.bind(scope);
  const MAX_LINES = 200;
  const MAX_CHARS = 20000;
  let lines = 0;
  let chars = 0;
  let cut = false;
  let py: any = null;
  let evalHelper: any = null;

  const out = (s: string) => {
    if (cut) return;
    lines += 1;
    chars += s.length;
    if (lines > MAX_LINES || chars > MAX_CHARS) {
      cut = true;
      post({ type: "log", line: null });
      return;
    }
    post({ type: "log", line: s });
  };
  const errOf = (e: any) => ({ name: String((e && (e.type || e.name)) || "Error"), message: String(e && e.message !== undefined ? e.message : e) });
  // Evaluates one test call in the student's namespace. A statement (e.g. an assert)
  // counts as True when it runs without raising.
  const HELPER = [
    "def _maestro_eval(src, ns):",
    "    try:",
    "        code = compile(src, '<test>', 'eval')",
    "    except SyntaxError:",
    "        exec(compile(src, '<test>', 'exec'), ns)",
    "        return (True, 'True')",
    "    value = eval(code, ns)",
    "    return (value, repr(value))",
  ].join("\n");

  scope.onmessage = async (e: { data: any }) => {
    const msg = e.data;
    if (msg.type === "init") {
      try {
        // Pyodide only supports module workers; import() comes from the plain-string prelude.
        const mod = await scope.__maestroImport(msg.indexURL + "pyodide.mjs");
        delete scope.__maestroImport;
        py = await mod.loadPyodide({ indexURL: msg.indexURL });
        py.setStdout({ batched: out });
        py.setStderr({ batched: out });
        py.setStdin({ error: true });
        py.runPython(HELPER, { filename: "<maestro>" });
        evalHelper = py.globals.get("_maestro_eval");
        // Best-effort: no network from student code once Python is up.
        const BLOCKED = ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "BroadcastChannel", "Worker", "SharedWorker", "WebTransport"];
        for (let o = scope; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
          for (const k of BLOCKED) {
            if (Object.prototype.hasOwnProperty.call(o, k)) {
              try {
                delete o[k];
              } catch {
                /* not configurable */
              }
            }
          }
        }
        post({ type: "ready" });
      } catch (err) {
        post({ type: "init-error", error: errOf(err) });
      }
      return;
    }
    if (msg.type !== "run" || !py) return;
    lines = 0;
    chars = 0;
    cut = false;
    const ns = py.globals.get("dict")();
    ns.set("__name__", "__main__");
    try {
      try {
        py.runPython(msg.code, { globals: ns, filename: "<main>", dedent: false });
      } catch (err) {
        post({ type: "error", error: errOf(err) });
        return;
      }
      for (let i = 0; i < msg.calls.length; i++) {
        let res: any = null;
        try {
          res = evalHelper(msg.calls[i], ns);
          let value = res.get(0);
          const repr = String(res.get(1));
          if (value && typeof value.toJs === "function") {
            const proxy = value;
            try {
              value = proxy.toJs({ dict_converter: Object.fromEntries, create_pyproxies: false });
            } catch {
              value = { __maestro: "repr", text: repr };
            }
            proxy.destroy();
          }
          try {
            post({ type: "result", index: i, ok: true, value, repr });
          } catch {
            post({ type: "result", index: i, ok: true, value: { __maestro: "repr", text: repr }, repr });
          }
        } catch (err) {
          post({ type: "result", index: i, ok: false, error: errOf(err) });
        } finally {
          if (res) res.destroy();
        }
      }
    } finally {
      ns.destroy();
      post({ type: "done" });
    }
  };
}

const workerUrls = new Map<() => void, string>();

/** Kept as a plain string so no bundler ever rewrites this import(). */
const PY_PRELUDE = "self.__maestroImport = (url) => import(url);\n";

function workerUrl(main: () => void, prelude = ""): string {
  let url = workerUrls.get(main);
  if (!url) {
    url = URL.createObjectURL(new Blob([`${prelude}(${main.toString()})();\n`], { type: "text/javascript" }));
    workerUrls.set(main, url);
  }
  return url;
}

// ---------------------------------------------------------------------------------
// JavaScript

export function runJs(code: string, calls: string[], timeoutMs = JS_TIMEOUT_MS): RunHandle {
  const run = emptyRun(calls.length);
  const worker = new Worker(workerUrl(jsWorkerMain), { name: "maestro-js" });
  let finished = false;
  let settle!: (r: RawRun) => void;
  const promise = new Promise<RawRun>((resolve) => (settle = resolve));
  const stop = () => {
    finished = true;
    clearTimeout(timer);
    worker.terminate();
  };
  const finish = () => {
    if (finished) return;
    stop();
    settle(run);
  };
  const timer = setTimeout(() => {
    run.timedOut = true;
    finish();
  }, timeoutMs);
  worker.onmessage = (e) => {
    if (collectMessage(run, e.data)) finish();
  };
  worker.onerror = (e) => {
    e.preventDefault();
    run.error ??= { name: "Error", message: e.message || "The code runner stopped unexpectedly." };
    finish();
  };
  worker.postMessage({ code, calls });
  return {
    promise,
    cancel: () => {
      if (!finished) stop();
    },
  };
}

// ---------------------------------------------------------------------------------
// Python

class PythonHost {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private isUp = false;
  private everUp = false;
  private queue: Promise<unknown> = Promise.resolve();

  private start(): Promise<void> {
    const worker = new Worker(workerUrl(pyWorkerMain, PY_PRELUDE), { type: "module", name: "maestro-python" });
    this.worker = worker;
    this.isUp = false;
    const ready = new Promise<void>((resolve, reject) => {
      const fail = (message: string) => {
        clearTimeout(timer);
        worker.terminate();
        if (this.worker === worker) {
          this.worker = null;
          this.ready = null;
        }
        reject(new Error(message));
      };
      const timer = setTimeout(() => fail("Python took too long to load."), PY_LOAD_TIMEOUT_MS);
      worker.onmessage = (e) => {
        const type = (e.data as { type?: string } | null)?.type;
        if (type === "ready") {
          clearTimeout(timer);
          this.isUp = this.everUp = true;
          resolve();
        } else if (type === "init-error") {
          fail(String((e.data as { error?: WorkerError }).error?.message ?? "Python failed to load."));
        }
      };
      worker.onerror = (e) => {
        e.preventDefault();
        fail(e.message || "Python failed to load.");
      };
    });
    this.ready = ready;
    worker.postMessage({ type: "init", indexURL: PYODIDE_INDEX_URL });
    return ready;
  }

  private kill() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    this.isUp = false;
  }

  run(code: string, calls: string[], onPhase: (p: RunPhase) => void): Promise<RawRun> {
    // One run at a time: the interpreter is shared by every Python exercise on the page.
    const task = this.queue.then(() => this.runNow(code, calls, onPhase));
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async runNow(code: string, calls: string[], onPhase: (p: RunPhase) => void): Promise<RawRun> {
    const run = emptyRun(calls.length);
    if (!this.isUp) onPhase(this.everUp ? "restarting" : "loading");
    try {
      await (this.ready ?? this.start());
    } catch {
      run.unavailable = "Couldn't load Python. Check your internet connection, then run again.";
      return run;
    }
    onPhase("running");
    const worker = this.worker!;
    return new Promise<RawRun>((resolve) => {
      const timer = setTimeout(() => {
        run.timedOut = true;
        // The interpreter is stuck: kill it and warm up a fresh one for the next run.
        this.kill();
        this.start().catch(() => undefined);
        resolve(run);
      }, PY_TIMEOUT_MS);
      worker.onmessage = (e) => {
        if (collectMessage(run, e.data)) {
          clearTimeout(timer);
          resolve(run);
        }
      };
      worker.onerror = (e) => {
        e.preventDefault();
        clearTimeout(timer);
        run.error ??= { name: "Error", message: e.message || "Python stopped unexpectedly." };
        this.kill();
        resolve(run);
      };
      worker.postMessage({ type: "run", code, calls });
    });
  }
}

let pythonHost: PythonHost | null = null;

export function runPython(code: string, calls: string[], onPhase: (p: RunPhase) => void): RunHandle {
  pythonHost ??= new PythonHost();
  let cancelled = false;
  const promise = pythonHost.run(code, calls, (p) => {
    if (!cancelled) onPhase(p);
  });
  // The shared interpreter is not stopped on cancel; the timeout still protects it.
  return { promise, cancel: () => void (cancelled = true) };
}

export function runCode(lang: CodeLang, code: string, calls: string[], onPhase: (p: RunPhase) => void): RunHandle {
  if (lang === "python") return runPython(code, calls, onPhase);
  onPhase("running");
  return runJs(code, calls);
}

// ---------------------------------------------------------------------------------
// Grading a run

export type TestStatus = "pass" | "fail" | "error" | "not-run";

export interface TestOutcome {
  status: TestStatus;
  /** What the call returned, printed in the student's language. */
  got?: string;
  /** One-line error, for status "error". */
  error?: string;
}

export interface RunSummary {
  tests: TestOutcome[];
  passed: number;
  output: string[];
  outputTruncated: boolean;
  /** The code failed before the tests could run. */
  error?: string;
  timedOut: boolean;
  /** The runtime could not start. */
  unavailable?: string;
}

export function gradeRun(raw: RawRun, tests: ExerciseTest[], lang: CodeLang, code: string): RunSummary {
  const lineCount = code.split("\n").length;
  const describe = (e: WorkerError) => clip(lang === "python" ? describePythonError(e.message) : describeJsError(e, lineCount), 300);
  const outcomes = tests.map((t, i): TestOutcome => {
    const r = raw.results[i];
    if (!r) return { status: "not-run" };
    if (!r.ok) return { status: "error", error: describe(r.error) };
    const got = clip(r.repr ?? formatValue(r.value, lang), 200);
    if (!t.hasExpect) return { status: "pass", got };
    return { status: expectMatches(r.value, t.expect, lang, r.repr) ? "pass" : "fail", got };
  });
  return {
    tests: outcomes,
    passed: outcomes.filter((o) => o.status === "pass").length,
    output: raw.logs,
    outputTruncated: raw.logsTruncated,
    error: raw.error ? describe(raw.error) : undefined,
    timedOut: raw.timedOut,
    unavailable: raw.unavailable,
  };
}
