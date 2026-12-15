import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store, type SessionRow } from "./db.js";
import { collectHistory, historyNote, type TopicHistory } from "./history.js";
import { gradeCard, newCardState } from "./review.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 14, 12);
let dir: string;
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "maestro-history-"));
  store = new Store(join(dir, "maestro.db"));
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

let n = 0;
function chat(id: string, title: string, at: number, ...tutorTexts: string[]): void {
  const row: SessionRow = { id, title, provider: "claude-code", model: "sonnet", effort: "off", createdAt: at, updatedAt: at, claudeSessionId: `c-${id}`, claudeStarted: true };
  store.createSession(row);
  store.saveMessage({ id: `u-${id}`, sessionId: id, role: "user", text: "hi", status: "done", createdAt: at });
  for (const text of tutorTexts) store.saveMessage({ id: `m${n++}`, sessionId: id, role: "tutor", text, status: "done", createdAt: at + n });
}

function card(id: string, sessionId: string, front: string, rating?: 1 | 2 | 3): void {
  const s = newCardState(NOW - 5 * DAY);
  store.addCard({ id, sessionId, topic: "Card topic", front, back: "b", ...s, createdAt: NOW - 5 * DAY });
  if (rating) {
    const next = gradeCard(s.state, rating, NOW - DAY);
    store.updateCard(id, next.state, next.due, rating);
  }
}

describe("collectHistory", () => {
  it("merges each topic's skill maps across chats, later levels and notes winning", () => {
    chat("old", "Recursion 1", NOW - 10 * DAY, '<skills topic="Recursion">\nBase case = 2\nTracing calls = 1 (forgets the return)\n</skills>');
    chat("new", "Recursion 2", NOW - 2 * DAY, '<skills topic="recursion">\ntracing calls = 3\nMemoization = 1\n</skills>');
    chat("ice", "Why does ice float?", NOW - 5 * DAY, "No map here, but\n<skills>\nDensity = 4 (says lighter for less dense)\n</skills>");
    chat("none", "Fed rates", NOW - DAY, "Just prose.");

    const h = collectHistory(store);
    expect(h.map((t) => t.topic)).toEqual(["Recursion", "Why does ice float?"]);
    expect(h[0]).toMatchObject({
      at: NOW - 2 * DAY,
      skills: [
        { name: "Base case", level: 2 },
        { name: "Tracing calls", level: 3 },
        { name: "Memoization", level: 1 },
      ],
    });
    expect(h[0]!.skills[1]!.note).toBeUndefined();
    expect(h[1]!.skills).toEqual([{ name: "Density", level: 4, note: "says lighter for less dense" }]);
  });

  it("leaves out the current chat, unfinished maps and chats without one", () => {
    chat("cur", "Now", NOW, '<skills topic="Now">\nA = 1\n</skills>');
    chat("cut", "Cut off", NOW, '<skills topic="Cut">\nA = 1');
    expect(collectHistory(store, "cur")).toEqual([]);
  });

  it("adds cards forgotten at their latest review, under the chat's topic", () => {
    chat("r", "Recursion chat", NOW - DAY, '<skills topic="Recursion">\nBase case = 3\n</skills>');
    chat("x", "Untracked chat", NOW - 3 * DAY);
    card("c1", "r", "What stops a recursion?", 1);
    card("c2", "r", "Remembered one", 3);
    card("c3", "r", "Never reviewed");
    card("c4", "x", "Forgotten elsewhere", 1);
    card("c5", "r", "Forgot, then got it", 1);
    const s5 = newCardState(NOW);
    store.updateCard("c5", s5.state, s5.due, 3);

    const h = collectHistory(store);
    expect(h.map((t) => [t.topic, t.forgot])).toEqual([
      ["Recursion", ["What stops a recursion?"]],
      ["Card topic", ["Forgotten elsewhere"]],
    ]);
  });
});

describe("Store upgrade", () => {
  it("adds the last_rating column to a database made before it existed", () => {
    const raw = (s: Store) => (s as unknown as { db: { exec(sql: string): void } }).db;
    raw(store).exec("ALTER TABLE cards DROP COLUMN last_rating");
    store.close();
    store = new Store(join(dir, "maestro.db"));
    chat("r", "R", NOW);
    card("c1", "r", "Q?", 1);
    expect(store.forgottenCards()).toEqual([{ sessionId: "r", topic: "Card topic", front: "Q?" }]);
  });
});

describe("historyNote", () => {
  const topic = (name: string, daysAgo: number, extra: Partial<TopicHistory> = {}): TopicHistory => ({
    topic: name,
    at: NOW - daysAgo * DAY - 1000,
    skills: [{ name: "Skill", level: 3 }],
    forgot: [],
    ...extra,
  });

  it("is empty with no history", () => {
    expect(historyNote([], NOW)).toBe("");
  });

  it("lists topics with age, levels, notes and forgotten cards", () => {
    const note = historyNote(
      [
        topic("Recursion", 0, { skills: [{ name: "Base case", level: 4 }, { name: "Tracing calls", level: 2, note: "loses track of returns" }], forgot: ["What stops it?"] }),
        topic("Ice", 1),
        topic("WW1", 20, { skills: [], forgot: ["Who was shot?"] }),
        topic("Old", 90),
      ],
      NOW,
    );
    expect(note).toBe(
      [
        "[history] What the student learned in earlier chats (skill levels 0-5, most recent first):",
        '- Recursion, today: Base case 4; Tracing calls 2 (loses track of returns). Forgot in review: "What stops it?"',
        "- Ice, yesterday: Skill 3",
        '- WW1, 3 weeks ago. Forgot in review: "Who was shot?"',
        "- Old, 3 months ago: Skill 3",
      ].join("\n"),
    );
  });

  it("keeps to 6 topics and about 1500 characters", () => {
    const many = Array.from({ length: 10 }, (_, i) => topic(`T${i}`, i));
    expect(historyNote(many, NOW).split("\n")).toHaveLength(7);
    const long = Array.from({ length: 6 }, (_, i) =>
      topic(`T${i}`, i, { skills: Array.from({ length: 8 }, (_, j) => ({ name: `Skill ${j}`, level: 2, note: "x".repeat(30) })) }),
    );
    const note = historyNote(long, NOW);
    expect(note.length).toBeLessThanOrEqual(1500);
    expect(note.split("\n").length).toBeGreaterThan(1);
  });
});
