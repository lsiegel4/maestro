import { describe, expect, it } from "vitest";
import type { CardInfo } from "../../shared/review";
import { cardMeta, cardsOfTopics, defaultGroupName, groupTopics, topicMeta } from "./cards";

const DAY = 86_400_000;
const now = new Date(2026, 11, 20, 12).getTime();
const card = (id: string, topic: string, due = now - 1, forgot = false): CardInfo => ({ id, topic, front: `Q ${id}`, back: `A ${id}`, due, forgot });

describe("groupTopics", () => {
  it("merges topics whatever their case, newest first, paused last", () => {
    const cards = [card("1", "Recursion"), card("2", "Wine basics"), card("3", " recursion "), card("4", "Spanish"), card("5", "Big-O")];
    const topics = groupTopics(cards, ["spanish"]);
    expect(topics.map((t) => [t.name, t.cards.map((c) => c.id), t.paused])).toEqual([
      ["Big-O", ["5"], false],
      ["Recursion", ["1", "3"], false],
      ["Wine basics", ["2"], false],
      ["Spanish", ["4"], true],
    ]);
  });
});

describe("cardsOfTopics", () => {
  it("picks every card of the named topics", () => {
    const cards = [card("1", "Recursion"), card("2", "Wine"), card("3", "RECURSION")];
    expect(cardsOfTopics(cards, ["recursion"]).map((c) => c.id)).toEqual(["1", "3"]);
  });
});

describe("topicMeta and cardMeta", () => {
  it("says how many are up for review, when the next one is, or that the topic is paused", () => {
    expect(topicMeta([card("1", "T"), card("2", "T", now + 3 * DAY)], false, now)).toBe("2 cards · 1 up for review");
    expect(topicMeta([card("1", "T", now + DAY)], false, now)).toBe("1 card · next review tomorrow");
    expect(topicMeta([card("1", "T")], true, now)).toBe("1 card · paused, not in your warm-up");
    expect(topicMeta([], false, now)).toBe("0 cards");
    expect(cardMeta(card("1", "T"), false, now)).toBe("Up for review");
    expect(cardMeta(card("1", "T", now + 3 * DAY), false, now)).toBe("Next review in 3 days");
    expect(cardMeta(card("1", "T"), true, now)).toBe("Paused");
  });
});

describe("defaultGroupName", () => {
  it("joins topic names and cuts long ones to fit", () => {
    expect(defaultGroupName(["Recursion", "Big-O"])).toBe("Recursion + Big-O");
    const long = defaultGroupName(["A very long topic name about things", "Another very long topic name"]);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
  });
});
