// Spaced review: recall cards the tutor saves with a <remember> block, scheduled with FSRS.

export interface ReviewCard {
  id: string;
  topic: string;
  front: string;
  back: string;
}

/** Student's self-grade after seeing the answer: forgot, hard, got it. */
export type ReviewRating = 1 | 2 | 3;

export const REVIEW_RATINGS: { rating: ReviewRating; label: string }[] = [
  { rating: 1, label: "Forgot" },
  { rating: 2, label: "Hard" },
  { rating: 3, label: "Got it" },
];

/** Cards in one review sitting: about a minute and a half. */
export const REVIEW_BATCH = 8;

const MAX_FIELD = 500;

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
