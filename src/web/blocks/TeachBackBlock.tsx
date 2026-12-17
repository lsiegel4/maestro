// <teachback> block: the student explains an idea to a confused classmate, in their own words.
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { MicButton, useVoiceInput } from "../chat/Voice";
import type { InteractiveBlockProps } from "./types";
import { BlockMessage, LockedSlip, Placeholder, isMac } from "./common";
import { Md } from "./Md";
import { formatTeachBackResult, parseTeachBack, wordCount } from "./teachback";
import "./teachback.css";

const MIN_WORDS = 8;

export function TeachBackBlock(props: InteractiveBlockProps) {
  const { body, attrs, closed, submittedDisplay } = props;
  const attrsKey = JSON.stringify(attrs);
  const tb = useMemo(() => (closed ? parseTeachBack(body, attrs) : null), [body, closed, attrsKey]);
  const [text, setText] = useState("");
  const [sent, setSent] = useState<{ display: string; text: string } | null>(null);
  const id = useId();
  const onSubmit = useRef(props.onSubmit);
  onSubmit.current = props.onSubmit;
  const field = useRef<HTMLTextAreaElement>(null);
  const voice = useVoiceInput(field, setText);

  if (sent) {
    return (
      <LockedSlip display={sent.display}>
        <details className="mb-details">
          <summary>Your explanation</summary>
          <p className="tb-sent">{sent.text}</p>
        </details>
      </LockedSlip>
    );
  }
  if (submittedDisplay) return <LockedSlip display={submittedDisplay} />;
  if (!closed) return <Placeholder label="Teach it back" text="Setting up…" rows={2} />;
  if (!tb) return <BlockMessage text="This didn't come through. Ask the tutor to send it again." />;

  const words = wordCount(text);
  const ready = words >= MIN_WORDS;
  const submit = () => {
    if (!ready) return;
    voice.cancel();
    const result = formatTeachBackResult(tb, text);
    onSubmit.current(result);
    setSent({ display: result.display, text: text.trim() });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <section className="mb-slip tb" aria-labelledby={`${id}-title`}>
      <div className="mb-head">
        <span id={`${id}-title`}>Teach it back{tb.title ? `: ${tb.title}` : ""}</span>
      </div>
      <div className="tb-peer">
        <span className="tb-avatar" aria-hidden="true">
          {tb.to.charAt(0).toUpperCase()}
        </span>
        <div className="tb-bubble">
          <span className="tb-name">{tb.to}</span>
          <Md text={tb.prompt} />
        </div>
      </div>
      <label className="mb-sr" htmlFor={`${id}-text`}>
        Your explanation to {tb.to}
      </label>
      <textarea
        ref={field}
        id={`${id}-text`}
        className="mb-textarea tb-text"
        rows={4}
        maxLength={4000}
        placeholder={voice.hint ?? `Explain it to ${tb.to} in your own words…`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="mb-actions">
        <div className="mb-actions-left">
          <MicButton voice={voice} className="mb-btn mb-mic" label />
          <span className="mb-note" aria-live="polite">
            {ready ? `${words} words` : words === 0 ? "A few sentences is plenty." : `${MIN_WORDS - words} more ${MIN_WORDS - words === 1 ? "word" : "words"} at least`}
          </span>
        </div>
        <button type="button" className="mb-btn mb-btn-primary" disabled={!ready} onClick={submit} title={`${isMac ? "⌘" : "Ctrl"} Enter`}>
          Explain to {tb.to}
        </button>
      </div>
    </section>
  );
}
