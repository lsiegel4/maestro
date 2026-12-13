// The start screen: one question, one big field, four concrete examples.

import { useEffect, useRef } from "react";
import type { Suggestion } from "../lib/suggest";
import { createSession, updateSettings } from "../store/actions";
import { useStore } from "../store/store";
import { composerBridge } from "./composer-bridge";
import { NoticeBar, useDraftField } from "./Composer";
import { SendIcon } from "./icons";
import { SettingsPicker, SuggestionLine, useSuggestion } from "./Settings";

const EXAMPLES = ["Why does ice float?", "How recursion works", "What caused World War I", "Spanish preterite vs. imperfect"];
const ALL_KINDS: Suggestion["kind"][] = ["deep", "drill", "default"];

export function StartScreen() {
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
      </div>
    </main>
  );
}
