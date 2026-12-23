// The board panel: shows the latest board (or one reopened from a transcript chip),
// and lets the student draw on it and send the drawing to the tutor.

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Board, type BoardHandle } from "../board/Board";
import { countRender } from "../lib/dev";
import { noteBoardState, pinBoard, predict, sendMessage } from "../store/actions";
import { selectBoards, selectBusy, selectPredictGate } from "../store/derive";
import { makeNotice, useStore } from "../store/store";
import { composerBridge } from "./composer-bridge";
import { PencilIcon } from "./icons";
import { PredictGate } from "./PredictGate";

const MemoBoard = memo(Board);

const SKETCH_TEXT = "[sketch] The student drew on the board.";

export function BoardPanel({ narrow }: { narrow: boolean }) {
  countRender("BoardPanel");
  const boards = useStore(selectBoards);
  const pin = useStore((s) => s.boardPin);
  const tick = useStore((s) => s.boardTick);
  const busy = useStore(selectBusy);
  const connected = useStore((s) => s.conn.state === "open");
  const boardRef = useRef<BoardHandle>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [ink, setInk] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [sending, setSending] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const latest = boards[boards.length - 1]!;
  const pinned = pin ? boards.find((b) => b.key === pin) : undefined;
  const shown = pinned ?? latest;
  const gated = useStore((s) => selectPredictGate(s, shown));
  const prediction = useStore((s) => s.predictions[shown.key]);
  // Right after a prediction the board mounts as if live, so it draws (or plays) in front of the student.
  const [revealing, setRevealing] = useState<string | null>(null);
  useEffect(() => {
    if (!revealing) return;
    const t = setTimeout(() => setRevealing(null), 100);
    return () => clearTimeout(t);
  }, [revealing]);
  // Sliders and dragged points: the tutor hears the final values with the student's next message.
  const onInteract = useCallback((summary: string) => noteBoardState(shown.key, shown.title, summary), [shown.key, shown.title]);
  // Animate in only when the first board arrives live, not when opening an old chat.
  const [enter] = useState(() => latest.live);

  // A new board always takes over the panel.
  const latestKey = latest.key;
  const seenLatest = useRef(latestKey);
  useEffect(() => {
    if (seenLatest.current === latestKey) return;
    seenLatest.current = latestKey;
    pinBoard(null);
  }, [latestKey]);

  // Leaving a board drops drawing mode.
  useEffect(() => {
    setInk(false);
    setHasInk(false);
  }, [shown.lineage]);

  // A transcript chip asked to see a board: make sure it is visible.
  useEffect(() => {
    if (!tick) return;
    setCollapsed(false);
    if (narrow) panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [tick, narrow]);

  async function sendDrawing() {
    const handle = boardRef.current;
    if (!handle || sending) return;
    setSending(true);
    try {
      const image = await handle.exportPNG();
      const extra = composerBridge.take();
      const text = extra ? `${SKETCH_TEXT}\n\n${extra}` : SKETCH_TEXT;
      if (sendMessage(text, { kind: "sketch", image, display: "Sent a drawing" })) {
        handle.clearInk();
        setHasInk(false);
        setInk(false);
      }
    } catch {
      useStore.setState({ notice: makeNotice("Couldn't capture the drawing. Try sending it again.") });
    } finally {
      setSending(false);
    }
  }

  const source = gated ? undefined : shown.photo?.source;
  const showBack = !!pinned && pinned !== latest;
  // On phones Draw sits in the bar above the board, so the board doesn't cost a row of tools.
  const drawButton = (
    <button type="button" className="button small" aria-pressed={ink} disabled={gated} onClick={() => setInk(!ink)}>
      <PencilIcon /> Draw
    </button>
  );

  return (
    <aside
      ref={panelRef}
      className="board-panel"
      aria-label="Board"
      data-enter={enter || undefined}
      data-collapsed={(narrow && collapsed) || undefined}
    >
      {narrow && (
        <div className="board-bar">
          <span className="board-bar-title">{shown.title}</span>
          {!collapsed && drawButton}
          <button type="button" className="text-button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? "Show board" : "Hide board"}
          </button>
        </div>
      )}
      <div className="board-body" hidden={narrow && collapsed}>
        <div className="board-frame">
          {gated ? (
            <PredictGate
              entry={shown}
              onLock={(p) => {
                predict(shown.key, shown.title, p);
                setRevealing(shown.key);
              }}
            />
          ) : (
            <MemoBoard
              key={shown.lineage}
              ref={boardRef}
              source={shown.source}
              mode={shown.mode}
              title={shown.title}
              photo={shown.photo}
              live={shown.live || revealing === shown.key}
              inkEnabled={ink}
              onInkChange={setHasInk}
              onInteract={onInteract}
              fill
            />
          )}
        </div>
        {prediction && !gated && (
          <p className="board-prediction">
            You predicted: <strong>{prediction}</strong>
          </p>
        )}
        {(!narrow || ink || showBack || source) && (
          <div className="board-tools">
            {showBack && (
              <button type="button" className="text-button" onClick={() => pinBoard(null)}>
                Back to the latest board
              </button>
            )}
            {source && (
              <a className="text-button" href={source.url} target="_blank" rel="noreferrer">
                Picture from {source.name}
              </a>
            )}
            <span className="spacer" />
            {ink && (
              <>
                <button type="button" className="text-button" disabled={!hasInk} onClick={() => { boardRef.current?.clearInk(); setHasInk(false); }}>
                  Clear
                </button>
                <button
                  type="button"
                  className="button small primary"
                  disabled={!hasInk || busy || sending || !connected}
                  onClick={sendDrawing}
                >
                  Send drawing
                </button>
              </>
            )}
            {!narrow && drawButton}
          </div>
        )}
      </div>
    </aside>
  );
}
