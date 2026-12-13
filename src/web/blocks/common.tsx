// Pieces shared by the quiz and exercise blocks.
import { useCallback, useRef, useState, type ReactNode } from "react";
import { CheckIcon } from "./icons";
import "./blocks.css";

/** Compact, locked state after the result was sent (also used after a reload). */
export function LockedSlip({ display, children }: { display: string; children?: ReactNode }) {
  return (
    <section className="mb-slip mb-done">
      <div className="mb-done-row">
        <span className="mb-done-summary">
          <CheckIcon />
          {display}
        </span>
        <span className="mb-muted">Sent to the tutor</span>
      </div>
      {children}
    </section>
  );
}

/** A calm message in place of a block that could not be read. */
export function BlockMessage({ text }: { text: string }) {
  return (
    <section className="mb-slip mb-message" role="note">
      {text}
    </section>
  );
}

/** Quiet placeholder while the block streams in. Sized close to the final block. */
export function Placeholder({ label, text, rows }: { label: string; text: string; rows: number }) {
  return (
    <section className="mb-slip mb-placeholder" aria-busy="true">
      <div className="mb-head">
        <span>{label}</span>
      </div>
      <p className="mb-placeholder-text">{text}</p>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="mb-placeholder-row" />
      ))}
    </section>
  );
}

/** A polite live region; `announce` re-reads identical messages too. */
export function useAnnouncer(): [ReactNode, (msg: string) => void] {
  const [msg, setMsg] = useState("");
  const flip = useRef(false);
  const announce = useCallback((m: string) => {
    flip.current = !flip.current;
    setMsg(m + (flip.current ? "​" : ""));
  }, []);
  return [
    <div key="live" className="mb-sr" aria-live="polite" aria-atomic="true">
      {msg}
    </div>,
    announce,
  ];
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
