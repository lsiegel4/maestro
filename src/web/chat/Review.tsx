// A short spaced-review sitting: recall the answer, reveal it, grade yourself.
// Keys: Space or Enter reveals, 1-3 grade (1-2 in practice), Esc leaves.
// Practice (from the Cards screen) looks the same but never moves the review schedule.

import { useEffect, useRef, useState } from "react";
import { REVIEW_RATINGS, type ReviewCard, type ReviewRating } from "../../shared/review";
import { untilTime } from "../lib/time";
import { endPractice, endReview, gradeReviewCard, startPractice } from "../store/actions";
import { useStore } from "../store/store";
import { CloseIcon } from "./icons";

/** Practice only keeps score, so two answers are enough. */
const PRACTICE_RATINGS: { rating: ReviewRating; label: string }[] = [
  { rating: 1, label: "Missed it" },
  { rating: 2, label: "Got it" },
];

export function Review({ cards, practice = false }: { cards: ReviewCard[]; practice?: boolean }) {
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [missed, setMissed] = useState<ReviewCard[]>([]);
  const revealRef = useRef<HTMLButtonElement>(null);
  const firstGradeRef = useRef<HTMLButtonElement>(null);
  const card = cards[i];
  const ratings = practice ? PRACTICE_RATINGS : REVIEW_RATINGS;
  const top = practice ? PRACTICE_RATINGS.length : REVIEW_RATINGS.length;
  const leave = practice ? endPractice : endReview;

  const grade = (r: ReviewRating) => {
    if (!card || !shown) return;
    if (!practice) gradeReviewCard(card.id, r);
    else if (r === 1) setMissed([...missed, card]);
    setShown(false);
    setI(i + 1);
  };

  useEffect(() => {
    (shown ? firstGradeRef : revealRef).current?.focus();
  }, [shown, i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") return leave();
      if (!card) return;
      if (!shown && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setShown(true);
      } else if (shown && /^[1-9]$/.test(e.key) && Number(e.key) <= top) {
        e.preventDefault();
        grade(Number(e.key) as ReviewRating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const label = practice ? "Practice" : "Review";
  return (
    <section className="review" aria-label={label}>
      <div className="review-top">
        <span className="review-progress">
          {card ? `${practice ? "Practice · " : ""}${i + 1} of ${cards.length}` : label}
          {practice && <span className="review-pill">Doesn’t change your schedule</span>}
        </span>
        <button type="button" className="icon-button tiny" aria-label={`Leave ${label.toLowerCase()}`} onClick={leave}>
          <CloseIcon />
        </button>
      </div>
      {card ? (
        <div className="review-card" key={card.id}>
          <p className="review-topic">{card.topic}</p>
          <p className="review-front">{card.front}</p>
          {shown ? (
            <>
              <p className="review-back">{card.back}</p>
              <div className="review-actions" role="group" aria-label="How did it go?">
                {ratings.map((r, k) => (
                  <button
                    key={r.rating}
                    ref={k === 0 ? firstGradeRef : undefined}
                    type="button"
                    className={`button${r.rating === top ? " primary" : ""}`}
                    aria-keyshortcuts={String(r.rating)}
                    onClick={() => grade(r.rating)}
                  >
                    {r.label}
                    <kbd>{r.rating}</kbd>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="review-hint">Answer it in your head first.</p>
              <div className="review-actions">
                <button ref={revealRef} type="button" className="button primary" aria-keyshortcuts="Space" onClick={() => setShown(true)}>
                  Show answer
                </button>
              </div>
            </>
          )}
        </div>
      ) : practice ? (
        <PracticeDone count={cards.length} missed={missed} />
      ) : (
        <ReviewDone count={cards.length} />
      )}
    </section>
  );
}

function ReviewDone({ count }: { count: number }) {
  const review = useStore((s) => s.review);
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => doneRef.current?.focus(), []);
  const next = review?.due ? "More cards are due." : review?.nextDue ? `Next review ${untilTime(review.nextDue)}.` : "";
  return (
    <div className="review-card">
      <p className="review-front">{count ? `Done: ${count} ${count === 1 ? "card" : "cards"} reviewed.` : "Nothing is due right now."}</p>
      {next && <p className="review-hint">{next}</p>}
      <div className="review-actions">
        <button ref={doneRef} type="button" className="button primary" onClick={endReview}>
          Back
        </button>
      </div>
    </div>
  );
}

function PracticeDone({ count, missed }: { count: number; missed: ReviewCard[] }) {
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => firstRef.current?.focus(), []);
  const n = missed.length;
  return (
    <div className="review-card">
      <p className="review-front">
        You got {count - n} of {count}.
      </p>
      <div className="review-actions">
        {n > 0 && (
          <button ref={firstRef} type="button" className="button primary" onClick={() => startPractice(missed)}>
            Practice the {n === 1 ? "one" : n} you missed
          </button>
        )}
        <button ref={n > 0 ? undefined : firstRef} type="button" className={`button${n > 0 ? "" : " primary"}`} onClick={endPractice}>
          Back to cards
        </button>
      </div>
    </div>
  );
}
