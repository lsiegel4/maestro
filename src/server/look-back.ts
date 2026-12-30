// Look-backs: 7, 30 and 90 days after an idea's first review, the student gets the very same
// question again, then sees their two answers side by side. This picks which idea is next.

import { LOOK_BACK_DAYS, type ReviewOutcome, type Situation } from "../shared/review.js";
import { studyDay } from "./review.js";

/** An idea's first review, and how far its look-backs have got. */
export interface FirstReview {
  cardId: string;
  at: number;
  situation: Situation;
  /** Not stored for the earliest reviews. */
  needs?: string;
  /** What they typed first; "" is "I don't remember". */
  answer: string;
  /** Unset when they left before finishing. */
  outcome?: ReviewOutcome;
  /** Its latest finished look-back: which one (7, 30 or 90) and when. */
  lastDay?: number;
  lastAt?: number;
}

export interface LookBack extends FirstReview {
  day: number;
}

/** A late look-back isn't followed right away by the next one. */
const MIN_GAP = 7;

/** Which look-back an idea is ready for, if any. A missed one is skipped, not caught up on. */
function readyFor(f: FirstReview, today: number): number | undefined {
  const age = today - studyDay(f.at);
  const day = LOOK_BACK_DAYS.findLast((d) => age >= d);
  if (!day || (f.lastDay ?? 0) >= day) return undefined;
  if (f.lastAt !== undefined && today - studyDay(f.lastAt) < MIN_GAP) return undefined;
  return day;
}

/** At most one a day: first an idea that wasn't right the first time (the two answers differ most),
 *  then the oldest. */
export function pickLookBack(firsts: FirstReview[], now: number): LookBack | undefined {
  const today = studyDay(now);
  if (firsts.some((f) => f.lastAt !== undefined && studyDay(f.lastAt) === today)) return undefined;
  let best: LookBack | undefined;
  for (const f of firsts) {
    const day = readyFor(f, today);
    if (!day) continue;
    const better = !best || (f.outcome === "got") < (best.outcome === "got") || ((f.outcome === "got") === (best.outcome === "got") && f.at < best.at);
    if (better) best = { ...f, day };
  }
  return best;
}
