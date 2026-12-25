// The Cards screen's bookkeeping: cards by topic, the line under each topic, group names.

import { MAX_GROUP_NAME, topicKey, type CardInfo } from "../../shared/review";
import { untilTime } from "./time";

export interface Topic {
  key: string;
  /** As the first card spelled it. */
  name: string;
  cards: CardInfo[];
  paused: boolean;
  /** When the student passed its mastery check. */
  masteredAt?: number;
}

/** Cards grouped by topic (case and spacing ignored): newest topics first, paused ones last. */
export function groupTopics(cards: CardInfo[], paused: string[], mastered: Record<string, number> = {}): Topic[] {
  const pausedKeys = new Set(paused);
  const byKey = new Map<string, Topic & { latest: number }>();
  cards.forEach((c, i) => {
    const key = topicKey(c.topic);
    let t = byKey.get(key);
    if (!t) byKey.set(key, (t = { key, name: c.topic.trim(), cards: [], paused: pausedKeys.has(key), masteredAt: mastered[key], latest: 0 }));
    t.cards.push(c);
    t.latest = i;
  });
  return [...byKey.values()]
    .sort((a, b) => Number(a.paused) - Number(b.paused) || b.latest - a.latest)
    .map(({ latest: _latest, ...t }) => t);
}

/** The cards of the given topics, in list order. */
export function cardsOfTopics(cards: CardInfo[], topics: string[]): CardInfo[] {
  const keys = new Set(topics.map(topicKey));
  return cards.filter((c) => keys.has(topicKey(c.topic)));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "8 cards · 3 up for review", "6 cards · next review in 3 days", "5 cards · paused, not in your warm-up". */
export function topicMeta(cards: CardInfo[], paused: boolean, now: number): string {
  const count = plural(cards.length, "card");
  if (!cards.length) return count;
  if (paused) return `${count} · paused, not in your warm-up`;
  const up = cards.filter((c) => c.due <= now).length;
  if (up) return `${count} · ${up} up for review`;
  const next = Math.min(...cards.map((c) => c.due));
  return `${count} · next review ${untilTime(next, now)}`;
}

export function cardMeta(card: CardInfo, paused: boolean, now: number): string {
  if (paused) return "Paused";
  return card.due <= now ? "Up for review" : `Next review ${untilTime(card.due, now)}`;
}

/** A starting name for a saved group: its topics joined, cut to fit. */
export function defaultGroupName(names: string[]): string {
  const name = names.join(" + ");
  return name.length <= MAX_GROUP_NAME ? name : `${name.slice(0, MAX_GROUP_NAME - 1).trimEnd()}…`;
}
