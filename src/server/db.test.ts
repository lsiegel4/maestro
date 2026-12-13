import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dbPath } from "./config.js";
import { Store, toSummary, type SessionRow } from "./db.js";
import { firstDue, gradeCard, newCardState } from "./review.js";

let home: string;
let store: Store;
const prevHome = process.env.MAESTRO_HOME;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "maestro-test-"));
  process.env.MAESTRO_HOME = home;
  store = new Store(dbPath());
});

afterEach(() => {
  store.close();
  rmSync(home, { recursive: true, force: true });
  if (prevHome === undefined) delete process.env.MAESTRO_HOME;
  else process.env.MAESTRO_HOME = prevHome;
});

const session = (id: string, updatedAt: number): SessionRow => ({
  id, title: "New session", provider: "claude-code", model: "haiku", effort: "off",
  createdAt: 1000, updatedAt, claudeSessionId: `claude-${id}`, claudeStarted: false,
});

describe("Store", () => {
  it("uses MAESTRO_HOME and WAL mode", () => {
    expect(dbPath()).toBe(join(home, "maestro.db"));
    const raw = (store as unknown as { db: { prepare(s: string): { get(): unknown } } }).db.prepare("PRAGMA journal_mode").get();
    expect(raw).toMatchObject({ journal_mode: "wal" });
  });

  it("round-trips sessions and messages", () => {
    store.createSession(session("a", 2000));
    store.createSession(session("b", 3000));
    expect(store.listSessions().map((s) => s.id)).toEqual(["b", "a"]);

    store.updateSession("a", { title: "Fractions", model: "sonnet", effort: "medium", claudeStarted: true, updatedAt: 4000 });
    const a = store.getSession("a")!;
    expect(a).toMatchObject({ title: "Fractions", model: "sonnet", effort: "medium", claudeStarted: true, updatedAt: 4000, claudeSessionId: "claude-a" });
    expect(toSummary(a)).not.toHaveProperty("claudeSessionId");
    expect(store.listSessions()[0]!.id).toBe("a");

    store.saveMessage({ id: "m1", sessionId: "a", role: "user", text: "hi", status: "done", createdAt: 5000, meta: { kind: "sketch", image: "data:image/png;base64,AAAA", display: "my sketch" } });
    store.saveMessage({ id: "m2", sessionId: "a", role: "tutor", text: "partial", status: "interrupted", createdAt: 5000 });
    store.saveMessage({ id: "m3", sessionId: "a", role: "tutor", text: "", status: "error", error: "Not signed in", createdAt: 6000 });
    // Upsert: a later save of the same id updates it.
    store.saveMessage({ id: "m2", sessionId: "a", role: "tutor", text: "partial text", status: "interrupted", createdAt: 5000 });

    const msgs = store.listMessages("a");
    expect(msgs.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    expect(msgs[0]).toEqual({ id: "m1", sessionId: "a", role: "user", text: "hi", status: "done", createdAt: 5000, meta: { kind: "sketch", image: "data:image/png;base64,AAAA", display: "my sketch" } });
    expect(msgs[1]).toEqual({ id: "m2", sessionId: "a", role: "tutor", text: "partial text", status: "interrupted", createdAt: 5000 });
    expect(msgs[2]!.error).toBe("Not signed in");

    store.deleteSession("a");
    expect(store.getSession("a")).toBeUndefined();
    expect(store.listMessages("a")).toEqual([]);
    expect(store.listSessions().map((s) => s.id)).toEqual(["b"]);
  });

  it("persists across reopen", () => {
    store.createSession(session("c", 1));
    store.close();
    store = new Store(dbPath());
    expect(store.getSession("c")?.claudeSessionId).toBe("claude-c");
  });
});

describe("review cards", () => {
  const DAY = 86_400_000;
  const add = (id: string, front: string, now = 5000) =>
    store.addCard({ id, sessionId: "s1", topic: "Buoyancy", front, back: "less dense", ...newCardState(now), createdAt: now });

  it("adds new cards due the next study day, skips repeats in a chat, and cascades with the chat", () => {
    store.createSession(session("s1", 1));
    expect(add("c1", "Why does ice float?")).toBe(true);
    expect(add("c2", "Why does ice float?")).toBe(false);
    expect(add("c3", "What is density?")).toBe(true);
    const tomorrow = firstDue(5000);
    expect(store.reviewCounts(10_000)).toEqual({ due: 0, total: 2, nextDue: tomorrow });
    expect(store.reviewCounts(tomorrow)).toEqual({ due: 2, total: 2, nextDue: null });
    expect(store.dueCards(tomorrow, 1).map((c) => c.id)).toHaveLength(1);
    store.deleteSession("s1");
    expect(store.reviewCounts(tomorrow)).toEqual({ due: 0, total: 0, nextDue: null });
  });

  it("starts a new study day at 4 a.m. local time", () => {
    const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime();
    expect(firstDue(at(12, 15))).toBe(at(13, 4)); // afternoon: tomorrow morning
    expect(firstDue(at(12, 23, 30))).toBe(at(13, 4)); // late night: still after the sleep
    expect(firstDue(at(13, 2))).toBe(at(13, 4)); // 2 a.m. belongs to the day before
    expect(firstDue(at(13, 4))).toBe(at(14, 4));
  });

  it("schedules a remembered card days out and a forgotten one sooner", () => {
    store.createSession(session("s1", 1));
    const now = Date.UTC(2026, 11, 12);
    add("c1", "Q1", now);
    add("c2", "Q2", now);
    const good = gradeCard(store.cardState("c1")!, 3, now);
    const again = gradeCard(store.cardState("c2")!, 1, now);
    store.updateCard("c1", good.state, good.due);
    store.updateCard("c2", again.state, again.due);
    expect(good.due - now).toBeGreaterThanOrEqual(DAY);
    expect(again.due).toBeLessThan(good.due);
    const counts = store.reviewCounts(now);
    expect(counts.due).toBe(0);
    expect(counts.nextDue).toBe(again.due);
    // A second success pushes the card further out.
    const good2 = gradeCard(good.state, 3, good.due);
    expect(good2.due - good.due).toBeGreaterThan(good.due - now);
  });
});
