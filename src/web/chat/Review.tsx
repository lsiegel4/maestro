// A short spaced-review sitting: recall the answer, reveal it, grade yourself.
// Keys: Space or Enter reveals, 1-3 grade, Esc leaves.

import { useEffect, useRef, useState } from "react";
import { REVIEW_RATINGS, type ReviewCard, type ReviewRating } from "../../shared/review";
import { untilTime } from "../lib/time";
import { endReview, gradeReviewCard } from "../store/actions";
import { useStore } from "../store/store";
import { CloseIcon } from "./icons";

export function Review({ cards }: { cards: ReviewCard[] }) {
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const revealRef = useRef<HTMLButtonElement>(null);
  const firstGradeRef = useRef<HTMLButtonElement>(null);
  const card = cards[i];

  const grade = (r: ReviewRating) => {
    if (!card || !shown) return;
    gradeReviewCard(card.id, r);
    setShown(false);
    setI(i + 1);
  };

  useEffect(() => {
    (shown ? firstGradeRef : revealRef).current?.focus();
  }, [shown, i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") return endReview();
      if (!card) return;
      if (!shown && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setShown(true);
      } else if (shown && /^[1-3]$/.test(e.key)) {
        e.preventDefault();
        grade(Number(e.key) as ReviewRating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <section className="review" aria-label="Review">
      <div className="review-top">
        <span className="review-progress">{card ? `${i + 1} of ${cards.length}` : "Review"}</span>
        <button type="button" className="icon-button tiny" aria-label="Leave review" onClick={endReview}>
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
                {REVIEW_RATINGS.map((r, k) => (
                  <button
                    key={r.rating}
                    ref={k === 0 ? firstGradeRef : undefined}
                    type="button"
                    className={`button${r.rating === 3 ? " primary" : ""}`}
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
