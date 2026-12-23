// Dev demo for the chalkboard: simulates streaming (one line every ~120ms).
// Served by `npx vite` at http://localhost:5317/board/demo.html
import "../styles/tokens.css";
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Board, type BoardHandle } from "./Board";

const FREE_BODY = `rect 400 300 200 100 #block label="block" fill
line 250 400 750 400 color=dim
arrow 500 300 500 150 color=blue label="normal force N" #n
arrow 500 400 500 550 color=pink label="weight mg" #w
arrow 600 350 760 350 color=green label="push F" dashed
arrow 400 350 260 350 color=orange label="friction f"
text 960 70 "What balances what?" size=lg color=yellow
eq 60 520 "\\sum F_y = N - mg = 0" color=yellow
highlight #n`;

const PLOT = `axes 90 60 560 460 -4 4 -2 6 xlabel="x" ylabel="y" grid
plot "x^2/2 - 1" color=yellow #parabola
plot "sin(2x)" color=blue
plot "tan(x)" color=pink from=-1.4 to=1.4
point 2 1 label="(2, 1)" color=yellow
point 0 -1 label="vertex" color=green
text 700 120 "Where do they cross?" size=md color=yellow
eq 700 200 "y = \\frac{x^2}{2} - 1" color=yellow
eq 700 270 "y = \\sin 2x" color=blue
table 700 340 "x|x²/2 − 1" "0|−1" "2|1" "3|3.5"`;

const CONCEPT = `node 500 90 "Photosynthesis" #ps color=yellow
node 200 260 "Light" #light
node 500 300 "Chloroplast" #cp color=green
node 800 260 "CO₂ + H₂O" #in
node 330 500 "Glucose" #glu color=orange
node 680 500 "Oxygen" #o2 color=blue
edge #light #cp directed label="powers"
edge #in #cp directed label="raw material"
edge #cp #ps label="site of"
edge #cp #glu directed label="makes"
edge #cp #o2 directed label="releases" dashed
edge #glu #o2 dashed
highlight #cp color=green`;

const EXPLAINER = `step "We want 23 in a sorted list of eight numbers."
table 140 80 "2|5|8|12|16|23|38|56" size=md
text 140 200 "target: 23" color=yellow #t
step "Look at the middle element first: 12."
arrow 470 300 470 175 color=yellow #mid label="middle"
wait 0.6
highlight #mid
step "23 is bigger than 12, so the whole left half can go."
rect 135 84 405 70 color=pink dashed #left
line 140 120 530 120 color=pink
erase #mid
text 140 330 "8 → 4 candidates" color=pink
step "Repeat on what is left: each look halves the list."
arrow 700 300 700 175 color=green label="new middle: 23"
text 140 400 "4 → 2 → 1: about log₂ n looks" color=green
eq 140 480 "\\lceil \\log_2 8 \\rceil = 3" color=yellow`;

const SLIDERS = `axes 80 60 560 460 -4 4 -2 8 xlabel="x" ylabel="y" grid
slider a -2 3 value=1 step=0.1 label="a" color=yellow
slider b -3 3 value=0 step=0.5 color=blue
plot "a x^2 + b" color=yellow
point 0 "b" label="vertex (0, {b})" color=blue
text 700 120 "y = a x² + b" color=yellow size=lg
text 700 200 "a = {a}, b = {b}" color=dim
text 700 280 "What does a do\\nwhen it is negative?" color=white`;

const TANGENT = `axes 80 60 560 460 -3 3 -1 9 xlabel="x" ylabel="y" grid
plot "x^2" color=yellow
point 1 1 #P drag on="x^2" color=pink
plot "2P.x(x - P.x) + P.x^2" color=blue dashed
text 700 120 "slope at P: {2p.x}" color=pink size=lg
text 700 200 "tangent to y = x²" color=blue
text 700 280 "Drag P along the curve." color=dim`;

const BALL = `axes 80 60 860 460 0 45 0 22 xlabel="metres" ylabel="height"
slider a 10 80 value=45 step=1 label="angle" color=blue
slider t 0 4.1 play label="time" color=yellow
point 35.3 0 label="basket" color=orange
plot "x*tan(a*pi/180) - 4.9x^2/(20cos(a*pi/180))^2" to="20cos(a*pi/180)*t" color=yellow dashed
point "20cos(a*pi/180)*t" "20sin(a*pi/180)*t - 4.9t^2" color=yellow
goal "|20cos(a*pi/180)*t - 35.3| < 1.2 and |20sin(a*pi/180)*t - 4.9t^2| < 0.6 and t > 1" "land the ball in the basket"`;

function useStream(text: string, run: number, ms = 120) {
  const lines = text.split("\n");
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    let i = 0;
    const id = setInterval(() => {
      i++;
      setN(i);
      if (i >= lines.length) clearInterval(id);
    }, ms);
    return () => clearInterval(id);
  }, [text, run]);
  return { source: lines.slice(0, n).join("\n"), live: n < lines.length };
}

function Demo({ name, text, mode = "board", ink = false, fill = false }: { name: string; text: string; mode?: "board" | "explainer"; ink?: boolean; fill?: boolean }) {
  const [run, setRun] = useState(0);
  const [stat, setStat] = useState(false);
  const { source, live } = useStream(text, run);
  const ref = useRef<BoardHandle>(null);
  const [png, setPng] = useState("");
  const [hasInk, setHasInk] = useState(false);
  const [inking, setInking] = useState(ink);
  const [explored, setExplored] = useState("");
  const board = stat ? (
    <Board key={`s${run}`} source={text} live={false} mode={mode} title={name} onInteract={setExplored} fill={fill} />
  ) : (
    <Board key={run} ref={ref} source={source} live={live} mode={mode} title={name} inkEnabled={inking} onInkChange={setHasInk} onInteract={setExplored} fill={fill} />
  );
  return (
    <section className="demo">
      <header>
        <h2>{name}</h2>
        <button onClick={() => (setStat(false), setRun((r) => r + 1))}>Stream again</button>
        <button onClick={() => (setStat(true), setRun((r) => r + 1))}>Reopen (not live)</button>
      </header>
      {fill ? <div className="fill">{board}</div> : board}
      {explored && <p className="row">onInteract: {explored}</p>}
      {ink && (
        <div className="row">
          <button onClick={() => setInking(!inking)} aria-pressed={inking}>
            {inking ? "Ink on" : "Ink off"}
          </button>
          <button onClick={async () => setPng((await ref.current?.exportPNG()) ?? "")}>Export PNG</button>
          <button onClick={() => ref.current?.clearInk()} disabled={!hasInk}>
            Clear ink
          </button>
          <span>{hasInk ? "Ink on the board" : "Draw on the board with mouse, touch or pen"}</span>
        </div>
      )}
      {png && <img className="png" src={png} alt="Exported board" />}
    </section>
  );
}

function App() {
  return (
    <main>
      <h1>Chalkboard</h1>
      <Demo name="Forces on a resting block" text={FREE_BODY} />
      <Demo name="Parabola and friends" text={PLOT} />
      <Demo name="What photosynthesis needs" text={CONCEPT} />
      <Demo name="Binary search" text={EXPLAINER} mode="explainer" />
      <Demo name="Stretch and shift a parabola" text={SLIDERS} ink />
      <Demo name="Throw the ball" text={BALL} />
      <Demo name="Tangent to y = x²" text={TANGENT} ink />
      <Demo name="Tangent, side panel (fill)" text={TANGENT} fill />
      <Demo name="Sketch on it" text={FREE_BODY} ink />
    </main>
  );
}

const css = document.createElement("style");
css.textContent = `
main { max-width: 760px; margin: 0 auto; padding: 32px 20px 80px; }
h1 { font-size: var(--text-xl); margin: 0 0 24px; }
.demo { margin-bottom: 48px; }
.demo header, .row { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
.row { margin: 10px 0 0; color: var(--ink-2); font-size: var(--text-sm); }
.demo h2 { font-size: var(--text-lg); margin: 0 auto 0 0; }
button { border: 1px solid var(--rule); background: var(--paper-2); border-radius: var(--r-sm); padding: 4px 10px; cursor: pointer; font-size: var(--text-sm); }
.fill { height: 420px; }
.png { width: 100%; margin-top: 12px; border-radius: var(--r-md); border: 1px solid var(--rule); }
`;
document.head.append(css);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
