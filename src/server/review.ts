// FSRS scheduling for review cards. Card state is stored as JSON next to each card.
import { createEmptyCard, fsrs, Rating, type Card, type CardInput, type Grade } from "ts-fsrs";
import type { ReviewRating } from "../shared/review.js";

// Day-level intervals only: reviews happen between lessons, not minutes apart.
const scheduler = fsrs({ enable_fuzz: true, enable_short_term: false });

const GRADE: Record<ReviewRating, Grade> = { 1: Rating.Again, 2: Rating.Hard, 3: Rating.Good };

/** A new card is due right away. */
export function newCardState(now: number): { state: string; due: number } {
  const card = createEmptyCard(now);
  return { state: JSON.stringify(card), due: card.due.getTime() };
}

export function gradeCard(state: string, rating: ReviewRating, now: number): { state: string; due: number } {
  const card = JSON.parse(state) as CardInput;
  const next: Card = scheduler.next(card, now, GRADE[rating]).card;
  return { state: JSON.stringify(next), due: next.due.getTime() };
}
