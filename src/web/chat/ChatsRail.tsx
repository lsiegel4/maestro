import { memo, useEffect, useRef, useState } from "react";
import { LEARNING_PREFS } from "../../shared/prefs";
import type { SessionSummary } from "../../shared/protocol";
import { relativeTime } from "../lib/time";
import { deleteSession, newChat, openCards, openSession, openWait, toggleMore } from "../store/actions";
import { useStore } from "../store/store";
import { waitNeedsYou } from "../store/derive";
import { useNow } from "./hooks";
import { CardsIcon, CheckIcon, PlusIcon, TrashIcon, WaitIcon } from "./icons";

export function ChatsRail({ onNavigate }: { onNavigate(): void }) {
  const sessions = useStore((s) => s.sessions);
  const loaded = useStore((s) => s.sessionsLoaded);
  const currentId = useStore((s) => s.currentId);
  const cardsOpen = useStore((s) => s.cardsOpen);
  const waitOpen = useStore((s) => s.waitOpen);
  const waitReady = useStore((s) => waitNeedsYou(s.wait));
  const now = useNow(60_000);

  return (
    <nav id="rail" className="rail" aria-label="Chats">
      <div className="rail-head">
        <span className="wordmark">Maestro</span>
      </div>
      <button
        type="button"
        className="rail-new"
        onClick={() => {
          newChat();
          onNavigate();
        }}
      >
        <PlusIcon /> New chat
      </button>
      <button
        type="button"
        className="rail-cards"
        aria-current={cardsOpen ? "page" : undefined}
        onClick={() => {
          openCards();
          onNavigate();
        }}
      >
        <CardsIcon /> Cards
      </button>
      <button
        type="button"
        className="rail-cards"
        aria-current={waitOpen ? "page" : undefined}
        onClick={() => {
          openWait();
          onNavigate();
        }}
      >
        <WaitIcon /> While you wait
        {waitReady && !waitOpen && <span className="rail-dot" role="img" aria-label="A question is ready" />}
      </button>
      {loaded && sessions.length === 0 ? (
        <p className="rail-empty">Your chats will show up here.</p>
      ) : (
        <ul className="rail-list">
          {sessions.map((s) => (
            <RailItem key={s.id} session={s} active={s.id === currentId} now={now} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
      <MorePicks />
    </nav>
  );
}

/** "Show me more": tools the student wants more often. A tilt for the tutor, not a filter. */
function MorePicks() {
  const more = useStore((s) => s.more);
  return (
    <section className="rail-more" aria-labelledby="rail-more-title">
      <h2 id="rail-more-title" className="rail-more-title">
        Show me more
      </h2>
      <p className="rail-more-hint">Your tutor leans on what you pick.</p>
      <div className="rail-more-list">
        {LEARNING_PREFS.map((p) => {
          const on = more.includes(p.id);
          return (
            <button key={p.id} type="button" className="rail-chip" aria-pressed={on} onClick={() => toggleMore(p.id)}>
              {on && <CheckIcon />}
              {p.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const RailItem = memo(function RailItem({
  session,
  active,
  now,
  onNavigate,
}: {
  session: SessionSummary;
  active: boolean;
  now: number;
  onNavigate(): void;
}) {
  const [confirming, setConfirming] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
    else if (wasConfirming.current) deleteRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const title = session.title.trim() || "Untitled chat";

  if (confirming) {
    return (
      <li className="rail-item confirming">
        <p className="rail-confirm-text">Delete “{title}”?</p>
        <div className="rail-confirm-actions">
          <button type="button" className="button small danger" onClick={() => deleteSession(session.id)}>
            Delete
          </button>
          <button ref={cancelRef} type="button" className="button small" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      </li>
    );
  }

  return (
    <li className="rail-item" data-active={active || undefined}>
      <button
        type="button"
        className="rail-open"
        aria-current={active ? "page" : undefined}
        onClick={() => {
          openSession(session.id);
          onNavigate();
        }}
      >
        <span className="rail-title">{title}</span>
        <span className="rail-time">{relativeTime(session.updatedAt, now)}</span>
      </button>
      <button ref={deleteRef} type="button" className="icon-button tiny rail-delete" aria-label={`Delete “${title}”`} onClick={() => setConfirming(true)}>
        <TrashIcon />
      </button>
    </li>
  );
});
