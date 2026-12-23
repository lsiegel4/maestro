import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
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

  it("adds new cards due the next study day, skips repeats in a chat, and keeps them when the chat goes", () => {
    store.createSession(session("s1", 1));
    expect(add("c1", "Why does ice float?")).toBe(true);
    expect(add("c2", "Why does ice float?")).toBe(false);
    expect(add("c3", "What is density?")).toBe(true);
    const tomorrow = firstDue(5000);
    expect(store.reviewCounts(10_000)).toEqual({ due: 0, total: 2, nextDue: tomorrow });
    expect(store.reviewCounts(tomorrow)).toEqual({ due: 2, total: 2, nextDue: null });
    expect(store.dueCards(tomorrow, 1).map((c) => c.id)).toHaveLength(1);
    store.deleteSession("s1");
    expect(store.reviewCounts(tomorrow)).toEqual({ due: 2, total: 2, nextDue: null });
    expect(store.allCards().map((c) => c.front)).toEqual(["Why does ice float?", "What is density?"]);
    expect(store.forgottenCards()).toEqual([]);
  });

  it("moves cards from an older database to the keep-when-the-chat-goes table", () => {
    store.close();
    const old = new DatabaseSync(dbPath());
    old.exec("DROP TABLE cards");
    old.exec(`CREATE TABLE cards (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      topic TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, state TEXT NOT NULL,
      due INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE (session_id, front))`);
    old.close();
    store = new Store(dbPath());
    store.createSession(session("s1", 1));
    add("c1", "Why does ice float?");
    store.updateCard("c1", store.cardState("c1")!, 7, 1);
    store.close();
    store = new Store(dbPath());
    store.deleteSession("s1");
    expect(store.allCards()).toEqual([{ id: "c1", topic: "Buoyancy", front: "Why does ice float?", back: "less dense", due: 7, forgot: true }]);
    expect(store.dueCards(10, 8).map((c) => c.id)).toEqual(["c1"]);
  });

  it("leaves a paused topic out of the warm-up, whatever its case, until it comes back", () => {
    store.createSession(session("s1", 1));
    add("c1", "Q1");
    store.addCard({ id: "c2", sessionId: "s1", topic: "Recursion", front: "Q2", back: "A", ...newCardState(5000), createdAt: 5000 });
    store.updateCard("c1", store.cardState("c1")!, 100, 1);
    const later = firstDue(5000);
    store.setTopicPaused("  buoyancy ", true, 9);
    expect(store.pausedTopics()).toEqual(["buoyancy"]);
    expect(store.dueCards(later, 8).map((c) => c.id)).toEqual(["c2"]);
    expect(store.reviewCounts(later)).toEqual({ due: 1, total: 1, nextDue: null });
    expect(store.forgottenCards()).toEqual([]);
    expect(store.allCards()).toHaveLength(2);
    store.setTopicPaused("Buoyancy", false, 10);
    expect(store.dueCards(later, 8).map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("marks a topic mastered and pauses its cards, finding them under a close name", () => {
    store.createSession(session("s1", 1));
    add("c1", "Q1"); // topic "Buoyancy"
    store.setTopicMastered("Why things float", "s1", 7);
    expect(store.masteredTopics()).toEqual({ buoyancy: 7 });
    expect(store.pausedTopics()).toEqual(["buoyancy"]);
    // Two card topics in the chat: no guessing.
    store.addCard({ id: "c2", sessionId: "s1", topic: "Density", front: "Q2", back: "A", ...newCardState(5), createdAt: 5 });
    store.setTopicMastered("Pressure", "s1", 8);
    store.setTopicMastered(" density", "s1", 9);
    store.setTopicPaused("Density", false, 10);
    expect(store.masteredTopics()).toEqual({ buoyancy: 7, pressure: 8, density: 9 });
    expect(store.pausedTopics()).toEqual(["buoyancy", "pressure"]);
  });

  it("edits a card's wording without moving it, and deletes one card", () => {
    store.createSession(session("s1", 1));
    add("c1", "Q1");
    add("c2", "Q2");
    const due = store.allCards()[0]!.due;
    expect(store.editCard("c1", "New question?", "New answer.")).toBe(true);
    expect(store.allCards()[0]).toMatchObject({ front: "New question?", back: "New answer.", due });
    expect(store.editCard("c1", "Q2", "same question as c2")).toBe(false);
    store.deleteCard("c2");
    expect(store.allCards().map((c) => c.id)).toEqual(["c1"]);
  });

  it("saves and deletes groups of topics", () => {
    store.saveGroup({ id: "g1", name: "Exam 1", topics: ["Recursion", "Big-O"], createdAt: 1 });
    store.saveGroup({ id: "g2", name: "Wine", topics: ["Wine basics"], createdAt: 2 });
    expect(store.groups()).toEqual([
      { id: "g1", name: "Exam 1", topics: ["Recursion", "Big-O"] },
      { id: "g2", name: "Wine", topics: ["Wine basics"] },
    ]);
    store.deleteGroup("g1");
    expect(store.groups().map((g) => g.id)).toEqual(["g2"]);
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
