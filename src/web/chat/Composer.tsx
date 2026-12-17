// The composer. Its text lives in an uncontrolled textarea: typing never re-renders
// React (only empty <-> non-empty flips do) and never touches the global store, so it
// stays instant while a reply streams.

import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { countRender } from "../lib/dev";
import type { Suggestion } from "../lib/suggest";
import { dismissNotice, interrupt, retry, sendMessage, updateSettings } from "../store/actions";
import { selectBusy, selectSettings } from "../store/derive";
import { useStore } from "../store/store";
import { AttachMenu, AttachmentTray, useAttachments } from "./Attachments";
import { composerBridge, isEditable } from "./composer-bridge";
import { CloseIcon, SendIcon, StopIcon } from "./icons";
import { SettingsPicker, SuggestionLine, useSuggestion } from "./Settings";
import { MicButton, useVoiceInput } from "./Voice";

const MAX_HEIGHT = 240;
const fieldSizing = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");

/** Auto-grow fallback for browsers without `field-sizing: content`. */
export function autosize(el: HTMLTextAreaElement | null): void {
  if (!el || fieldSizing) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, MAX_HEIGHT) + "px";
}

/** Uncontrolled text field state: `hasText` flips and a debounced copy for suggestions. */
export function useDraftField(ref: React.RefObject<HTMLTextAreaElement | null>) {
  const [hasText, setHasText] = useState(false);
  const [probe, setProbe] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onInput = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    autosize(el);
    setHasText(el.value.trim() !== "");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setProbe(el.value), 250);
  }, [ref]);

  const reset = useCallback((value = "") => {
    const el = ref.current;
    if (!el) return;
    el.value = value;
    autosize(el);
    setHasText(value.trim() !== "");
    clearTimeout(timer.current);
    setProbe(value);
  }, [ref]);

  useEffect(() => () => clearTimeout(timer.current), []);
  return { hasText, probe, onInput, reset };
}

export function NoticeBar() {
  const notice = useStore((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="notice" role="alert" key={notice.id}>
      <p>{notice.text}</p>
      {notice.retry && (
        <button type="button" className="button small" onClick={() => retry(notice.retry!)}>
          Try again
        </button>
      )}
      <button type="button" className="icon-button tiny" aria-label="Dismiss" onClick={dismissNotice}>
        <CloseIcon />
      </button>
    </div>
  );
}

const MID_SESSION_KINDS: Suggestion["kind"][] = ["deep", "drill"];

export function Composer() {
  countRender("Composer");
  const ref = useRef<HTMLTextAreaElement>(null);
  const { hasText, probe, onInput, reset } = useDraftField(ref);
  const busy = useStore(selectBusy);
  const connected = useStore((s) => s.conn.state === "open");
  const loading = useStore((s) => s.loading);
  const settings = useStore(useShallow(selectSettings));
  const lastDone = useStore((s) => s.lastDone?.n ?? 0);
  const { suggestion, dismiss } = useSuggestion(probe, settings, MID_SESSION_KINDS);
  const attach = useAttachments();
  const voice = useVoiceInput(ref, (value) => {
    if (ref.current) ref.current.value = value;
    onInput();
  });
  const canSend = (hasText || attach.items.length > 0) && !attach.reading && connected && !loading;

  const submit = () => {
    const el = ref.current;
    if (!el) return;
    const text = el.value.trim();
    if ((!text && !attach.items.length) || attach.reading || busy || !connected || loading) return;
    const meta = attach.toMeta();
    if (meta === null) return;
    voice.cancel();
    if (sendMessage(text, meta)) {
      reset();
      attach.clear();
    }
  };

  useEffect(
    () =>
      composerBridge.register({
        focus: () => ref.current?.focus(),
        take: () => {
          const v = ref.current?.value.trim() ?? "";
          reset();
          return v;
        },
      }),
    [reset],
  );

  // When a reply finishes, bring focus back to the composer, unless the student is
  // working in something else (a quiz field, the exercise editor, a menu).
  useEffect(() => {
    if (!lastDone) return;
    const a = document.activeElement;
    if (a && a !== document.body && (isEditable(a) || a.closest(".popover, .rail, .board-panel"))) return;
    ref.current?.focus({ preventScroll: true });
  }, [lastDone]);

  const placeholder = voice.hint ?? (!connected ? "Reconnecting…" : loading ? "Opening chat…" : "Your answer, or a question");

  return (
    <div className="composer-wrap">
      <NoticeBar />
      <form
        className={`composer${attach.dragging ? " dropping" : ""}`}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        {...attach.dropProps}
      >
        <AttachmentTray attach={attach} />
        <AttachMenu attach={attach} disabled={!connected || loading} />
        <textarea
          ref={ref}
          className="composer-input"
          rows={1}
          placeholder={placeholder}
          aria-label="Message Maestro"
          onInput={onInput}
          onPaste={attach.onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <MicButton voice={voice} />
        {busy ? (
          <button type="button" className="composer-action stop" onClick={interrupt} aria-label="Stop the reply (Esc)" title="Stop (Esc)">
            <StopIcon />
          </button>
        ) : (
          <button type="submit" className="composer-action" disabled={!canSend} aria-label="Send" title="Send (Enter)">
            <SendIcon />
          </button>
        )}
      </form>
      <div className="composer-meta">
        <SettingsPicker settings={settings} onChange={updateSettings} />
        <SuggestionLine
          suggestion={suggestion}
          onApply={(s) => updateSettings({ model: s.model, effort: s.effort })}
          onDismiss={dismiss}
        />
      </div>
    </div>
  );
}
