// Interactive boards: sliders and draggable points. Everything here is pure (no DOM), so the
// value rules are unit-testable. The scene builds elements that read variables (see `Live` in
// scene.ts); `VarState` holds the current values; interact.ts wires it to the page.

import { niceStep } from "./geometry";
import type { ChalkColor } from "./parse";
import type { Frame } from "./plot";

export type Values = ReadonlyMap<string, number>;

export interface SliderSpec {
  /** Variable name (lowercase). */
  name: string;
  label: string;
  min: number;
  max: number;
  /** Starting value (already on the step grid). */
  value: number;
  step: number;
  /** Has a play button that sweeps it from min to max. */
  play?: boolean;
  color: ChalkColor;
}

export interface GoalSpec {
  condition: string;
  /** What to do, in words, shown to the student. */
  label: string;
  /** Variables the condition reads. */
  deps: string[];
  met(values: Values): boolean;
}

/** Progress on the board's goal. */
export interface GoalState {
  label: string;
  reached: boolean;
  /** Tries up to and including the first success. */
  tries: number;
}

export interface DragSpec {
  /** Variable names of its coordinates: `p.x`/`p.y`, or internal names when it has no id. */
  xName: string;
  yName: string;
  /** Name for the summary and the aria label: the id as written, or "point". */
  name: string;
  color: ChalkColor;
  frame: Frame;
  /** Starting position, inside the frame. */
  x0: number;
  y0: number;
  snap?: number;
  /** Pointer rounding without `snap`: fine enough that dragging feels continuous. */
  gridX: number;
  gridY: number;
  /** For `on=` points: y from x and the other variables. */
  onFn?: (x: number, values: Values) => number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Decimal places needed to write `v` (0.25 -> 2, 1 -> 0), at most 6. */
export function decimalsOf(v: number): number {
  if (!Number.isFinite(v)) return 0;
  for (let d = 0; d < 6; d++) {
    const s = v * 10 ** d;
    if (Math.abs(s - Math.round(s)) < 1e-7 * Math.max(1, Math.abs(s))) return d;
  }
  return 6;
}

/**
 * A value for display: at the step's precision when there is one ("1.0" for step 0.1), else
 * about 3 significant digits. `plain` is for text sent to the tutor: ASCII minus, no trailing
 * zeros, "undefined" for NaN.
 */
export function formatValue(v: number, step?: number, plain = false): string {
  if (!Number.isFinite(v)) return plain ? "undefined" : "–";
  let s: string;
  if (step !== undefined && step > 0) s = v.toFixed(decimalsOf(step));
  else if (Math.abs(v) < 1e-9) s = "0";
  else if (Math.abs(v) >= 1000) s = v.toFixed(0);
  else s = String(Number(v.toPrecision(3)));
  if (Number(s) === 0) s = s.replace("-", "");
  if (plain) {
    if (s.includes(".") && !s.includes("e")) s = s.replace(/\.?0+$/, "");
    return s;
  }
  return s.replace("-", "−");
}

/** A coordinate for display: "1.5", not "1.50" (the point moves, so its width may change). */
export function formatCoord(v: number, step?: number): string {
  return formatValue(v, step).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Default slider step: about a hundred positions across the range, on a nice number. */
export function defaultStep(min: number, max: number): number {
  return niceStep(max - min, 100);
}

/** How long a play button takes to sweep the range: one unit per second, within 3 to 10 seconds. */
export function playSeconds(s: { min: number; max: number }): number {
  return clamp(s.max - s.min, 3, 10);
}

/** Rounds to the slider's grid (counted from min, like `<input type="range">`), inside its range. */
export function snapSlider(s: { min: number; max: number; step: number }, v: number): number {
  if (!Number.isFinite(v)) return s.min;
  const k = Math.round((v - s.min) / s.step);
  const out = clamp(s.min + k * s.step, s.min, s.max);
  return Number(out.toFixed(Math.max(decimalsOf(s.step), decimalsOf(s.min))));
}

function roundTo(v: number, step: number): number {
  if (!(step > 0)) return v;
  return Number((Math.round(v / step) * step).toFixed(decimalsOf(step)));
}

const inY = (f: Frame, y: number) => Number.isFinite(y) && y >= f.ymin && y <= f.ymax;

/** Grid for pointer dragging and the arrow-key step of a draggable point on this frame. */
export function dragSteps(f: Frame, snap?: number) {
  return {
    gridX: niceStep(f.xmax - f.xmin, 100),
    gridY: niceStep(f.ymax - f.ymin, 100),
    keyX: snap ?? niceStep(f.xmax - f.xmin, 40),
    keyY: snap ?? niceStep(f.ymax - f.ymin, 40),
  };
}

/**
 * Where dragging toward (mx, my) puts a point: snapped, inside the frame, and on its curve for
 * `on=` points (y = on(x)). Where the curve leaves the frame, the point stops at the last
 * x where it is still visible. Null when it cannot move at all.
 */
export function dragTo(d: Pick<DragSpec, "frame" | "snap" | "gridX" | "gridY">, on: ((x: number) => number) | undefined, mx: number, my: number, fromX: number): { x: number; y: number } | null {
  const f = d.frame;
  let x = clamp(roundTo(mx, d.snap ?? d.gridX), f.xmin, f.xmax);
  if (!on) return { x, y: clamp(roundTo(my, d.snap ?? d.gridY), f.ymin, f.ymax) };
  let y = on(x);
  if (inY(f, y)) return { x, y };
  if (!inY(f, on(fromX))) return null;
  let lo = fromX;
  let hi = x;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (inY(f, on(m))) lo = m;
    else hi = m;
  }
  x = lo;
  y = on(x);
  return { x, y };
}

/** Starting x for an `on=` point: x0 if the curve is visible there, else the nearest x where it is. */
export function settleOn(f: Frame, on: (x: number) => number, x0: number): number | null {
  const x = clamp(x0, f.xmin, f.xmax);
  if (inY(f, on(x))) return x;
  let best: number | null = null;
  for (let i = 0; i <= 400; i++) {
    const c = f.xmin + ((f.xmax - f.xmin) * i) / 400;
    if (inY(f, on(c)) && (best === null || Math.abs(c - x) < Math.abs(best - x))) best = c;
  }
  return best;
}

export type TextPart = string | { src: string };

/** Splits "slope: {2p.x}" into literal text and `{expression}` parts. Nested braces stay inside. */
export function splitInterp(text: string): TextPart[] {
  const out: TextPart[] = [];
  let lit = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === "{") {
      let depth = 1;
      let j = i + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth++;
        else if (text[j] === "}") depth--;
        j++;
      }
      if (depth === 0) {
        if (lit) out.push(lit);
        lit = "";
        out.push({ src: text.slice(i + 1, j - 1) });
        i = j;
        continue;
      }
    }
    lit += c;
    i++;
  }
  if (lit) out.push(lit);
  return out;
}

/** Compact text for the tutor: "a = 1.5, b = 0; P = (2, 4)". */
export function summarize(sliders: { name: string; value: number; step: number }[], points: { name: string; x: number; y: number; stepX?: number; stepY?: number }[]): string {
  const s = sliders.map((v) => `${v.name} = ${formatValue(v.value, v.step, true)}`).join(", ");
  const p = points.map((v) => `${v.name} = (${formatValue(v.x, v.stepX, true)}, ${formatValue(v.y, v.stepY, true)})`).join(", ");
  return [s, p].filter(Boolean).join("; ");
}

/**
 * Current values of a board's variables. Values the student set are remembered by name, so
 * they survive the board being rebuilt (explainer jumps, a re-render while lines stream in).
 */
export class VarState {
  readonly values = new Map<string, number>();
  sliders: SliderSpec[] = [];
  readonly drags = new Map<number, DragSpec>();
  private user = new Map<string, number>();
  private settled = new Map<string, number>();

  /** Forgets what is on the board, keeping the student's values. */
  reset() {
    this.values.clear();
    this.settled.clear();
    this.sliders = [];
    this.drags.clear();
  }

  addSlider(spec: SliderSpec) {
    const u = this.user.get(spec.name);
    const v = u !== undefined && u >= spec.min && u <= spec.max ? snapSlider(spec, u) : spec.value;
    this.values.set(spec.name, v);
    const i = this.sliders.findIndex((s) => s.name === spec.name);
    if (i >= 0) this.sliders[i] = spec;
    else this.sliders.push(spec);
  }

  addDrag(key: number, d: DragSpec) {
    const f = d.frame;
    const ux = this.user.get(d.xName);
    const x = ux !== undefined && ux >= f.xmin && ux <= f.xmax ? ux : d.x0;
    this.values.set(d.xName, x);
    if (!d.onFn) {
      const uy = this.user.get(d.yName);
      this.values.set(d.yName, uy !== undefined && uy >= f.ymin && uy <= f.ymax ? uy : d.y0);
    }
    this.drags.delete(key);
    this.drags.set(key, d);
    this.derive();
  }

  removeDrag(key: number) {
    this.drags.delete(key);
  }

  /** Student moved a slider. Returns false when nothing changed. */
  setSlider(name: string, v: number): boolean {
    const s = this.sliders.find((q) => q.name === name);
    if (!s) return false;
    const val = snapSlider(s, v);
    this.user.set(name, val);
    if (this.values.get(name) === val) return false;
    this.values.set(name, val);
    return true;
  }

  /** The play button is moving a slider: set it between steps, so the motion is smooth. */
  sweep(name: string, v: number) {
    const s = this.sliders.find((q) => q.name === name);
    if (!s) return;
    const val = clamp(v, s.min, s.max);
    this.user.set(name, val);
    this.values.set(name, val);
  }

  /** Student dragged a point toward (mx, my), in math units. Returns false when it did not move. */
  dragTo(key: number, mx: number, my: number): boolean {
    const d = this.drags.get(key);
    if (!d) return false;
    const on = this.onOf(d);
    const cur = this.point(key)!;
    const p = dragTo(d, on, mx, my, cur.x);
    if (!p || (p.x === cur.x && p.y === cur.y)) return false;
    this.user.set(d.xName, p.x);
    this.values.set(d.xName, p.x);
    if (!on) {
      this.user.set(d.yName, p.y);
      this.values.set(d.yName, p.y);
    } else this.values.set(d.yName, p.y);
    return true;
  }

  /** Arrow keys: move by whole key steps (dx, dy are step counts). */
  nudge(key: number, dx: number, dy: number): boolean {
    const d = this.drags.get(key);
    const cur = this.point(key);
    if (!d || !cur) return false;
    const k = dragSteps(d.frame, d.snap);
    // Off-grid starts (after hitting the curve's edge) land back on the grid first.
    return this.dragTo(key, cur.x + dx * k.keyX, (Number.isFinite(cur.y) ? cur.y : d.y0) + dy * k.keyY);
  }

  point(key: number): { x: number; y: number; visible: boolean } | null {
    const d = this.drags.get(key);
    if (!d) return null;
    const x = this.values.get(d.xName) ?? d.x0;
    const y = this.values.get(d.yName) ?? d.y0;
    const f = d.frame;
    return { x, y, visible: inY(f, y) && x >= f.xmin && x <= f.xmax };
  }

  /**
   * Recomputes values that follow others (y of `on=` points, in the order they were added)
   * and returns every name whose value changed since the last call.
   */
  settle(): Set<string> {
    this.derive();
    const changed = new Set<string>();
    for (const [n, v] of this.values) {
      if (!Object.is(this.settled.get(n), v)) {
        changed.add(n);
        this.settled.set(n, v);
      }
    }
    return changed;
  }

  summary(): string {
    return summarize(
      this.sliders.map((s) => ({ name: s.name, value: this.values.get(s.name) ?? s.value, step: s.step })),
      [...this.drags.entries()].map(([key, d]) => {
        const p = this.point(key)!;
        return { name: d.name, x: p.x, y: p.y, stepX: d.snap ?? d.gridX, stepY: d.onFn ? undefined : (d.snap ?? d.gridY) };
      }),
    );
  }

  private onOf(d: DragSpec): ((x: number) => number) | undefined {
    const fn = d.onFn;
    return fn ? (x) => fn(x, this.values) : undefined;
  }

  private derive() {
    for (const d of this.drags.values()) {
      if (d.onFn) this.values.set(d.yName, d.onFn(this.values.get(d.xName) ?? d.x0, this.values));
    }
  }
}
