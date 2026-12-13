// The chalkboard. React owns only the frame (board surface, ink overlay, explainer player);
// board elements are drawn imperatively by the engine/stage so streaming tokens never
// re-render them. See docs/teaching-blocks.md for the command language.
import "katex/dist/katex.min.css";
import "./board.css";
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Camera } from "./camera";
import { BoardEngine } from "./engine";
import { renderPNG } from "./export";
import { InkSurface } from "./ink";
import { whenHandFontReady } from "./measure";
import { SceneBuilder } from "./scene";
import { Stage } from "./stage";
import { DEFAULT_PALETTE, SLATE, readPalette, surfaceLayers, type Palette } from "./texture";

export interface BoardProps {
  /** Command lines (docs/teaching-blocks.md). Grows while streaming. For `extend` boards the
   *  caller passes the previous board's source + "\n" + this block's body. */
  source: string;
  mode: "board" | "explainer";
  title?: string;
  /** More lines may still arrive. */
  live: boolean;
  /** Student can draw on top of the board with pointer/pen. */
  inkEnabled?: boolean;
  onInkChange?: (hasInk: boolean) => void;
  /** Fill the parent's height instead of keeping a 5:3 box; the camera fits the drawing to it. */
  fill?: boolean;
}

export interface BoardHandle {
  /** PNG data URL of the board including student ink, for sending to the tutor. */
  exportPNG(): Promise<string>;
  clearInk(): void;
}

let instances = 0;

const reducedMotionQuery = () => (typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null);

export const Board = forwardRef<BoardHandle, BoardProps>(function Board(props, ref) {
  const { source, mode, title, live, inkEnabled = false, onInkChange, fill = false } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const stageHostRef = useRef<HTMLDivElement>(null);
  const inkSvgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const engineRef = useRef<BoardEngine | null>(null);
  const inkRef = useRef<InkSurface | null>(null);
  const colorsRef = useRef<{ palette: Palette; slate: string }>({ palette: DEFAULT_PALETTE, slate: SLATE });
  const [engine, setEngine] = useState<BoardEngine | null>(null);
  const latest = useRef({ source, live, title });
  latest.current = { source, live, title };
  const onInkRef = useRef(onInkChange);
  onInkRef.current = onInkChange;

  // Engine + stage live as long as the mode does. Initial source: instant unless live.
  useLayoutEffect(() => {
    const host = stageHostRef.current!;
    const colors = readPalette(rootRef.current ?? host);
    colorsRef.current = colors;
    const stage = new Stage(host, colors.palette, `mb${++instances}`);
    const mq = reducedMotionQuery();
    const camera = new Camera([stage.svg, inkSvgRef.current!], surfaceRef.current!, () => !!mq?.matches);
    stage.setCamera(camera);
    const eng = new BoardEngine({ stage, mode, reducedMotion: !!mq?.matches, ready: whenHandFontReady() });
    const t = latest.current.title;
    stage.setLabel(t ? `Chalkboard: ${t}` : "Chalkboard");
    eng.setSource(latest.current.source, latest.current.live);
    const onMq = () => eng.setReducedMotion(!!mq?.matches);
    mq?.addEventListener?.("change", onMq);
    stageRef.current = stage;
    engineRef.current = eng;
    inkRef.current?.setPaint(stage.paint("yellow"));
    setEngine(eng);
    return () => {
      mq?.removeEventListener?.("change", onMq);
      eng.destroy();
      camera.destroy();
      stage.destroy();
      stageRef.current = null;
      engineRef.current = null;
    };
  }, [mode]);

  useLayoutEffect(() => {
    engineRef.current?.setSource(source, live);
  }, [source, live]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.setLabel(title ? `Chalkboard: ${title}` : "Chalkboard");
  }, [title, engine]);

  // Ink survives mode changes; it only needs the overlay element.
  useLayoutEffect(() => {
    const svg = inkSvgRef.current!;
    const ink = new InkSurface(svg, stageRef.current?.paint("yellow") ?? colorsRef.current.palette.yellow, (has) => onInkRef.current?.(has));
    inkRef.current = ink;
    return () => {
      ink.destroy();
      inkRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    inkRef.current?.setEnabled(inkEnabled);
  }, [inkEnabled]);

  useImperativeHandle(
    ref,
    () => ({
      async exportPNG() {
        const stage = stageRef.current;
        const t = latest.current.title;
        return renderPNG({
          elements: stage ? stage.visible() : [],
          title: t ? SceneBuilder.title(t) : null,
          ink: inkRef.current ? inkRef.current.strokes.map((s) => s.d) : [],
          palette: colorsRef.current.palette,
          slate: colorsRef.current.slate,
        });
      },
      clearInk() {
        inkRef.current?.clear();
      },
    }),
    [],
  );

  const surface = surfaceLayers();
  return (
    <div className="mb-root" ref={rootRef} data-fill={fill || undefined}>
      <div className="mb-board" ref={surfaceRef} style={surface ? { backgroundImage: `url(${surface.grain}), url(${surface.haze})` } : undefined}>
        <div className="mb-stage" ref={stageHostRef} />
        {title && (
          <span className="mb-title-tag" aria-hidden="true">
            {title}
          </span>
        )}
        <svg className="mb-ink" ref={inkSvgRef} data-enabled={inkEnabled} aria-hidden={!inkEnabled} aria-label={inkEnabled ? "Drawing area: sketch on the board" : undefined} />
      </div>
      {mode === "explainer" && engine && <Player engine={engine} />}
    </div>
  );
});

function Player({ engine }: { engine: BoardEngine }) {
  const s = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
  const n = s.steps.length;
  const shown = s.current >= 0 ? s.current : 0;
  const caption = s.steps[shown]?.caption ?? "";
  const canPlay = !!s.steps[0]?.complete;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      engine.step(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      engine.step(-1);
    } else if ((e.key === " " || e.key === "Spacebar") && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      engine.toggle();
    }
  };

  return (
    <div className="mb-player" role="group" aria-label="Walkthrough player. Space plays or pauses, arrow keys change step." tabIndex={0} onKeyDown={onKeyDown}>
      <p className="mb-caption" key={shown} aria-live="polite" data-waiting={s.waiting || undefined}>
        {caption || (n === 0 ? "Getting the walkthrough ready…" : " ")}
      </p>
      <div className="mb-controls">
        <button type="button" className="mb-board-btn" onClick={() => engine.toggle()} disabled={!canPlay} aria-label={s.playing ? "Pause" : s.done ? "Play again from the start" : "Play"}>
          {s.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" className="mb-board-btn" onClick={() => engine.replay()} disabled={!canPlay} aria-label="Replay from the start">
          <ReplayIcon />
        </button>
        <ol className="mb-steps" aria-label="Steps">
          {s.steps.map((st, i) => (
            <li key={i}>
              <button
                type="button"
                className="mb-step"
                data-state={i < s.current ? "done" : i === s.current ? "current" : "next"}
                aria-current={i === s.current ? "step" : undefined}
                disabled={!st.complete}
                aria-label={`Step ${i + 1} of ${n}${st.caption ? `: ${st.caption}` : ""}`}
                title={st.caption || undefined}
                onClick={() => engine.goTo(i)}
              >
                <span className="mb-step-n" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="mb-step-bar" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
        {n > 0 && (
          <span className="mb-count" aria-hidden="true">
            {Math.max(1, s.current + 1)} / {n}
          </span>
        )}
      </div>
    </div>
  );
}

const iconProps = { width: 18, height: 18, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

function PlayIcon() {
  return (
    <svg {...iconProps}>
      <path d="M6.5 4.5v11l9-5.5z" fill="currentColor" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg {...iconProps}>
      <path d="M7 4.5v11M13 4.5v11" strokeWidth={2.6} />
    </svg>
  );
}

function ReplayIcon() {
  return (
    <svg {...iconProps}>
      <path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1" />
      <path d="M4 3.5v3.2h3.2" />
    </svg>
  );
}
