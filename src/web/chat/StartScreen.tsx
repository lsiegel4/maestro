// The start screen: one question, one big field, four concrete examples.

import { useEffect, useRef } from "react";
import { REVIEW_BATCH } from "../../shared/review";
import type { Suggestion } from "../lib/suggest";
import { checkReview, createSession, startReview, updateSettings } from "../store/actions";
import { useStore } from "../store/store";
import { composerBridge } from "./composer-bridge";
import { NoticeBar, useDraftField } from "./Composer";
import { Review } from "./Review";
import { SendIcon } from "./icons";
import { SettingsPicker, SuggestionLine, useSuggestion } from "./Settings";

const EXAMPLES = ["Why does ice float?", "How recursion works", "What caused World War I", "Spanish preterite vs. imperfect"];
const ALL_KINDS: Suggestion["kind"][] = ["deep", "drill", "default"];

export function StartScreen() {
  const reviewCards = useStore((s) => s.reviewCards);
  if (reviewCards) {
    return (
      <main className="start">
        <Review cards={reviewCards} />
      </main>
    );
  }
  return <StartForm />;
}

function StartForm() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { hasText, probe, onInput, reset } = useDraftField(ref);
  const draft = useStore((s) => s.draft);
  const connected = useStore((s) => s.conn.state === "open");
  const { suggestion, dismiss } = useSuggestion(probe, draft, ALL_KINDS);

  useEffect(() => {
    // Coming back after a failed start: restore what they typed.
    const n = useStore.getState().notice;
    if (n?.retry?.t === "create") reset(n.retry.firstMessage);
    ref.current?.focus();
    return composerBridge.register({
      focus: () => ref.current?.focus(),
      take: () => {
        const v = ref.current?.value.trim() ?? "";
        reset();
        return v;
      },
    });
  }, [reset]);

  // Due counts change with the clock: refresh whenever this screen shows.
  useEffect(() => {
    if (connected) checkReview();
  }, [connected]);

  const start = (text: string) => {
    const t = text.trim();
    if (!t || !connected) return;
    createSession(t);
  };

  return (
    <main className="start">
      <div className="start-inner">
        <h1 className="start-title" id="start-title">
          What do you want to learn?
        </h1>
        <NoticeBar />
        <form
          className="start-field"
          onSubmit={(e) => {
            e.preventDefault();
            start(ref.current?.value ?? "");
          }}
        >
          <textarea
            ref={ref}
            className="start-input"
            rows={1}
            aria-labelledby="start-title"
            placeholder="A topic, a question, or something you're stuck on"
            onInput={onInput}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                start(e.currentTarget.value);
              }
            }}
          />
          <button type="submit" className="start-go" disabled={!hasText || !connected} aria-label="Start">
            <SendIcon />
          </button>
        </form>
        <div className="composer-meta">
          <SettingsPicker settings={draft} onChange={updateSettings} />
          <SuggestionLine
            suggestion={suggestion}
            onApply={(s) => updateSettings({ model: s.model, effort: s.effort })}
            onDismiss={dismiss}
          />
        </div>
        <div className="examples" role="group" aria-label="Examples">
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" className="example" disabled={!connected} onClick={() => start(ex)}>
              {ex}
            </button>
          ))}
        </div>
        <ReviewCue disabled={!connected} />
      </div>
    </main>
  );
}

/** Due review cards, offered as a short warm-up before a new lesson. */
function ReviewCue({ disabled }: { disabled: boolean }) {
  const due = useStore((s) => s.review?.due ?? 0);
  if (!due) return null;
  const n = Math.min(due, REVIEW_BATCH);
  return (
    <button type="button" className="review-cue" disabled={disabled} onClick={startReview}>
      <span className="review-cue-title">Warm up with a quick review</span>
      <span className="review-cue-meta">
        {n} {n === 1 ? "card" : "cards"} · about {n * 12 < 60 ? "a minute" : `${Math.round((n * 12) / 60)} min`}
      </span>
    </button>
  );
}
