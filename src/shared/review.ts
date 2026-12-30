// Spaced review: ideas the tutor saves with a <remember> block, scheduled with FSRS. Each time one
// comes back, it is inside a new situation the tutor writes, and the tutor judges the answer.

export interface ReviewCard {
  id: string;
  topic: string;
  front: string;
  back: string;
}

/** A card as the Cards screen lists it. */
export interface CardInfo extends ReviewCard {
  /** When it next comes up in the warm-up review. */
  due: number;
  /** Not remembered, or missed, at its latest review. */
  forgot: boolean;
}

/** A set of topics the student saved to practice together. */
export interface CardGroup {
  id: string;
  name: string;
  topics: string[];
}

/** Topics match whatever their case or spacing, so two chats on "Recursion" share one group. */
export const topicKey = (topic: string): string => topic.trim().toLowerCase();

/** For the schedule: forgot, needed help, got it. */
export type ReviewRating = 1 | 2 | 3;

/** Something the student hasn't seen before, where a saved idea settles the question. */
export interface Situation {
  text: string;
  /** Chalkboard commands or a few lines of code, when seeing it helps. Never both. */
  board?: string;
  code?: string;
}

/** got: right the first time. nudged: right after one nudge. forgot: right, but only after being
 *  shown the idea. missed: not right after two tries. */
export type ReviewOutcome = "got" | "nudged" | "forgot" | "missed";

export const OUTCOME_RATING: Record<ReviewOutcome, ReviewRating> = { got: 3, nudged: 2, forgot: 1, missed: 1 };

/** One step of talking a missed idea through. `said`: the student's words ("" is "I'm not sure"), or
 *  nothing when the tutor opens the talk. */
export interface TalkTurn {
  said?: string;
  reply: string;
}

/** Ideas in one sitting: about four minutes of thinking and typing. */
export const REVIEW_BATCH = 3;

/** Days after an idea's first review when its first question comes back once more. */
export const LOOK_BACK_DAYS = [7, 30, 90];

export const MAX_ANSWER = 4000;

export const MAX_FIELD = 500;
export const MAX_TOPIC = 200; // a topic falls back to the chat title (up to 200)
export const MAX_GROUP_NAME = 60;
export const MAX_GROUP_TOPICS = 50;

/**
 * The body of a <remember> block: "Q: ..." then "A: ..." lines, one pair per card.
 * A question without an answer is dropped; continuation lines join the field above.
 */
export function parseRememberCards(body: string): { front: string; back: string }[] {
  const cards: { front: string; back: string }[] = [];
  let q = "";
  let a: string | null = null;
  const flush = () => {
    if (q && a) cards.push({ front: q.slice(0, MAX_FIELD), back: a.slice(0, MAX_FIELD) });
    q = "";
    a = null;
  };
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(Q|A)\s*[:.)]\s*(.*)$/i.exec(line);
    if (m && m[1]!.toUpperCase() === "Q") {
      flush();
      q = m[2]!.trim();
    } else if (m) {
      if (q) a = m[2]!.trim();
    } else if (a !== null) a += ` ${line}`;
    else if (q) q += ` ${line}`;
  }
  flush();
  return cards.filter((c) => c.front && c.back);
}
