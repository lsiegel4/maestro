import { describe, expect, it } from "vitest";
import type { ChatMessage, ServerMsg, SessionSummary } from "../../shared/protocol";
import { selectBoards, selectBusy, selectResults, selectSkillMap, mergeSkillBlocks, parseSkillLines } from "./derive";
import { applyDeltas, initialState, reduce, type State } from "./store";

const session = (id: string, updatedAt = 1): SessionSummary => ({
  id,
  title: id,
  provider: "claude-code",
  model: "sonnet",
  effort: "off",
  createdAt: 0,
  updatedAt,
});

const msg = (id: string, role: "user" | "tutor", text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  sessionId: "s1",
  role,
  text,
  status: "done",
  createdAt: 0,
  ...extra,
});

function run(state: State, ...msgs: ServerMsg[]): State {
  for (const m of msgs) state = { ...state, ...(reduce(state, m) ?? {}) };
  return state;
}

const opened = (): State => ({ ...initialState(), currentId: "s1", loading: true });

describe("a review", () => {
  const start = (): State => ({ ...initialState(), asks: { a: { tries: [], waiting: true } } });
  const situation = { text: "What happens?" };

  it("goes from the situation through a nudge to the verdict", () => {
    let s = run(start(), { t: "review.situation", cardId: "a", situation });
    expect(s.asks.a).toEqual({ situation, tries: [], waiting: false });
    s.asks.a = { ...s.asks.a!, sent: "no", waiting: true };
    s = run(s, { t: "review.nudge", cardId: "a", say: "Look here?" });
    expect(s.asks.a).toEqual({ situation, tries: ["no"], nudge: "Look here?", waiting: false });
    s.asks.a = { ...s.asks.a!, sent: "oh, x", waiting: true };
    s = run(s, { t: "review.result", cardId: "a", outcome: "nudged", say: "You saw it.", due: 5 });
    expect(s.asks.a).toMatchObject({ tries: ["no", "oh, x"], nudge: "Look here?", result: { outcome: "nudged", say: "You saw it.", due: 5 } });
  });

  it("adds the talk after a miss, starting with the tutor", () => {
    let s = run(start(), { t: "review.situation", cardId: "a", situation }, { t: "review.result", cardId: "a", outcome: "missed", say: "Open.", due: 5 });
    s = run(s, { t: "review.reply", cardId: "a", say: "Smaller?", got: false });
    s.asks.a = { ...s.asks.a!, sent: "", waiting: true };
    s = run(s, { t: "review.reply", cardId: "a", say: "You saw it.", got: true });
    expect(s.asks.a).toMatchObject({ result: { outcome: "missed" }, waiting: false, talk: { turns: [{ reply: "Smaller?" }, { said: "", reply: "You saw it." }], got: true } });
  });

  it("keeps a look-back marked through to the first answer", () => {
    const lookBack = { day: 7, at: 1 };
    let s = run(start(), { t: "review.situation", cardId: "a", situation, lookBack });
    s.asks.a = { ...s.asks.a!, sent: "no", waiting: true };
    s = run(s, { t: "review.nudge", cardId: "a", say: "Look here?" }, { t: "review.result", cardId: "a", outcome: "nudged", say: "Yes.", then: { answer: "hm", got: false } });
    expect(s.asks.a).toMatchObject({ lookBack, result: { then: { answer: "hm", got: false } } });
  });

  it("keeps the question after a failure and ignores another tab's review", () => {
    let s = run(start(), { t: "review.situation", cardId: "a", situation });
    s.asks.a = { ...s.asks.a!, sent: "no", waiting: true };
    s = run(s, { t: "review.failed", cardId: "a", message: "Can't reach Claude." });
    expect(s.asks.a).toMatchObject({ situation, tries: [], waiting: false, failed: "Can't reach Claude." });
    expect(reduce(s, { t: "review.situation", cardId: "other", situation })).toBeNull();
  });
});

describe("reduce", () => {
  it("loads a session and clears loading", () => {
    const s = run(opened(), { t: "session.state", session: session("s1"), messages: [msg("u1", "user", "hi")] });
    expect(s.loading).toBe(false);
    expect(s.messageIds).toEqual(["u1"]);
    expect(s.sessions.map((x) => x.id)).toEqual(["s1"]);
  });

  it("streams deltas into one message and keeps every other object's identity", () => {
    let s = run(
      opened(),
      { t: "session.state", session: session("s1"), messages: [msg("u1", "user", "hi")] },
      { t: "message.added", message: msg("t1", "tutor", "", { status: "streaming" }) },
    );
    const before = s;
    s = { ...s, ...applyDeltas(s, [
      { t: "tutor.delta", sessionId: "s1", messageId: "t1", text: "Hel" },
      { t: "tutor.delta", sessionId: "s1", messageId: "t1", text: "lo" },
    ])! };
    expect(s.messages.t1!.text).toBe("Hello");
    expect(s.messages.u1).toBe(before.messages.u1);
    expect(s.messageIds).toBe(before.messageIds);
  });

  it("ignores deltas and messages for other sessions", () => {
    const s = opened();
    expect(reduce(s, { t: "tutor.delta", sessionId: "s2", messageId: "x", text: "a" })).toBeNull();
    expect(reduce(s, { t: "message.added", message: { ...msg("x", "user", "a"), sessionId: "s2" } })).toBeNull();
  });

  it("creates a tutor message when a delta arrives before message.added", () => {
    const s = run(opened(), { t: "tutor.delta", sessionId: "s1", messageId: "t9", text: "Hi" });
    expect(s.messages.t9).toMatchObject({ role: "tutor", text: "Hi", status: "streaming" });
    expect(s.messageIds).toEqual(["t9"]);
  });

  it("clears the optimistic message when the server echoes the student's message", () => {
    const s = run({ ...opened(), pending: { text: "hi" } }, { t: "message.added", message: msg("u1", "user", "hi") });
    expect(s.pending).toBeNull();
  });

  it("switches to a newly created session only when we asked for one", () => {
    const creating = { ...initialState(), creating: { firstMessage: "x", settings: { model: "sonnet" as const, effort: "off" as const }, requestId: "r1" } };
    const s = run(creating, { t: "session.created", session: session("new"), requestId: "r1" });
    expect(s.currentId).toBe("new");
    expect(s.creating).toBeNull();
    const other = run(initialState(), { t: "session.created", session: session("elsewhere") });
    expect(other.currentId).toBeNull();
    // Another tab's session.created (different requestId) must not hijack ours.
    const otherTab = run(creating, { t: "session.created", session: session("theirs"), requestId: "r2" });
    expect(otherTab.currentId).toBeNull();
    expect(otherTab.creating).not.toBeNull();
  });

  it("removes a message the server replaced", () => {
    const s0 = run(opened(), { t: "message.added", message: msg("t1", "tutor", "partial") });
    const s1 = run(s0, { t: "message.removed", sessionId: s0.currentId!, messageId: "t1" });
    expect(s1.messageIds).not.toContain("t1");
    expect(s1.messages.t1).toBeUndefined();
  });

  it("marks a finished reply and bumps lastDone", () => {
    const s = run(
      opened(),
      { t: "message.added", message: msg("t1", "tutor", "x", { status: "streaming" }) },
      { t: "tutor.done", sessionId: "s1", messageId: "t1", status: "error", error: "Claude Code exited" },
    );
    expect(s.messages.t1).toMatchObject({ status: "error", error: "Claude Code exited" });
    expect(s.lastDone).toMatchObject({ messageId: "t1", n: 1 });
  });

  it("turns a failed send into a notice with retry", () => {
    const s = run({ ...opened(), pending: { text: "my answer" } }, { t: "error", message: "Session is busy", sessionId: "s1" });
    expect(s.pending).toBeNull();
    expect(s.notice).toMatchObject({ text: "Session is busy", retry: { t: "send", text: "my answer" } });
  });

  it("offers to resend a pending message that the server never got (after reconnect)", () => {
    const s = run({ ...opened(), pending: { text: "lost" } }, { t: "session.state", session: session("s1"), messages: [msg("u1", "user", "earlier")] });
    expect(s.pending).toBeNull();
    expect(s.notice?.retry).toMatchObject({ t: "send", text: "lost" });
  });

  it("keeps message objects on resync when nothing changed", () => {
    const a = run(opened(), { t: "session.state", session: session("s1"), messages: [msg("u1", "user", "hi")] });
    const b = run(a, { t: "session.state", session: session("s1"), messages: [msg("u1", "user", "hi")] });
    expect(b.messages.u1).toBe(a.messages.u1);
  });

  it("sorts sessions by most recent", () => {
    const s = run(initialState(), { t: "sessions", sessions: [session("old", 1), session("new", 5)] });
    expect(s.sessions.map((x) => x.id)).toEqual(["new", "old"]);
  });
});

describe("selectBusy", () => {
  it("is busy while streaming or waiting for an echo, not after a finished reply", () => {
    const base = run(opened(), { t: "message.added", message: msg("t1", "tutor", "x", { status: "streaming" }) });
    expect(selectBusy(base)).toBe(true);
    const done = run(base, { t: "tutor.done", sessionId: "s1", messageId: "t1", status: "done" });
    expect(selectBusy(done)).toBe(false);
    // A stale busy flag does not lock the composer after a finished reply.
    expect(selectBusy(run(done, { t: "session.status", sessionId: "s1", warm: true, busy: true }))).toBe(false);
    expect(selectBusy({ ...done, pending: { text: "a" } })).toBe(true);
  });
});

describe("selectBoards", () => {
  const withMessages = (...list: ChatMessage[]): State => ({
    ...opened(),
    messageIds: list.map((m) => m.id),
    messages: Object.fromEntries(list.map((m) => [m.id, m])),
  });

  it("collects boards in order and resolves extend", () => {
    const s = withMessages(
      msg("t1", "tutor", 'Look\n<board title="Forces">\nrect 1 2 3 4\n</board>\nOk?'),
      msg("u1", "user", "yes"),
      msg("t2", "tutor", "<board extend>\narrow 1 2 3 4\n</board>\n<explainer>\nstep \"a\"\n</explainer>"),
    );
    const boards = selectBoards(s);
    expect(boards.map((b) => [b.key, b.title, b.mode, b.lineage, b.source])).toEqual([
      ["t1:0", "Forces", "board", "t1:0", "rect 1 2 3 4"],
      ["t2:0", "Forces", "board", "t1:0", "rect 1 2 3 4\narrow 1 2 3 4"],
      ["t2:1", "Walkthrough", "explainer", "t2:1", 'step "a"'],
    ]);
  });

  const jpeg = (w: number, h: number) => `data:image/jpeg;base64,${btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, h, 0, w, 1, 1, 0x11, 0))}`;

  it("pins the photo a board names, counting through the chat", () => {
    // Only a JPEG's first bytes matter: 100 x 50 and 50 x 100.
    const wide = jpeg(100, 50);
    const tall = jpeg(50, 100);
    const board = (attrs: string) => `<board ${attrs}>\ncircle 1 2 3\n</board>`;
    const s = withMessages(
      msg("t0", "tutor", board('photo="1"')),
      msg("p1", "user", "this", { meta: { images: [wide] } }),
      msg("t1", "tutor", `${board('photo="1"')}\n${board("extend")}\n${board('title="Plain"')}`),
      msg("p2", "user", "and this", { meta: { images: [tall] } }),
      msg("t2", "tutor", `${board('photo="1"')}\n${board('photo="2"')}\n${board('photo="9"')}`),
    );
    const first = { url: wide, w: 1000, h: 500 };
    const second = { url: tall, w: 500, h: 1000 };
    expect(selectBoards(s).map((b) => b.photo)).toEqual([undefined, first, first, undefined, first, second, second]);
  });

  it("numbers a picture the tutor looked up after the student's photos, with its source", () => {
    const source = { name: "Wikipedia", url: "https://en.wikipedia.org/wiki/File:Brain.jpg" };
    const s = withMessages(
      msg("p1", "user", "this", { meta: { images: [jpeg(100, 50)] } }),
      msg("t1", "tutor", '<board photo="2">\n</board>\n<board photo="1">\n</board>', { meta: { images: [jpeg(50, 100)], sources: [source] } }),
    );
    expect(selectBoards(s).map((b) => [b.photo?.w, b.photo?.source])).toEqual([[500, source], [1000, undefined]]);
  });

  it("is live only while its block is still streaming", () => {
    const s = withMessages(msg("t1", "tutor", "<board>\nrect 1 2 3 4\n", { status: "streaming" }));
    expect(selectBoards(s)[0]!.live).toBe(true);
    const s2 = withMessages(msg("t1", "tutor", "<board>\nrect 1 2 3 4\n</board>\nWhat", { status: "streaming" }));
    expect(selectBoards(s2)[0]!.live).toBe(false);
  });

  it("returns the same array when a delta did not touch any board", () => {
    const t1 = msg("t1", "tutor", "<board>\nrect 1 2 3 4\n</board>\nHel", { status: "streaming" });
    const a = withMessages(t1);
    const first = selectBoards(a);
    const b = { ...a, messages: { t1: { ...t1, text: t1.text + "lo" } } };
    expect(selectBoards(b)).toBe(first);
  });
});

describe("skills", () => {
  it("parses lines leniently", () => {
    expect(parseSkillLines("Density = 2\n- Buoyancy: 3\nnot a skill\nX = 9")).toEqual([
      { name: "Density", level: 2 },
      { name: "Buoyancy", level: 3 },
    ]);
  });

  it("merges blocks by name, later levels win, first order kept", () => {
    const block = (body: string, topic?: string) => ({
      kind: "block" as const,
      tag: "skills" as const,
      attrs: (topic ? { topic } : {}) as Record<string, string | true>,
      body,
      closed: true,
      truncated: false,
      index: 0,
    });
    expect(mergeSkillBlocks([block("A = 1\nB = 0", "Ice"), block("b = 2\nC = 4")])).toEqual({
      topic: "Ice",
      skills: [
        { name: "A", level: 1 },
        { name: "B", level: 2 },
        { name: "C", level: 4 },
      ],
    });
  });

  it("selects the merged map across messages", () => {
    const s: State = {
      ...opened(),
      messageIds: ["t1", "t2"],
      messages: {
        t1: msg("t1", "tutor", '<skills topic="Ice">\nDensity = 1\n</skills>'),
        t2: msg("t2", "tutor", "<skills>\nDensity = 3\n</skills>"),
      },
    };
    expect(selectSkillMap(s)).toEqual({ topic: "Ice", skills: [{ name: "Density", level: 3 }] });
  });
});

describe("selectResults", () => {
  it("maps block refs to the submitted display", () => {
    const s: State = {
      ...opened(),
      messageIds: ["t1", "u1"],
      messages: {
        t1: msg("t1", "tutor", "<quiz>\n{}\n</quiz>"),
        u1: msg("u1", "user", "[quiz result] ...", { meta: { kind: "quiz-result", display: "Quiz: 1 of 2 right", ref: "t1:0" } }),
      },
    };
    expect(selectResults(s)).toEqual({ "t1:0": "Quiz: 1 of 2 right" });
  });
});
