// The start screen: one question, one big field, four concrete examples.

import { useEffect, useRef } from "react";
import { REVIEW_BATCH } from "../../shared/review";
import type { Suggestion } from "../lib/suggest";
import { checkReview, createSession, openWait, startReview, updateSettings } from "../store/actions";
import { waitNeedsYou } from "../store/derive";
import { useStore } from "../store/store";
import { AttachMenu, AttachmentTray, useAttachments } from "./Attachments";
import { composerBridge } from "./composer-bridge";
import { NoticeBar, useDraftField } from "./Composer";
import { Review } from "./Review";
import { SendIcon } from "./icons";
import { SettingsPicker, SuggestionLine, useSuggestion } from "./Settings";
import { MicButton, useVoiceInput } from "./Voice";

const EXAMPLES = ["Why does ice float?", "How recursion works", "What caused World War I", "Spanish preterite vs. imperfect"];
const ALL_KINDS: Suggestion["kind"][] = ["deep", "drill", "default"];

export function StartScreen() {
  const reviewCards = useStore((s) => s.reviewCards);
  if (reviewCards) {
    return (
      <main className="start">
        <Review key={reviewCards.map((c) => c.id).join()} cards={reviewCards} />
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
  const attach = useAttachments();
  const voice = useVoiceInput(ref, (value) => {
    if (ref.current) ref.current.value = value;
    onInput();
  });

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

  const start = (text: string, withAttachments = true) => {
    const t = text.trim();
    const attached = withAttachments && attach.items.length > 0;
    if ((!t && !attached) || !connected || (attached && attach.reading)) return;
    const meta = attached ? attach.toMeta() : undefined;
    if (meta === null) return;
    voice.cancel();
    if (createSession(t, undefined, meta) && attached) attach.clear();
  };

  return (
    <main className="start">
      <div className="start-inner">
        <h1 className="start-title" id="start-title">
          What do you want to learn?
        </h1>
        <NoticeBar />
        <form
          className={`start-field${attach.dragging ? " dropping" : ""}`}
          onSubmit={(e) => {
            e.preventDefault();
            start(ref.current?.value ?? "");
          }}
          {...attach.dropProps}
        >
          <AttachmentTray attach={attach} />
          <AttachMenu attach={attach} disabled={!connected} />
          <textarea
            ref={ref}
            className="start-input"
            rows={1}
            aria-labelledby="start-title"
            placeholder={voice.hint ?? "A topic, a question, or something you're stuck on"}
            onInput={onInput}
            onPaste={attach.onPaste}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                start(e.currentTarget.value);
              }
            }}
          />
          <MicButton voice={voice} />
          <button type="submit" className="start-go" disabled={!(hasText || attach.items.length) || attach.reading || !connected} aria-label="Start">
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
            <button key={ex} type="button" className="example" disabled={!connected} onClick={() => start(ex, false)}>
              {ex}
            </button>
          ))}
        </div>
        <WaitCue disabled={!connected} />
        <ReviewCue disabled={!connected} />
      </div>
    </main>
  );
}

/** Claude Code is working on the student's project, and there is a question about it. */
function WaitCue({ disabled }: { disabled: boolean }) {
  const wait = useStore((s) => s.wait);
  if (!wait || !waitNeedsYou(wait)) return null;
  const { question, ask } = wait;
  return (
    <button type="button" className="review-cue" disabled={disabled} onClick={openWait}>
      <span>
        <span className="review-cue-title">{question && !question.result ? `A question about ${question.project}` : `Claude Code is working in ${ask!.name}`}</span>
        <span className="review-cue-meta">{question && !question.result ? "While Claude Code works on it" : "Want a question while you wait?"}</span>
      </span>
      <span aria-hidden="true">→</span>
    </button>
  );
}

/** Ideas that are due, offered as a short warm-up before a new lesson. */
function ReviewCue({ disabled }: { disabled: boolean }) {
  const due = useStore((s) => s.review?.due ?? 0);
  const lookBack = useStore((s) => s.review?.lookBack ?? false);
  if (!due) return null;
  const n = Math.min(due, REVIEW_BATCH);
  return (
    <button type="button" className="review-cue" disabled={disabled} onClick={startReview}>
      <span>
        <span className="review-cue-title">
          {due} {due === 1 ? "idea is" : "ideas are"} ready to come back
        </span>
        <span className="review-cue-meta">
          {due === 1 ? (lookBack ? "A look back at your first answer, " : "A new situation, ") : lookBack ? "New situations and a look back, " : "New situations, "}
          {due > n && `${n} at a time, `}
          {n === 1 ? "about a minute" : `about ${n + 1} minutes`}
        </span>
      </span>
      <span aria-hidden="true">→</span>
    </button>
  );
}
