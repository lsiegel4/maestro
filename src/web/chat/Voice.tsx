// The mic button: voice typing into a text field. Speech becomes text on this computer
// (see lib/speech). Tap to start; tap again or press Esc to stop (the last words still land),
// and typing or sending stops it at once. Words land at the cursor and it never sends by
// itself, so the student can fix mistakes first.

import { useCallback, useEffect, useRef, useState } from "react";
import { canListen, insertSpeech, listen, type Listening } from "../lib/speech";
import { voiceLink } from "../store/actions";
import { makeNotice, useStore } from "../store/store";
import { MicIcon } from "./icons";

/** finishing: the mic is off and the last words are on their way. */
export type VoiceState = "idle" | "starting" | "preparing" | "listening" | "finishing";

export interface VoiceInput {
  supported: boolean;
  state: VoiceState;
  /** What the empty field should say while the mic is on, else null. */
  hint: string | null;
  toggle(): void;
  /** Mic off; the last words still land. */
  stop(): void;
  /** Mic off; nothing more lands (sending, or the student took over). */
  cancel(): void;
}

const supported = canListen();

/** Only one field listens at a time: the cancel of the field that has the mic. */
let activeField: (() => void) | null = null;

const isOn = (s: VoiceState) => s === "starting" || s === "preparing" || s === "listening";

function hintFor(state: VoiceState, progress: { done: number; total: number } | null): string | null {
  switch (state) {
    case "starting":
      return "Starting the mic…";
    case "preparing": {
      const mb = (n: number) => Math.round(n / 1e6);
      return progress && progress.total
        ? `Getting voice typing ready (one time): ${mb(progress.done)} of ${mb(progress.total)} MB…`
        : "Getting voice typing ready…";
    }
    case "listening":
      return "Listening… tap the mic or press Esc to stop";
    default:
      return null;
  }
}

/**
 * Voice typing for a textarea. `apply` puts a new value in the field: for an uncontrolled
 * field set it directly, for a controlled one set its state.
 */
export function useVoiceInput(ref: React.RefObject<HTMLTextAreaElement | null>, apply: (value: string) => void): VoiceInput {
  const [state, setState] = useState<VoiceState>("idle");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const session = useRef<Listening | null>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;

  const stop = useCallback(() => {
    if (!session.current) return;
    session.current.stop();
    setState((s) => (s === "idle" ? s : "finishing"));
  }, []);

  const cancel = useCallback(() => {
    const s = session.current;
    if (!s) return;
    session.current = null;
    s.cancel();
    setState("idle");
  }, []);

  const start = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (activeField !== cancel) activeField?.();
    cancel();
    const before = el.value.slice(0, el.selectionStart);
    const after = el.value.slice(el.selectionEnd);
    el.focus();
    setState("starting");
    setProgress(null);
    const me = listen(
      {
        onPreparing: (done, total) => {
          setState((s) => (s === "finishing" ? s : "preparing"));
          setProgress({ done, total });
        },
        onStart: () => setState((s) => (s === "finishing" ? s : "listening")),
        onText: (spoken) => {
          const { value, caret } = insertSpeech(before, spoken, after);
          applyRef.current(value);
          requestAnimationFrame(() => {
            const f = ref.current;
            if (!f || session.current !== me) return;
            f.setSelectionRange(caret, caret);
            if (caret === value.length) f.scrollTop = f.scrollHeight;
          });
        },
        onEnd: (error) => {
          if (session.current === me) {
            session.current = null;
            setState("idle");
          }
          if (error) useStore.setState({ notice: makeNotice(error) });
        },
      },
      voiceLink,
    );
    session.current = me;
    activeField = cancel;
  }, [ref, cancel]);

  const busy = state !== "idle";
  const on = isOn(state);

  // While a session runs, typing ends it at once, so speech never overwrites what they type.
  useEffect(() => {
    const el = ref.current;
    if (!busy || !el) return;
    el.addEventListener("input", cancel);
    return () => el.removeEventListener("input", cancel);
  }, [busy, ref, cancel]);

  // While the mic is on, Esc stops it without also stopping a reply.
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      stop();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [on, stop]);

  useEffect(
    () => () => {
      cancel();
      if (activeField === cancel) activeField = null;
    },
    [cancel],
  );

  return {
    supported,
    state,
    hint: hintFor(state, progress),
    toggle: () => {
      if (on) {
        stop();
        ref.current?.focus();
      } else start();
    },
    stop,
    cancel,
  };
}

export function MicButton({ voice, className = "composer-attach", label = false }: { voice: VoiceInput; className?: string; label?: boolean }) {
  if (!voice.supported) return null;
  const on = isOn(voice.state);
  const name = on ? "Stop voice typing" : "Voice typing";
  return (
    <button
      type="button"
      className={`${className} mic${on ? " on" : ""}`}
      aria-label={label ? undefined : name}
      title={on ? "Stop voice typing (Esc)" : "Voice typing: speak instead of typing"}
      onClick={voice.toggle}
    >
      <MicIcon />
      {label && <span>{on ? "Stop" : "Speak"}</span>}
    </button>
  );
}
