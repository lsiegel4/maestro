import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ServerMsg } from "../shared/protocol.js";
import { Store } from "./db.js";
import type { ClaudeProcess } from "./providers/claude-process.js";
import type { StreamEvent } from "./providers/claude-stream.js";
import { newCardState } from "./review.js";
import { ReviewTutor } from "./review-tutor.js";

const DAY = 86_400_000;
const situation = (n: number, text: string) => `<situation n="${n}"><text>${text}</text><needs>x</needs></situation>`;
const mark = (m: string, say = "Say.") => `<mark>${m}</mark><say>${say}</say>`;

let dir: string;
let store: Store;
let sent: ServerMsg[];
let asked: string[];
/** What the pretend Claude replies, in order. An Error ends the turn with that API error. */
let replies: (string | Error)[];
let tutor: ReviewTutor;
let starts: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "maestro-review-"));
  store = new Store(join(dir, "t.db"));
  store.createSession({ id: "s", title: "T", provider: "claude-code", model: "sonnet", effort: "off", createdAt: 1, updatedAt: 1, claudeSessionId: "x", claudeStarted: false });
  for (const id of ["a", "b"]) store.addCard({ id, sessionId: "s", topic: "T", front: `Q ${id}`, back: `Idea ${id}`, ...newCardState(Date.now() - 2 * DAY), createdAt: 1 });
  sent = [];
  asked = [];
  replies = [];
  starts = 0;
  tutor = new ReviewTutor(
    store,
    async ({ onEvent }) => {
      starts++;
      const emit = (...evs: StreamEvent[]) => evs.forEach(onEvent);
      const proc = {
        alive: true,
        send(text: string) {
          asked.push(text);
          const r = replies.shift();
          if (r === undefined) return true; // says nothing
          queueMicrotask(() =>
            r instanceof Error
              ? emit({ kind: "api-error", code: "rate_limit", text: r.message }, { kind: "result", isError: true, subtype: "error" })
              : emit({ kind: "text", text: r }, { kind: "result", isError: false, subtype: "success" }),
          );
          return true;
        },
        kill: async () => void (proc.alive = false),
      };
      return proc as unknown as ClaudeProcess;
    },
    (m) => sent.push(m),
    () => {},
  );
});
afterEach(async () => {
  await tutor.end();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const last = () => sent.at(-1)!;
const dueOf = (id: string) => store.allCards().find((c) => c.id === id)!.due;

describe("ReviewTutor", () => {
  it("writes a situation per card and brings a solved one back days later", async () => {
    replies = [situation(1, "One?") + situation(2, "Two?"), mark("got", "You saw it.")];
    await tutor.prepare(["a", "b"], false);
    expect(sent).toEqual([
      { t: "review.situation", cardId: "a", situation: { text: "One?" } },
      { t: "review.situation", cardId: "b", situation: { text: "Two?" } },
    ]);
    await tutor.answer("a", " because x ", false);
    expect(last()).toMatchObject({ t: "review.result", cardId: "a", outcome: "got", say: "You saw it.", due: dueOf("a") });
    expect(dueOf("a")).toBeGreaterThan(Date.now() + DAY);
    expect(store.usedSituations("a", 5)).toEqual(["One?"]);
    expect(starts).toBe(1);
  });

  it("gives one nudge, then a sooner return; a second miss counts as forgotten", async () => {
    replies = [situation(1, "One?") + situation(2, "Two?"), mark("not", "Look here?"), mark("got"), mark("not"), mark("not", "Still open.")];
    await tutor.prepare(["a", "b"], false);
    await tutor.answer("a", "no", false);
    expect(last()).toEqual({ t: "review.nudge", cardId: "a", say: "Look here?" });
    await tutor.answer("a", "oh, x", false);
    expect(last()).toMatchObject({ outcome: "nudged" });
    await tutor.answer("b", "no", false);
    await tutor.answer("b", "no again", false);
    expect(last()).toMatchObject({ outcome: "missed", say: "Still open." });
    expect(store.allCards().map((c) => c.forgot)).toEqual([false, true]);
  });

  it("answers “I don't remember” with their own words, without asking Claude", async () => {
    replies = [situation(1, "One?"), mark("got")];
    await tutor.prepare(["a"], false);
    await tutor.answer("a", "", false);
    expect(asked).toHaveLength(1);
    expect(last()).toMatchObject({ t: "review.nudge", say: expect.stringContaining("Idea a") });
    await tutor.answer("a", "x", false);
    expect(last()).toMatchObject({ outcome: "forgot" });
    expect(store.allCards()[0]!.forgot).toBe(true);
  });

  it("keeps the schedule in practice", async () => {
    const before = dueOf("a");
    replies = [situation(1, "One?"), mark("got")];
    await tutor.prepare(["a"], false);
    await tutor.answer("a", "x", true);
    expect(last()).toMatchObject({ outcome: "got", due: undefined });
    expect(dueOf("a")).toBe(before);
  });

  it("says why when Claude fails, and the same answer can be sent again", async () => {
    replies = [new Error("You've hit your limit · resets 3pm"), situation(1, "One?"), "gibberish", mark("got")];
    await tutor.prepare(["a"], false);
    expect(last()).toMatchObject({ t: "review.failed", cardId: "a", message: expect.stringContaining("usage limit") });
    await tutor.prepare(["a"], false);
    await tutor.answer("a", "x", false);
    expect(last()).toMatchObject({ t: "review.failed", cardId: "a" });
    await tutor.answer("a", "x", false);
    expect(last()).toMatchObject({ outcome: "got" });
  });

  it("reports a situation that never came, and keeps an unanswered one for next time", async () => {
    replies = [situation(1, "One?")];
    await tutor.prepare(["a", "b"], false);
    expect(last()).toMatchObject({ t: "review.failed", cardId: "b" });
    await tutor.end();
    await tutor.prepare(["a"], false);
    expect(last()).toEqual({ t: "review.situation", cardId: "a", situation: { text: "One?" } });
    expect(asked).toHaveLength(1);
  });

  it("doesn't hang when the student leaves mid-reply", async () => {
    const p = tutor.prepare(["a"], false);
    await new Promise((r) => setTimeout(r, 5));
    await tutor.end();
    await p;
    expect(last()).toMatchObject({ t: "review.failed", cardId: "a" });
  });

  it("talks a missed idea through for as long as it takes, and leaves the schedule alone", async () => {
    replies = [situation(1, "One?"), mark("not", "Look here?"), mark("not", "Still open.")];
    await tutor.prepare(["a"], false);
    await tutor.answer("a", "no", false);
    await tutor.answer("a", "no again", false);
    const due = dueOf("a");
    // The tutor opens, whatever it marks.
    replies = [mark("got", "Smaller?"), mark("not", "Like a bakery?"), "gibberish", mark("got", "You saw x.")];
    await tutor.talk("a");
    expect(asked.at(-1)).toMatch(/"""no""" then """no again"""\nOpen the talk\.$/);
    expect(last()).toEqual({ t: "review.reply", cardId: "a", say: "Smaller?", got: false });
    await tutor.talk("a", "");
    expect(asked.at(-1)).toMatch(/you said: Smaller\?\nthey just said: I'm not sure\.$/);
    await tutor.talk("a", "because x");
    expect(last()).toMatchObject({ t: "review.failed" });
    await tutor.talk("a", "because x");
    expect(asked.at(-1)).toMatch(/they said: I'm not sure\.\nyou said: Like a bakery\?\nthey just said: because x$/);
    expect(last()).toEqual({ t: "review.reply", cardId: "a", say: "You saw x.", got: true });
    expect(dueOf("a")).toBe(due);
  });

  it("only talks through what was missed", async () => {
    await tutor.talk("a", "hello");
    expect(last()).toMatchObject({ t: "review.failed", cardId: "a" });
    expect(asked).toEqual([]);
  });

  describe("look-backs", () => {
    const back = { cardId: "a", at: Date.now() - 30 * DAY, situation: { text: "First?" }, answer: "yes?", outcome: "missed" as const, day: 30 };

    it("asks the first question again without Claude writing it, then shows the first answer", async () => {
      replies = [mark("got", "You saw it.")];
      tutor.setLookBack(back);
      await tutor.prepare(["a"], false);
      expect(asked).toEqual([]);
      expect(last()).toEqual({ t: "review.situation", cardId: "a", situation: { text: "First?" }, lookBack: { day: 30, at: back.at } });
      await tutor.answer("a", "no, because x", false);
      expect(asked[0]).toContain("a right answer needs: Idea a"); // reviews from before `needs` was stored
      expect(last()).toMatchObject({ outcome: "got", due: dueOf("a"), then: { answer: "yes?", got: false } });
      expect(dueOf("a")).toBeGreaterThan(Date.now());
    });

    it("doesn't show the old answer before they finish", async () => {
      replies = [mark("not", "Look here?")];
      tutor.setLookBack(back);
      await tutor.prepare(["a"], false);
      await tutor.answer("a", "no", false);
      expect(JSON.stringify(sent)).not.toContain("yes?");
    });

    it("gives practice a new situation, and drops a look-back that wasn't answered", async () => {
      replies = [situation(1, "New?"), situation(1, "Newer?")];
      tutor.setLookBack(back);
      await tutor.prepare(["a"], true);
      expect(last()).toEqual({ t: "review.situation", cardId: "a", situation: { text: "New?" } });
      tutor.setLookBack({ ...back, cardId: "b" });
      tutor.setLookBack(undefined);
      await tutor.prepare(["b"], false);
      expect(last()).toMatchObject({ cardId: "b", situation: { text: "Newer?" } });
    });
  });
});
