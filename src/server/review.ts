// FSRS scheduling for review cards. Card state is stored as JSON next to each card.
import { createEmptyCard, fsrs, Rating, type Card, type CardInput, type Grade } from "ts-fsrs";
import type { ReviewRating } from "../shared/review.js";

// Day-level intervals only: reviews happen between lessons, not minutes apart.
const scheduler = fsrs({ enable_fuzz: true, enable_short_term: false });

const GRADE: Record<ReviewRating, Grade> = { 1: Rating.Again, 2: Rating.Hard, 3: Rating.Good };

/** A study day starts at 4 a.m. local time, so a late-night session still counts as that day. */
const DAY_START_HOUR = 4;

/** When a new card first comes up: the start of the next study day. Recalling it after a
 *  night's sleep, not minutes later, is what builds long-term memory. */
export function firstDue(now: number): number {
  const d = new Date(now);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), DAY_START_HOUR);
  if (start.getTime() <= now) start.setDate(start.getDate() + 1);
  return start.getTime();
}

/** The study day a moment belongs to, as a day number. */
export function studyDay(t: number): number {
  const d = new Date(t);
  d.setHours(d.getHours() - DAY_START_HOUR);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

export function newCardState(now: number): { state: string; due: number } {
  const due = firstDue(now);
  const card = { ...createEmptyCard(now), due: new Date(due) };
  return { state: JSON.stringify(card), due };
}

export function gradeCard(state: string, rating: ReviewRating, now: number): { state: string; due: number } {
  const card = JSON.parse(state) as CardInput;
  const next: Card = scheduler.next(card, now, GRADE[rating]).card;
  return { state: JSON.stringify(next), due: next.due.getTime() };
}
