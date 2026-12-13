import { useEffect, useState } from "react";
import { connection } from "../lib/socket";
import { newChat } from "../store/actions";
import { selectCurrentSession } from "../store/derive";
import { useStore } from "../store/store";
import { PlusIcon, RailIcon } from "./icons";
import { SkillMapButton } from "./SkillMap";

export function Header({ railOpen, onToggleRail }: { railOpen: boolean; onToggleRail(): void }) {
  const title = useStore((s) => selectCurrentSession(s)?.title || s.creating?.firstMessage || "");
  const inSession = useStore((s) => !!s.currentId || !!s.creating);

  return (
    <header className="topbar">
      <button
        type="button"
        className="icon-button"
        aria-label={railOpen ? "Hide chats" : "Show chats"}
        aria-expanded={railOpen}
        aria-controls="rail"
        onClick={onToggleRail}
      >
        <RailIcon />
      </button>
      {!railOpen && inSession && (
        <button type="button" className="icon-button" aria-label="New chat" title="New chat" onClick={newChat}>
          <PlusIcon />
        </button>
      )}
      {inSession ? <h1 className="topbar-title">{title}</h1> : <span className="wordmark">Maestro</span>}
      <div className="topbar-end">
        <ConnectionStatus />
        {inSession && <SkillMapButton />}
      </div>
    </header>
  );
}

/** Calm reconnecting indicator; appears only if the connection stays down for a second. */
function ConnectionStatus() {
  const open = useStore((s) => s.conn.state === "open");
  const everOpen = useStore((s) => s.conn.everOpen);
  const attempts = useStore((s) => s.conn.attempts);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (open) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), 1000);
    return () => clearTimeout(t);
  }, [open]);

  if (!show || !everOpen) return null;
  const stuck = attempts >= 5;
  return (
    <span className="conn" role="status">
      <span className="conn-dot" aria-hidden="true" />
      {stuck ? "Can't reach Maestro. Is it still running?" : "Reconnecting…"}
      {stuck && (
        <button type="button" className="link-button" onClick={() => connection.retryNow()}>
          Retry now
        </button>
      )}
    </span>
  );
}
