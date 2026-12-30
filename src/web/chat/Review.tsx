// A review sitting: each idea comes back inside a situation the student hasn't seen. They type
// (or say) what they think, the tutor judges it, and there is one nudge if it isn't there yet. After a
// miss they can talk it through for as long as they like; the schedule doesn't change.
// Practice (from the Cards screen) works the same but never moves the review schedule.
// Keys: Enter sends or goes on, Shift+Enter starts a new line, Esc leaves (when nothing is typed).

import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { LOOK_BACK_DAYS, MAX_ANSWER, REVIEW_BATCH, type ReviewCard, type ReviewOutcome, type Situation, type TalkTurn } from "../../shared/review";
import { Md, MdInline } from "../blocks/Md";
import { agoTime, untilTime } from "../lib/time";
import { answerIdea, endPractice, endReview, prepareIdeas, startPractice, startReview, talkIdea } from "../store/actions";
import { useStore, type Ask } from "../store/store";
import { useVoiceInput, MicButton } from "./Voice";

/** Most situations have no drawing, and the start screen shouldn't wait for the board's code. */
const Board = lazy(() => import("../board/Board").then((m) => ({ default: m.Board })));

const solved = (o: ReviewOutcome | undefined) => o === "got" || o === "nudged";

/** `rest`: cards of a practice round that come after this sitting. */
export function Review({ cards, practice = false, rest = [] }: { cards: ReviewCard[]; practice?: boolean; rest?: ReviewCard[] }) {
  const [i, setI] = useState(0);
  const card = cards[i];
  const ask = useStore((s) => (card ? s.asks[card.id] : undefined));
  const leave = practice ? endPractice : endReview;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target instanceof HTMLTextAreaElement && e.target.value.trim()) return;
      leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);

  return (
    <section className="review" aria-label={practice ? "Practice" : "Review"}>
      {card && (
        <div className="review-top">
          <span className="review-progress">
            {practice && "Practice · "}
            {i + 1} of {cards.length}
            {practice && <span className="review-pill">Doesn’t change your schedule</span>}
          </span>
          <button type="button" className="text-button" onClick={leave}>
            Stop for now
          </button>
        </div>
      )}
      {card ? (
        <Idea key={card.id} card={card} ask={ask} practice={practice} last={i + 1 === cards.length} onNext={() => setI(i + 1)} />
      ) : practice ? (
        <PracticeDone cards={cards} rest={rest} />
      ) : (
        <ReviewDone cards={cards} />
      )}
    </section>
  );
}

function Idea({ card, ask, practice, last, onNext }: { card: ReviewCard; ask: Ask | undefined; practice: boolean; last: boolean; onNext(): void }) {
  if (!ask?.situation) {
    return ask?.failed ? (
      <div className="review-card" role="alert">
        <p className="review-line">{ask.failed}</p>
        <div className="review-actions">
          <button type="button" className="button primary" autoFocus onClick={() => prepareIdeas([card.id], practice)}>
            Try again
          </button>
        </div>
      </div>
    ) : (
      <p className="review-wait" role="status">
        Finding somewhere new for this idea…
      </p>
    );
  }
  const { situation, tries, nudge, result, lookBack } = ask;
  if (lookBack && result?.then) return <ThenAndNow card={card} ask={ask} last={last} onNext={onNext} />;
  return (
    <div className="review-card">
      {lookBack && !tries.length && <p className="review-kicker">You first answered this {agoTime(lookBack.at)}. Same question, on purpose.</p>}
      <Look situation={situation} />
      <Md text={situation.text} className={tries.length ? "review-situation small" : "review-situation"} />
      {tries.map((t, k) => (
        <div key={k}>
          <p className="review-said">
            <span className="mb-sr">You said: </span>
            {t || "I don’t remember"}
          </p>
          {k === 0 && nudge && (
            <p className="review-line" role="status">
              <MdInline text={nudge} />
            </p>
          )}
        </div>
      ))}
      {result ? (
        <Result card={card} ask={ask} result={result} practice={practice} last={last} onNext={onNext} />
      ) : (
        <AnswerBox
          key={tries.length}
          again={tries.length > 0}
          waiting={ask.waiting}
          failed={ask.failed}
          unsure={tries.length ? "I’m stuck" : "I don’t remember"}
          onSend={(text) => answerIdea(card.id, text, practice)}
        />
      )}
    </div>
  );
}

/** What there is to look at: a drawing or a few lines of code. */
function Look({ situation }: { situation: Situation }) {
  if (situation.code) {
    return (
      <pre className="review-code">
        <code>{situation.code}</code>
      </pre>
    );
  }
  if (!situation.board) return null;
  return (
    <div className="review-board">
      <Suspense>
        <Board source={situation.board} mode="board" live={false} fill />
      </Suspense>
    </div>
  );
}

interface AnswerBoxProps {
  /** This is their second try. */
  again: boolean;
  /** Their answer is being judged. */
  waiting: boolean;
  failed?: string;
  /** The button that sends an empty answer. */
  unsure: string;
  onSend(text: string): void;
  onType?(): void;
}

export function AnswerBox({ again, waiting, failed, unsure, onSend, onType }: AnswerBoxProps) {
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const change = (value: string) => {
    if (!text && value) onType?.();
    setText(value);
  };
  const voice = useVoiceInput(field, change);
  useEffect(() => field.current?.focus(), []);

  const send = (value: string) => {
    if (waiting) return;
    voice.cancel();
    onSend(value.trim());
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (text.trim()) send(text);
  };

  return (
    <form className="review-answer" onSubmit={submit}>
      <textarea
        ref={field}
        className="review-input"
        rows={3}
        maxLength={MAX_ANSWER}
        aria-label={again ? "Your second try" : "Your answer"}
        placeholder={voice.hint ?? (again ? "Try again" : "Say it in your own words")}
        value={text}
        readOnly={waiting}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            submit();
          }
        }}
      />
      {failed && (
        <p className="review-failed" role="alert">
          {failed}
        </p>
      )}
      <div className="review-answer-row">
        <button type="button" className="text-button" disabled={waiting} onClick={() => send("")}>
          {unsure}
        </button>
        <span className="review-answer-send">
          <MicButton voice={voice} />
          <button type="submit" className="button primary" disabled={waiting || !text.trim()}>
            {waiting ? "Reading…" : "Send"}
          </button>
        </span>
      </div>
    </form>
  );
}

export const Tick = () => (
  <span className="review-tick" aria-hidden="true">
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5l3.2 3.2L13 4.8" />
    </svg>
  </span>
);

const BACK: Record<ReviewOutcome, (when: string) => string> = {
  got: (when) => `It comes back ${when}, somewhere new.`,
  nudged: (when) => `You needed a nudge, so it comes back sooner: ${when}, somewhere new.`,
  forgot: (when) => `It had slipped away, so it comes back ${when}, somewhere new.`,
  missed: (when) => `It comes back ${when}, somewhere new.`,
};

function Result({ card, ask, result, practice, last, onNext }: { card: ReviewCard; ask: Ask; result: NonNullable<Ask["result"]>; practice: boolean; last: boolean; onNext(): void }) {
  const missed = result.outcome === "missed";
  return (
    <div className="review-result">
      <div className="review-verdict" role="status">
        {!missed && <Tick />}
        <div>
          {missed && <p className="review-verdict-head">Not there yet.</p>}
          <p className={missed ? "review-line" : "review-verdict-head"}>
            <MdInline text={result.say} />
          </p>
        </div>
      </div>
      <div className="review-idea">
        <p>
          The idea, as you worked it out: <strong><MdInline text={card.back} /></strong>
        </p>
        {!practice && result.due && <p>{BACK[result.outcome](untilTime(result.due))}</p>}
      </div>
      <GoOn cardId={card.id} ask={ask} last={last} onNext={onNext} />
    </div>
  );
}

/** The way on. After a miss, also a way to talk it through first, with the way on always there. */
function GoOn({ cardId, ask, last, onNext }: { cardId: string; ask: Ask; last: boolean; onNext(): void }) {
  const { talk, waiting, failed } = ask;
  const end = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const turns = talk?.turns.length ?? 0;
  useEffect(() => {
    if (!turns || talk?.got) next.current?.focus({ preventScroll: true });
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, talk?.got]);
  const talking = !!talk && !talk.got;
  return (
    <>
      {talk && (
        <div className="review-talk">
          <Turns turns={talk.turns} settled={talk.got} />
          {talk.got && (
            <div className="review-verdict" role="status">
              <Tick />
              <p className="review-verdict-head">
                <MdInline text={talk.turns.at(-1)!.reply} />
              </p>
            </div>
          )}
        </div>
      )}
      {talking && <AnswerBox key={turns} again={false} waiting={waiting} failed={failed} unsure="I’m not sure" onSend={(text) => talkIdea(cardId, text)} />}
      {!talk && failed && (
        <p className="review-failed" role="alert">
          {failed}
        </p>
      )}
      <div className="review-actions" ref={end}>
        <button ref={next} type="button" className={`button${talking ? "" : " primary"}`} onClick={onNext}>
          {last ? "Finish" : "Next idea"}
        </button>
        {ask.result!.outcome === "missed" && !talk && (
          <button type="button" className="button" disabled={waiting} onClick={() => talkIdea(cardId)}>
            {waiting ? "One moment…" : "Talk it through"}
          </button>
        )}
      </div>
    </>
  );
}

/** What was said so far. `settled`: the last reply is shown as the verdict instead. */
export function Turns({ turns, settled }: { turns: TalkTurn[]; settled: boolean }) {
  return turns.map((t, k) => (
    <div key={k}>
      {t.said !== undefined && (
        <p className="review-said">
          <span className="mb-sr">You said: </span>
          {t.said || "I’m not sure"}
        </p>
      )}
      {!(settled && k === turns.length - 1) && (
        <p className="review-line" role="status">
          <MdInline text={t.reply} />
        </p>
      )}
    </div>
  ));
}

function thenAndNowHead(outcome: ReviewOutcome, gotThen: boolean, ago: string): string {
  if (outcome === "missed") return gotThen ? "This one slipped." : "Not there yet.";
  if (outcome === "forgot" && gotThen) return "It had faded, and you brought it back.";
  if (outcome !== "got") return "You got there with a nudge.";
  const when = ago[0]!.toUpperCase() + ago.slice(1);
  return gotThen ? `First answered ${ago}. Still yours.` : `${when}, you didn’t have this. Now you do.`;
}

/** The end of a look-back: their first answer beside today's. */
function ThenAndNow({ card, ask, last, onNext }: { card: ReviewCard; ask: Ask; last: boolean; onNext(): void }) {
  const top = useRef<HTMLDivElement>(null);
  // Enter goes on, but the comparison is what they came for: keep its top in view.
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" });
  }, []);
  const { at, day } = ask.lookBack!;
  const { outcome, say, due, then } = ask.result!;
  const ago = agoTime(at);
  const following = LOOK_BACK_DAYS.find((d) => d > day);
  return (
    <div className="review-card" ref={top}>
      <ol className="look-days" aria-label="Look-backs">
        {[1, ...LOOK_BACK_DAYS].map((d) => (
          <li key={d} data-past={d <= day || undefined} aria-current={d === day ? "step" : undefined}>
            Day {d}
          </li>
        ))}
      </ol>
      <h2 className="look-head">{thenAndNowHead(outcome, then!.got, ago)}</h2>
      <Look situation={ask.situation!} />
      <Md text={ask.situation!.text} className="review-situation small" />
      <div className="look-pair">
        <div>
          <span>You, {ago}</span>
          <p>{then!.answer || "I don’t remember"}</p>
        </div>
        <div className="now">
          <span>You, today</span>
          <p>{ask.tries.at(-1) || "I don’t remember"}</p>
        </div>
      </div>
      <p className="review-line" role="status">
        <MdInline text={say} />
      </p>
      <div className="review-idea">
        <p>
          The idea, as you worked it out: <strong><MdInline text={card.back} /></strong>
        </p>
        <p>
          {due && `It comes back ${untilTime(due)}, somewhere new. `}
          {following ? `Next look back: day ${following}.` : "That was its last look back."}
        </p>
      </div>
      <GoOn cardId={card.id} ask={ask} last={last} onNext={onNext} />
    </div>
  );
}

const ideas = (n: number) => `${n} ${n === 1 ? "idea" : "ideas"}`;

function ReviewDone({ cards }: { cards: ReviewCard[] }) {
  const review = useStore((s) => s.review);
  const asks = useStore((s) => s.asks);
  const doneRef = useRef<HTMLButtonElement>(null);
  useEffect(() => doneRef.current?.focus(), []);
  const n = cards.length;
  const got = cards.filter((c) => solved(asks[c.id]?.result?.outcome)).length;
  const due = review?.due ?? 0;
  const next = due ? `${ideas(due)} still ready. They can wait.` : review?.nextDue ? `Next review ${untilTime(review.nextDue)}.` : "";
  return (
    <div className="review-card">
      <p className="review-front">{!n ? "Nothing is ready right now." : got === n ? (n === 1 ? "You got it." : `You got all ${n}.`) : `You got ${got} of ${n}.`}</p>
      {next && <p className="review-hint">{next}</p>}
      <div className="review-actions">
        <button ref={doneRef} type="button" className="button primary" onClick={endReview}>
          Done
        </button>
        {due > 0 && (
          <button type="button" className="button" onClick={startReview}>
            {due === 1 ? "One more" : `${Math.min(due, REVIEW_BATCH)} more`}
          </button>
        )}
      </div>
    </div>
  );
}

function PracticeDone({ cards, rest }: { cards: ReviewCard[]; rest: ReviewCard[] }) {
  const asks = useStore((s) => s.asks);
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => firstRef.current?.focus(), []);
  const missed = cards.filter((c) => !solved(asks[c.id]?.result?.outcome));
  const n = missed.length;
  return (
    <div className="review-card">
      <p className="review-front">
        You got {cards.length - n} of {cards.length}.
      </p>
      <div className="review-actions">
        {rest.length > 0 && (
          <button ref={firstRef} type="button" className="button primary" onClick={() => startPractice(rest)}>
            {rest.length === 1 ? "One more" : `${Math.min(rest.length, REVIEW_BATCH)} more`}
          </button>
        )}
        {n > 0 && (
          <button ref={rest.length ? undefined : firstRef} type="button" className={`button${rest.length ? "" : " primary"}`} onClick={() => startPractice(missed)}>
            Practice the {n === 1 ? "one" : n} you missed
          </button>
        )}
        <button ref={rest.length || n ? undefined : firstRef} type="button" className={`button${rest.length || n ? "" : " primary"}`} onClick={endPractice}>
          Back to cards
        </button>
      </div>
    </div>
  );
}
