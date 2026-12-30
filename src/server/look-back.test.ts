import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store, type ReviewRow } from "./db.js";
import { pickLookBack, type FirstReview } from "./look-back.js";
import { newCardState, studyDay } from "./review.js";

const DAY = 86_400_000;
const NOW = new Date(2027, 2, 10, 15).getTime();
const first = (cardId: string, daysAgo: number, over: Partial<FirstReview> = {}): FirstReview => ({ cardId, at: NOW - daysAgo * DAY, situation: { text: "Q?" }, answer: "a", outcome: "got", ...over });
const pick = (...f: FirstReview[]) => {
  const p = pickLookBack(f, NOW);
  return p && `${p.cardId}@${p.day}`;
};

describe("studyDay", () => {
  it("turns over at 4 a.m.", () => {
    const at = (d: number, h: number) => studyDay(new Date(2027, 2, d, h).getTime());
    expect(at(11, 3)).toBe(at(10, 5));
    expect(at(11, 4)).toBe(at(10, 5) + 1);
  });
});

describe("pickLookBack", () => {
  it("comes on day 7, 30 and 90, counting from the first review", () => {
    expect(pick(first("a", 6))).toBeUndefined();
    expect(pick(first("a", 7))).toBe("a@7");
    expect(pick(first("a", 29, { lastDay: 7, lastAt: NOW - 20 * DAY }))).toBeUndefined();
    expect(pick(first("a", 30, { lastDay: 7, lastAt: NOW - 20 * DAY }))).toBe("a@30");
    expect(pick(first("a", 95, { lastDay: 30, lastAt: NOW - 60 * DAY }))).toBe("a@90");
    expect(pick(first("a", 400, { lastDay: 90, lastAt: NOW - 300 * DAY }))).toBeUndefined();
  });
  it("skips ones they were away for, and leaves a week between two", () => {
    expect(pick(first("a", 45))).toBe("a@30");
    expect(pick(first("a", 31, { lastDay: 7, lastAt: NOW - 3 * DAY }))).toBeUndefined();
  });
  it("puts an idea that was wrong the first time ahead, then the oldest", () => {
    expect(pick(first("old", 20), first("wrong", 8, { outcome: "missed" }), first("nudged", 9, { outcome: "nudged" }))).toBe("nudged@7");
    expect(pick(first("a", 8), first("b", 20))).toBe("b@7");
  });
  it("gives one a day", () => {
    expect(pick(first("a", 8), first("b", 40, { lastDay: 30, lastAt: NOW - 3_600_000 }))).toBeUndefined();
  });
});

describe("Store.firstReviews", () => {
  let dir: string;
  let store: Store;
  const review = (id: string, over: Partial<ReviewRow> = {}) =>
    store.saveReview({ id, cardId: "c", at: 1000, situation: { text: "First?" }, needs: "x", answers: ["one", "two"], outcome: "nudged", practice: false, ...over });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "maestro-look-"));
    store = new Store(join(dir, "t.db"));
    store.createSession({ id: "s", title: "T", provider: "claude-code", model: "sonnet", effort: "off", createdAt: 1, updatedAt: 1, claudeSessionId: "x", claudeStarted: false });
    store.addCard({ id: "c", sessionId: "s", topic: "Tides", front: "Q", back: "A", ...newCardState(1), createdAt: 1 });
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("finds the first real review and the latest finished look-back", () => {
    review("p", { at: 500, practice: true });
    review("r1");
    review("r2", { at: 2000, situation: { text: "Second?" } });
    review("l1", { at: 3000, lookBack: 7, outcome: "got" });
    review("l2", { at: 4000, lookBack: 30, outcome: undefined });
    expect(store.firstReviews()).toEqual([{ cardId: "c", at: 1000, situation: { text: "First?" }, needs: "x", answer: "one", outcome: "nudged", lastDay: 7, lastAt: 3000 }]);
    // A look-back repeats an old situation: it isn't a new one to steer clear of.
    expect(store.usedSituations("c", 9)).toEqual(["Second?", "First?", "First?"]);
    store.setTopicPaused("tides", true, 1);
    expect(store.firstReviews()).toEqual([]);
  });

  it("adds the new columns to a database from before look-backs", () => {
    store.close();
    const db = new DatabaseSync(join(dir, "t.db"));
    db.exec("ALTER TABLE reviews DROP COLUMN needs; ALTER TABLE reviews DROP COLUMN look_back;");
    db.exec(`INSERT INTO reviews (id, card_id, at, situation, answers, outcome, practice) VALUES ('old', 'c', 5, '{"text":"Old?"}', '[""]', 'missed', 0)`);
    db.close();
    store = new Store(join(dir, "t.db"));
    expect(store.firstReviews()).toEqual([{ cardId: "c", at: 5, situation: { text: "Old?" }, answer: "", outcome: "missed" }]);
  });
});
