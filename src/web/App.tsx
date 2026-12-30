import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { composerBridge, isEditable } from "./chat/composer-bridge";
import { ChatsRail } from "./chat/ChatsRail";
import { Composer } from "./chat/Composer";
import { Header } from "./chat/Header";
import { MID_QUERY, NARROW_QUERY, useMediaQuery } from "./chat/hooks";
import { Connecting, Onboarding } from "./chat/Onboarding";
import { CardsScreen } from "./chat/CardsScreen";
import { StartScreen } from "./chat/StartScreen";
import { WaitScreen } from "./chat/WaitScreen";
import { describeReply, Transcript } from "./chat/Transcript";
import { loadMath } from "./lib/math";
import { load, save } from "./lib/storage";
import { interrupt } from "./store/actions";
import { segmentsOf, selectBusy, selectHasBoard } from "./store/derive";
import { useStore } from "./store/store";

const RAIL_KEY = "maestro.rail";

// The board and KaTeX are over half the app's code: load them on demand, and early once idle.
const loadBoardPanel = () => import("./chat/BoardPanel");
const BoardPanel = lazy(() => loadBoardPanel().then((m) => ({ default: m.BoardPanel })));

function preloadWhenIdle() {
  const preload = () => {
    loadBoardPanel().catch(() => undefined);
    loadMath().catch(() => undefined);
  };
  if ("requestIdleCallback" in window) requestIdleCallback(preload, { timeout: 3000 });
  else setTimeout(preload, 1500);
}

export function App() {
  const providers = useStore((s) => s.providers);
  if (!providers) return <Connecting />;
  const claude = providers.find((p) => p.id === "claude-code");
  if (!claude || !claude.installed || !claude.loggedIn) return <Onboarding provider={claude} />;
  return <Shell />;
}

function Shell() {
  const narrow = useMediaQuery(NARROW_QUERY);
  const mid = useMediaQuery(MID_QUERY);
  const [wideRail, setWideRail] = useState(() => load<boolean>(RAIL_KEY, true));
  const [narrowRail, setNarrowRail] = useState(false);
  const inSession = useStore((s) => !!s.currentId || !!s.creating);
  const cardsOpen = useStore((s) => s.cardsOpen);
  const waitOpen = useStore((s) => s.waitOpen);
  const checking = useStore((s) => s.checking);
  const hasBoard = useStore(selectHasBoard);
  const boardShown = inSession && hasBoard;

  // On mid-size screens the rail steps aside while a board is up, so the board
  // gets the width. Reopening it by hand wins until the board goes away.
  const autoHide = mid && boardShown;
  const [keepRail, setKeepRail] = useState(false);
  useEffect(() => {
    if (!boardShown) setKeepRail(false);
  }, [boardShown]);
  const railOpen = narrow ? narrowRail : wideRail && (!autoHide || keepRail);

  const toggleRail = () => {
    if (narrow) setNarrowRail(!narrowRail);
    else if (autoHide) {
      // Only for while this board is up; the saved preference stays as it was.
      if (railOpen) setKeepRail(false);
      else {
        setKeepRail(true);
        if (!wideRail) {
          setWideRail(true);
          save(RAIL_KEY, true);
        }
      }
    } else {
      setWideRail(!wideRail);
      save(RAIL_KEY, !wideRail);
    }
  };
  const closeNarrowRail = useCallback(() => setNarrowRail(false), []);
  useEffect(preloadWhenIdle, []);

  // "/" focuses the composer when not typing elsewhere; Esc stops a reply.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(document.activeElement)) {
        e.preventDefault();
        composerBridge.focus();
      } else if (e.key === "Escape") {
        if (narrow && narrowRail) setNarrowRail(false);
        else if (selectBusy(useStore.getState())) interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [narrow, narrowRail]);

  return (
    <div className="app" data-narrow={narrow || undefined}>
      {railOpen && <ChatsRail onNavigate={narrow ? closeNarrowRail : noop} />}
      {railOpen && narrow && <div className="scrim" onClick={closeNarrowRail} aria-hidden="true" />}
      <div className="main">
        <Header railOpen={railOpen} onToggleRail={toggleRail} />
        <div className="stage" data-board={(inSession && hasBoard && !checking) || undefined}>
          {inSession ? (
            <section className="conversation" aria-label="Lesson">
              <Transcript />
              <div className="composer-slot" hidden={checking}>
                <Composer />
              </div>
            </section>
          ) : cardsOpen ? (
            <CardsScreen />
          ) : waitOpen ? (
            <WaitScreen />
          ) : (
            <StartScreen />
          )}
          {inSession && hasBoard && !checking && (
            <Suspense fallback={null}>
              <BoardPanel narrow={narrow} />
            </Suspense>
          )}
        </div>
      </div>
      <Announcer />
    </div>
  );
}

const noop = () => {};

/** Announces each finished reply once (not per token). */
function Announcer() {
  const done = useStore((s) => s.lastDone);
  const [text, setText] = useState("");
  useEffect(() => {
    if (!done) return;
    const m = useStore.getState().messages[done.messageId];
    if (!m) return;
    if (done.status === "error") setText("The reply stopped early.");
    else if (done.status === "interrupted") setText("Stopped.");
    else setText(describeReply(segmentsOf(m)));
  }, [done]);
  return (
    <div className="sr-only" aria-live="polite" aria-atomic="true">
      {text}
    </div>
  );
}
