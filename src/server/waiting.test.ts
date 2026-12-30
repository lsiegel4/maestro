import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "./db.js";
import type { HookEvent } from "./hook.js";
import type { ClaudeProcess } from "./providers/claude-process.js";
import type { StreamEvent } from "./providers/claude-stream.js";
import type { TalkOptions } from "./talk.js";
import { MAX_PER_HOUR, projectOf, SPARE_MS, Waiting } from "./waiting.js";

const ask = (text: string) => `<ask kind="guess" topic="no"><text>${text}</text><needs>the needs</needs><idea>the idea</idea></ask>`;
const verdict = (v: string) => `<verdict>${v}</verdict><why>because</why>`;
const mark = (m: string) => `<mark>${m}</mark><say>Say ${m}.</say>`;

let home: string;
let repo: string;
let store: Store;
let waiting: Waiting;
/** What the pretend Claude replies, in order; null never answers. */
let replies: (string | null)[];
let requests: string[];
let started: TalkOptions[];
let killed: number;
/** Makes the latest process say something. */
let emit: (...evs: StreamEvent[]) => void;

const hook = (kind: HookEvent["kind"], text = "", session = "s1", cwd = repo) => waiting.onHook({ kind, session, cwd, text });
const settle = () => vi.advanceTimersByTimeAsync(0);
/** Sends a prompt and lets the question get written and checked. */
const prompt = async (text = "add a password reset", session = "s1") => {
  hook("prompt", text, session);
  await settle();
};
const question = () => waiting.state().question;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  home = realpathSync(mkdtempSync(join(tmpdir(), "maestro-wait-")));
  repo = join(home, "shop-app");
  mkdirSync(join(repo, ".git"), { recursive: true });
  store = new Store(join(home, "t.db"));
  store.saveWaitProject({ path: repo, name: "shop-app", on: true });
  replies = [];
  requests = [];
  started = [];
  killed = 0;
  waiting = new Waiting(
    store,
    async (o) => {
      const say = (...evs: StreamEvent[]) => evs.forEach((ev) => o.onEvent(ev));
      started.push({ systemPrompt: o.systemPrompt, readDirs: o.readDirs });
      return {
        send(text: string) {
          requests.push(text);
          emit = say;
          const r = replies.shift();
          if (r != null)
            queueMicrotask(() => {
              o.onEvent({ kind: "text", text: r });
              o.onEvent({ kind: "result", isError: false, subtype: "success" });
            });
          return true;
        },
        kill: async () => void killed++,
      } as unknown as ClaudeProcess;
    },
    () => {},
    () => {},
  );
});
afterEach(() => {
  waiting.end();
  store.close();
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});

describe("while Claude Code works", () => {
  it("asks from the conversation at once, then checks the question against the project", async () => {
    hook("prompt", "one");
    hook("done", "Shall I add a reset email?");
    await settle();
    requests = [];
    replies = [ask("Q1?"), verdict("sound")];
    await prompt("yes do it");
    expect(question()).toMatchObject({ text: "Q1?", project: "shop-app", turns: [], done: false });
    expect(requests[0]).toContain("Shall I add a reset email?");
    expect(requests[0]).toContain("yes do it");
    expect(requests[1]).toContain("Expected answer: the needs");
    expect(started.filter((s) => s.readDirs).map((s) => s.readDirs)).toEqual([[repo]]);
    expect(JSON.stringify(waiting.state())).not.toContain("the needs");
  });

  it("still knows what Claude said after the conversation is closed, or Maestro restarted", async () => {
    hook("prompt", "one");
    hook("done", "Plan A it is?");
    hook("ended");
    replies = [ask("Q1?"), verdict("sound")];
    await prompt("go");
    expect(requests[0]).toContain("Plan A it is?");
    waiting.skip(question()!.id);

    const saved = join(home, "s9.jsonl");
    const line = (type: string, text: string, extra = {}) => JSON.stringify({ type, message: { content: [{ type: "text", text }] }, ...extra });
    writeFileSync(saved, [line("assistant", "Older."), line("assistant", "Plan B?"), line("assistant", "From a helper.", { isSidechain: true }), line("user", "go")].join("\n"));
    replies = [ask("Q2?"), verdict("sound")];
    waiting.onHook({ kind: "prompt", session: "s9", cwd: repo, text: "go", transcript: saved });
    await settle();
    expect(requests[2]).toContain("\nPlan B?\n");
  });

  it("shows the question before the rest of the reply is in, and waits for that to judge", async () => {
    waiting.setProject(repo, true); // starts the writer ahead of the prompt
    await settle();
    expect(started).toHaveLength(1);
    hook("prompt", "add it");
    await settle();
    expect(started).toHaveLength(1);
    emit({ kind: "text", text: ask("Q1?").split("<needs>")[0]! });
    expect(question()?.text).toBe("Q1?");
    replies = [verdict("sound"), mark("got")];
    const answered = waiting.answer(question()!.id, "a guess");
    await settle();
    expect(question()?.sent).toBe("a guess");
    emit({ kind: "text", text: "<needs>the needs</needs><idea>the idea</idea>" }, { kind: "result", isError: false, subtype: "success" });
    await answered;
    expect(question()?.result).toMatchObject({ outcome: "got", idea: "the idea" });
  });

  it("takes back a question whose reply was cut off", async () => {
    hook("prompt", "add it");
    await settle();
    emit({ kind: "text", text: "<text>Q1?</text>" }, { kind: "result", isError: true, subtype: "error" });
    await settle();
    expect(question()).toBeUndefined();
  });

  it("tells the judge what the check found", async () => {
    replies = [ask("Q1?"), verdict("wrong")];
    await prompt();
    expect(question()?.text).toBe("Q1?");
    replies = [mark("not")];
    await waiting.answer(question()!.id, "a guess");
    expect(requests.at(-1)).toContain("reviewer's note: because");
  });

  it("waits a little for the check when the answer comes early, but not for long", async () => {
    replies = [ask("Q1?"), null, mark("got")];
    await prompt();
    const answered = waiting.answer(question()!.id, "a guess");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(question()?.result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    await answered;
    expect(question()?.result?.outcome).toBe("got");
  });

  it("lets an unused writer go after a while", async () => {
    waiting.setProject(repo, true);
    await settle();
    await vi.advanceTimersByTimeAsync(SPARE_MS);
    expect(killed).toBe(1);
  });

  it("stays quiet for chores and notes Claude Code sends itself", async () => {
    replies = ["<quiet>a chore</quiet>"];
    await prompt("commit it");
    expect(waiting.state()).toMatchObject({ question: undefined, working: { phase: "quiet" } });
    hook("done");
    expect(waiting.state().working).toBeUndefined();

    await prompt("<task-notification>done</task-notification>");
    expect(requests).toHaveLength(1);
  });

  it("drops the question when Claude finishes or is stopped first", async () => {
    for (const end of ["done", "stopped", "ended"] as const) {
      replies = [null];
      await prompt();
      expect(waiting.state().working?.phase).toBe("writing");
      hook(end);
      await settle();
      expect(waiting.state()).toMatchObject({ working: undefined, question: undefined });
    }
  });

  it("reads nothing in a project until the student says yes", async () => {
    const other = join(home, "other");
    mkdirSync(join(other, ".git"), { recursive: true });
    hook("prompt", "do it", "s2", other);
    await settle();
    expect(started).toHaveLength(0);
    expect(waiting.state().ask).toEqual({ path: other, name: "other", on: false });

    waiting.setProject("/somewhere/else", true); // never offered
    waiting.setProject(other, false);
    expect(waiting.state().ask).toBeUndefined();
    expect(waiting.state().projects.map((p) => [p.name, p.on])).toEqual([["shop-app", true], ["other", false]]);
    hook("done", "", "s2", other);
    hook("prompt", "again", "s2", other);
    await settle();
    expect(started).toHaveLength(0);
    expect(waiting.state().ask).toBeUndefined();
  });

  it("keeps a question the student has started on, and replaces one they haven't", async () => {
    replies = [ask("Q1?"), verdict("sound")];
    await prompt();
    hook("prompt", "also make it blue"); // sent while Claude works: the same task
    await settle();
    expect(requests).toHaveLength(2);
    hook("done", "Done.");
    replies = [ask("Q2?"), verdict("sound")];
    await prompt();
    expect(question()?.text).toBe("Q2?");
    expect(requests[2]).toContain("Already asked:\n- Q1?");
    waiting.hold(question()!.id);
    hook("done", "Done.");
    await prompt();
    expect(question()).toMatchObject({ text: "Q2?", done: true });
  });

  it("asks at most so many an hour", async () => {
    for (let i = 0; i <= MAX_PER_HOUR; i++) {
      replies = [ask(`Q${i}?`), verdict("sound")];
      await prompt();
      hook("done");
    }
    expect(question()?.text).toBe(`Q${MAX_PER_HOUR - 1}?`);
  });
});

describe("answering", () => {
  beforeEach(async () => {
    replies = [ask("Q1?"), verdict("sound")];
    await prompt();
    requests = [];
  });
  const answer = async (text: string, ...said: (string | null)[]) => {
    replies = said;
    const done = waiting.answer(question()!.id, text);
    await settle();
    return done;
  };

  it("talks it through for as long as it takes, and shows the idea only when they got it", async () => {
    for (const said of ["dunno", "", "still no"]) await answer(said, mark("not"));
    expect(question()).toMatchObject({ turns: [{ said: "dunno", reply: "Say not." }, { said: "" }, { said: "still no" }], result: undefined });
    hook("done", "The link expires."); // doesn't end the talk, or give anything away
    expect(question()).toMatchObject({ done: true, result: undefined, after: undefined });
    await answer("the old link", mark("got"), "<after>Claude agrees.</after>");
    expect(requests[3]).toContain("they said: dunno\nyou said: Say not.\nthey said: I'm not sure.");
    expect(requests[3]).toContain("they just said: the old link");
    expect(question()).toMatchObject({ result: { outcome: "nudged", idea: "the idea", kept: false }, after: "Claude agrees." });
  });

  it("lets them stop, also while Maestro is thinking, and still bring it back later", async () => {
    waiting.stop(question()!.id);
    expect(question()?.result).toBeUndefined(); // nothing said yet: that's skipping
    await answer("dunno", mark("not"));
    replies = [mark("got")];
    const late = waiting.answer(question()!.id, "the old link");
    waiting.stop(question()!.id);
    await late;
    expect(question()).toMatchObject({ turns: [{ said: "dunno" }], sent: undefined, result: { outcome: "stopped", kept: false } });
    expect(question()?.result?.idea).toBeUndefined();
    waiting.keep(question()!.id);
    expect(store.allCards()).toMatchObject([{ front: "Q1?", back: "the idea" }]);
  });

  it("keeps the answer box open when judging fails", async () => {
    await answer("a guess", "gibberish");
    expect(question()).toMatchObject({ turns: [], sent: undefined, failed: "The reply didn't come through. Try again." });
    await answer("a guess", mark("got"));
    expect(question()).toMatchObject({ failed: undefined, result: { outcome: "got" } });
  });

  it("compares with Claude's report, whichever comes last", async () => {
    await answer("a guess", mark("got"));
    expect(question()?.after).toBeUndefined();
    replies = ["<after>Claude says so too.</after>"];
    hook("done", "The link expires.");
    await settle();
    expect(requests.at(-1)).toContain("The link expires.");
    expect(question()).toMatchObject({ done: true, after: "Claude says so too." });

    replies = [ask("Q2?"), verdict("sound")];
    await prompt();
    hook("done", "All done.");
    await answer("later", mark("got"), "<after></after>");
    expect(requests.at(-1)).toContain("All done.");
    expect(question()?.after).toBeUndefined();
  });

  it("puts a kept idea in the reviews once, under the project's name", async () => {
    await answer("a guess", mark("got"));
    waiting.keep(question()!.id);
    waiting.keep(question()!.id);
    expect(store.allCards()).toMatchObject([{ topic: "shop-app", front: "Q1?", back: "the idea" }]);
    expect(question()?.result?.kept).toBe(true);
  });
});

it("finds the project around a folder; a worktree counts as its main repository", () => {
  mkdirSync(join(repo, "src/deep"), { recursive: true });
  expect(projectOf(join(repo, "src/deep"))).toEqual({ dir: repo, path: repo, name: "shop-app" });
  const tree = join(home, "trees/fix-1");
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, ".git"), `gitdir: ${repo}/.git/worktrees/fix-1\n`);
  expect(projectOf(tree)).toEqual({ dir: tree, path: repo, name: "shop-app" });
  const plain = join(home, "notes");
  mkdirSync(plain);
  expect(projectOf(plain)).toEqual({ dir: plain, path: plain, name: "notes" });
});
