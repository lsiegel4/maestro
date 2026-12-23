// Turns parsed commands into drawable elements and timeline actions. Pure (no DOM), and
// incremental: push() one command at a time as lines stream in. All geometry is computed
// here once, so replaying a board (explainer jumps) never recomputes or re-randomizes.

import { VAR_NAME, type Align, type ChalkColor, type Command, type CommandName } from "./parse";
import { compileCondition, compileExprIn, conditionSides, exprVars, stripLhs } from "./expr";
import {
  type Box,
  type Pt,
  arrowHead,
  bentSegment,
  boxExit,
  chalkEllipse,
  chalkRect,
  chalkRoundRect,
  chalkSegment,
  dist,
  formatTick,
  hash,
  niceStep,
  polyLength,
  ptsBox,
  rng,
  smoothPath,
  ticks,
  toPathD,
  unionBox,
  type Rand,
} from "./geometry";
import { FONT_SIZE, LINE_HEIGHT, type Measure, measureText } from "./measure";
import { type Frame, samplePlot, toScreen } from "./plot";
import { type DragSpec, type GoalSpec, type SliderSpec, type Values, defaultStep, dragSteps, formatCoord, formatValue, settleOn, snapSlider, splitInterp } from "./vars";

export const BOARD_W = 1000;
export const BOARD_H = 600;

/** Board units: 1000x600, or a pinned photo's shape. */
export interface BoardSize {
  w: number;
  h: number;
}
export const FULL_SIZE: BoardSize = { w: BOARD_W, h: BOARD_H };

/** What placing text needs: how wide it is, and the board it must stay on. */
interface Pen extends BoardSize {
  measure: Measure;
}
const MARGIN = 8;

export const STROKE_W = 3.6;
const LABEL_SIZE = 23;
const TICK_SIZE = 16;

export interface StrokePrim {
  t: "stroke";
  d: string;
  /** Exact polyline length, for the draw-on dash animation. */
  len: number;
  color: ChalkColor;
  width: number;
  alpha: number;
  dashed?: boolean;
  /** Many small subpaths (ticks, grid): reveal by fading instead of drawing. */
  fade?: boolean;
}

export interface FillPrim {
  t: "fill";
  d: string;
  color: ChalkColor;
  alpha: number;
}

export interface TextPrim {
  t: "text";
  /** Anchor x and vertical center of the whole block. */
  x: number;
  y: number;
  lines: string[];
  size: number;
  anchor: Align;
  color: ChalkColor;
  alpha: number;
  box: Box;
  fade?: boolean;
}

export interface EqPrim {
  t: "eq";
  x: number;
  y: number;
  tex: string;
  size: number;
  anchor: Align;
  color: ChalkColor;
  /** Estimate only; the DOM knows the real size after KaTeX renders. */
  box: Box;
}

export type Prim = StrokePrim | FillPrim | TextPrim | EqPrim;

export type Shape = "box" | "circle";

export interface Built {
  prims: Prim[];
  box: Box;
  shape: Shape;
}

/** An element that reads variables: redrawn in place (no animation) when one of `deps` changes. */
export interface Live {
  deps: string[];
  /** Draws it for these values (a name missing from `values` keeps its starting value). */
  build(values: Values): Built;
}

export interface SceneElement extends Built {
  key: number;
  id?: string;
  kind: CommandName | "title";
  live?: Live;
  /** A draggable point; interact.ts gives it a handle. */
  drag?: DragSpec;
}

export type Action =
  | { type: "add"; el: SceneElement }
  /** A slider control appears (or a redeclared one changes). */
  | { type: "slider"; slider: SliderSpec }
  /** What the student should make happen; a later goal replaces it. */
  | { type: "goal"; goal: GoalSpec }
  | { type: "highlight"; key: number; color: ChalkColor }
  | { type: "erase"; key: number }
  /** `to` is the element's absolute offset after the move. */
  | { type: "move"; key: number; to: Pt }
  | { type: "clear" }
  | { type: "step"; caption: string }
  | { type: "wait"; seconds: number };

interface Ref {
  el: SceneElement;
  offset: Pt;
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const NO_VALUES: Values = new Map();
const frameBox = (f: Frame): Box => ({ x: f.x, y: f.y, w: f.w, h: f.h });

export class SceneBuilder {
  private nextKey = 1;
  private byId = new Map<string, Ref>();
  private frame: Frame | null = null;
  private edgePairs = new Map<string, number>();
  /** Declared variables in order, with starting values and display steps. */
  private vars = new Map<string, { value: number; step?: number }>();

  private pen: Pen;

  /** On a pinned photo, a point without axes sits at board units (y down, like every other mark). */
  private photoFrame: Frame | null = null;

  /** `size` is a pinned photo's; leave it out for an ordinary board. */
  constructor(measure: Measure = measureText, size?: BoardSize) {
    this.pen = { measure, ...(size ?? FULL_SIZE) };
    if (size) this.photoFrame = { x: 0, y: size.h, w: size.w, h: -size.h, xmin: 0, xmax: size.w, ymin: 0, ymax: size.h };
  }

  /** Variables declared so far (sliders, then `p.x`/`p.y` of draggable points). */
  get varNames(): string[] {
    return [...this.vars.keys()];
  }

  get hasFrame(): boolean {
    return this.frame !== null;
  }

  /** Converts one command into zero or more actions. Never throws. */
  push(cmd: Command, seedText = ""): Action[] {
    try {
      return this.pushUnsafe(cmd, seedText);
    } catch {
      return [];
    }
  }

  private pushUnsafe(cmd: Command, seedText: string): Action[] {
    switch (cmd.cmd) {
      case "highlight": {
        const ref = this.byId.get(cmd.target);
        return ref ? [{ type: "highlight", key: ref.el.key, color: cmd.color }] : [];
      }
      case "erase": {
        const ref = this.byId.get(cmd.target);
        if (!ref) return [];
        this.byId.delete(cmd.target);
        return [{ type: "erase", key: ref.el.key }];
      }
      case "move": {
        const ref = this.byId.get(cmd.target);
        if (!ref) return [];
        ref.offset = [ref.offset[0] + cmd.dx, ref.offset[1] + cmd.dy];
        return [{ type: "move", key: ref.el.key, to: ref.offset }];
      }
      case "clear":
        this.byId.clear();
        this.frame = null;
        this.edgePairs.clear();
        this.vars.clear();
        return [{ type: "clear" }];
      case "slider": {
        const step = cmd.step ?? defaultStep(cmd.min, cmd.max);
        const spec: SliderSpec = { name: cmd.name, label: cmd.label, min: cmd.min, max: cmd.max, step, play: cmd.play, color: cmd.color, value: cmd.min };
        spec.value = snapSlider(spec, cmd.value ?? cmd.min);
        this.vars.set(cmd.name, { value: spec.value, step });
        return [{ type: "slider", slider: spec }];
      }
      case "goal": {
        const names = this.varNames;
        const met = compileCondition(cmd.condition, names);
        const deps = [...new Set(conditionSides(cmd.condition).flatMap((s) => exprVars(s, names) ?? []))];
        if (!met || deps.length === 0) return [];
        const init = names.map((n) => this.vars.get(n)!.value);
        return [{ type: "goal", goal: { condition: cmd.condition, label: cmd.label, deps, met: (values) => met(names.map((n, i) => values.get(n) ?? init[i]!)) } }];
      }
      case "step":
        return [{ type: "step", caption: cmd.caption }];
      case "wait":
        return [{ type: "wait", seconds: cmd.seconds }];
      default: {
        const key = this.nextKey++;
        const r = rng(hash(seedText || JSON.stringify(cmd)) ^ Math.imul(key, 0x9e3779b1));
        const built = this.build(cmd, r, key);
        if (!built || (built.prims.length === 0 && !built.live)) return [];
        const el: SceneElement = { key, id: cmd.id, kind: cmd.cmd, ...built };
        if (cmd.id) this.byId.set(cmd.id, { el, offset: [0, 0] });
        return [{ type: "add", el }];
      }
    }
  }

  /** A title element (not part of the source), drawn small in the top-left corner. */
  static title(text: string, measure: Measure = measureText): SceneElement {
    const size = 17;
    const t = textBlock(text.split("\n").slice(0, 1), 18, 24, size, "start", "dim", { measure, ...FULL_SIZE }, 0.8);
    return { key: 0, kind: "title", prims: [t], box: t.box, shape: "box" };
  }

  /** Compiles `src` over the declared variables (with the curve variable x first if `withX`). */
  private compile(src: string, withX: boolean) {
    const names = this.varNames;
    const all = withX ? ["x", ...names] : names;
    const fn = compileExprIn(src, all);
    if (!fn) return null;
    const deps = (exprVars(src, all) ?? []).filter((n) => n !== "x");
    const init = names.map((n) => this.vars.get(n)!.value);
    /** The expression for these values, as a function of x. */
    const bind = (values: Values) => {
      const env = withX ? [0] : [];
      names.forEach((n, i) => env.push(values.get(n) ?? init[i]!));
      return (x = 0) => {
        if (withX) env[0] = x;
        return fn(env);
      };
    };
    return { deps, bind };
  }

  /** A text with `{expression}` parts that read variables; null when it has none. */
  private interp(text: string): { deps: string[]; render(values: Values): string } | null {
    if (!text.includes("{")) return null;
    const parts = splitInterp(text).map((p) => {
      if (typeof p === "string") return p;
      const c = this.compile(p.src, false);
      // Anything else in braces is literal text ("{1, 2, 3}").
      if (!c || c.deps.length === 0) return `{${p.src}}`;
      return { ...c, step: this.vars.get(p.src.trim().toLowerCase())?.step };
    });
    const exprs = parts.filter((p) => typeof p !== "string");
    if (exprs.length === 0) return null;
    return {
      deps: [...new Set(exprs.flatMap((p) => p.deps))],
      render: (values) => parts.map((p) => (typeof p === "string" ? p : formatValue(p.bind(values)(), p.step))).join(""),
    };
  }

  private build(cmd: Command, r: Rand, key: number): (Built & { live?: Live; drag?: DragSpec }) | null {
    const m = this.pen;
    switch (cmd.cmd) {
      case "text": {
        const make = (text: string): Built => {
          const t = textBlock(text.split("\n"), cmd.x, cmd.y, FONT_SIZE[cmd.size], cmd.align, cmd.color, m);
          return { prims: [t], box: t.box, shape: "box" };
        };
        const ip = this.interp(cmd.text);
        if (!ip) return make(cmd.text);
        return { ...make(ip.render(NO_VALUES)), live: { deps: ip.deps, build: (v) => make(ip.render(v)) } };
      }
      case "eq": {
        const size = FONT_SIZE[cmd.size];
        const w = estimateTexWidth(cmd.tex) * size;
        const h = size * (/\\frac|\\dfrac|\\sum|\\int|\\over/.test(cmd.tex) ? 2.3 : 1.35);
        const fit = fitBox(cmd.x, cmd.y, w, h, cmd.align, m);
        const prim: EqPrim = { t: "eq", x: fit.x, y: fit.y, tex: cmd.tex, size, anchor: cmd.align, color: cmd.color, box: fit.box };
        return { prims: [prim], box: fit.box, shape: "box" };
      }
      case "line": {
        const pts = chalkSegment([cmd.x1, cmd.y1], [cmd.x2, cmd.y2], r);
        return { prims: [stroke(pts, cmd.color, STROKE_W, cmd.dashed)], box: ptsBox(pts), shape: "box" };
      }
      case "arrow": {
        const a: Pt = [cmd.x1, cmd.y1];
        const b: Pt = [cmd.x2, cmd.y2];
        const shaft = chalkSegment(a, b, r);
        const prims: Prim[] = [stroke(shaft, cmd.color, STROKE_W, cmd.dashed)];
        const head = arrowHead(shaft[shaft.length - 2] ?? a, b);
        if (head.length) prims.push(stroke(head, cmd.color, STROKE_W));
        if (cmd.both) {
          const tail = arrowHead(shaft[1] ?? b, a);
          if (tail.length) prims.push(stroke(tail, cmd.color, STROKE_W));
        }
        const boxes = [ptsBox(shaft)];
        if (cmd.label) {
          const t = sideLabel(a, b, cmd.label, LABEL_SIZE, cmd.color, m);
          prims.push(t);
          boxes.push(t.box);
        }
        return { prims, box: unionBox(boxes), shape: "box" };
      }
      case "rect": {
        const pts = chalkRect(cmd.x, cmd.y, cmd.w, cmd.h, r);
        const prims: Prim[] = [];
        if (cmd.fill) prims.push(fill(rectPts(cmd.x, cmd.y, cmd.w, cmd.h), cmd.color));
        prims.push(stroke(pts, cmd.color, STROKE_W, cmd.dashed));
        if (cmd.label) prims.push(textBlock(cmd.label.split("\n"), cmd.x + cmd.w / 2, cmd.y + cmd.h / 2, labelSizeFor(cmd.label, cmd.w, m), "middle", cmd.color, m));
        return { prims, box: { x: cmd.x, y: cmd.y, w: cmd.w, h: cmd.h }, shape: "box" };
      }
      case "circle": {
        const pts = chalkEllipse(cmd.cx, cmd.cy, cmd.r, cmd.r, r);
        const prims: Prim[] = [];
        if (cmd.fill) prims.push(fill(circlePts(cmd.cx, cmd.cy, cmd.r), cmd.color));
        prims.push(stroke(pts, cmd.color, STROKE_W, cmd.dashed));
        if (cmd.label) prims.push(textBlock(cmd.label.split("\n"), cmd.cx, cmd.cy, labelSizeFor(cmd.label, cmd.r * 1.8, m), "middle", cmd.color, m));
        return { prims, box: { x: cmd.cx - cmd.r, y: cmd.cy - cmd.r, w: cmd.r * 2, h: cmd.r * 2 }, shape: "circle" };
      }
      case "dot": {
        const prims: Prim[] = [fill(circlePts(cmd.x, cmd.y, 6.5), cmd.color, 0.95)];
        const box: Box = { x: cmd.x - 7, y: cmd.y - 7, w: 14, h: 14 };
        if (cmd.label) {
          const t = cornerLabel(cmd.x, cmd.y, cmd.label, cmd.color, m);
          prims.push(t);
          return { prims, box: unionBox([box, t.box]), shape: "box" };
        }
        return { prims, box, shape: "circle" };
      }
      case "path": {
        let pts: Pt[];
        if (cmd.smooth) pts = smoothPath(cmd.points, cmd.closed);
        else {
          pts = [];
          const P = cmd.closed ? [...cmd.points, cmd.points[0]!] : cmd.points;
          for (let i = 1; i < P.length; i++) {
            const seg = chalkSegment(P[i - 1]!, P[i]!, r, 0.6);
            if (pts.length) seg.shift();
            pts.push(...seg);
          }
        }
        if (cmd.smooth && cmd.closed && pts.length) pts.push(pts[0]!);
        const prims: Prim[] = [];
        if (cmd.fill) prims.push(fill(cmd.smooth ? pts : cmd.points, cmd.color));
        prims.push(stroke(pts, cmd.color, STROKE_W, cmd.dashed));
        return { prims, box: ptsBox(pts), shape: "box" };
      }
      case "node": {
        const size = 24;
        const lines = cmd.label.split("\n");
        const tw = Math.max(...lines.map((l) => m.measure(l, size)));
        const w = Math.max(56, tw + 40);
        const h = lines.length * size * LINE_HEIGHT + 22;
        const x = cmd.x - w / 2;
        const y = cmd.y - h / 2;
        const pts = chalkRoundRect(x, y, w, h, 14, r);
        const t = textBlock(lines, cmd.x, cmd.y, size, "middle", cmd.color, m);
        return { prims: [stroke(pts, cmd.color, STROKE_W - 0.4), t], box: { x, y, w, h }, shape: "box" };
      }
      case "edge":
        return this.edge(cmd, r);
      case "table":
        return table(cmd, r, m);
      case "axes": {
        const built = axes(cmd, r, m);
        this.frame = { x: cmd.x, y: cmd.y, w: cmd.w, h: cmd.h, xmin: cmd.xmin, xmax: cmd.xmax, ymin: cmd.ymin, ymax: cmd.ymax };
        return built;
      }
      case "plot": {
        const f = this.frame;
        if (!f) return null;
        const c = this.compile(stripLhs(cmd.expr), true);
        if (!c) return null;
        // An end that reads a variable (`to=t`) draws the curve as far as the student has got.
        const end = (v: number | string | undefined, edge: number) => {
          const e = typeof v === "string" ? this.compile(v, false) : null;
          return { deps: e?.deps ?? [], at: (values: Values) => (e ? e.bind(values)() : typeof v === "number" ? v : edge) };
        };
        const from = end(cmd.from, f.xmin);
        const to = end(cmd.to, f.xmax);
        const deps = [...new Set([...c.deps, ...from.deps, ...to.deps])];
        const draw = (values: Values): Built => {
          const polys = samplePlot(c.bind(values), f, from.at(values), to.at(values));
          const prims = polys.map((p) => stroke(p, cmd.color, STROKE_W, cmd.dashed));
          return { prims, box: polys.length ? unionBox(polys.map(ptsBox)) : frameBox(f), shape: "box" };
        };
        const first = draw(NO_VALUES);
        if (deps.length === 0) return first.prims.length ? first : null;
        return { ...first, live: { deps, build: draw } };
      }
      case "point": {
        const f = this.frame ?? (cmd.drag ? null : this.photoFrame);
        return f ? this.point(cmd, f, key) : null;
      }
      default:
        return null;
    }
  }

  private point(cmd: Extract<Command, { cmd: "point" }>, f: Frame, key: number): (Built & { live?: Live; drag?: DragSpec }) | null {
    const m = this.pen;
    const coord = (v: number | string) => (typeof v === "number" ? { deps: [] as string[], bind: () => () => v } : this.compile(v, false));
    const cx = coord(cmd.px);
    const cy = coord(cmd.py);
    if (!cx || !cy) return null;
    const draw = (x: number, y: number, text: string | undefined, ring: boolean): Built => {
      if (!(x >= f.xmin && x <= f.xmax && y >= f.ymin && y <= f.ymax)) return { prims: [], box: frameBox(f), shape: "box" };
      const [sx, sy] = toScreen(f, x, y);
      const prims: Prim[] = [];
      // A faint ring says "you can move me".
      if (ring) {
        const pts = circlePts(sx, sy, 13);
        prims.push(stroke([...pts, pts[0]!], cmd.color, 2, false, 0.5));
      }
      prims.push(fill(circlePts(sx, sy, 6.5), cmd.color, 0.95));
      const rad = ring ? 15 : 7;
      const box: Box = { x: sx - rad, y: sy - rad, w: rad * 2, h: rad * 2 };
      if (text) {
        const t = cornerLabel(sx, sy, text, cmd.color, m, ring ? 18 : 12);
        prims.push(t);
        return { prims, box: unionBox([box, t.box]), shape: "box" };
      }
      return { prims, box, shape: "circle" };
    };
    const labelOf = () => (cmd.label === undefined ? null : (this.interp(cmd.label) ?? { deps: [], render: () => cmd.label! }));

    if (!cmd.drag) {
      const label = labelOf();
      const at = (values: Values) => draw(cx.bind(values)(), cy.bind(values)(), label?.render(values), false);
      const deps = [...new Set([...cx.deps, ...cy.deps, ...(label?.deps ?? [])])];
      const first = at(NO_VALUES);
      if (deps.length === 0) return first.prims.length ? first : null;
      return { ...first, live: { deps, build: at } };
    }

    // Draggable: its coordinates become variables (`p.x` and `p.y` for `#p`).
    const base = cmd.id !== undefined && VAR_NAME.test(cmd.id.toLowerCase()) ? cmd.id.toLowerCase() : `@${key}`;
    const xName = `${base}.x`;
    const yName = `${base}.y`;
    let onFn: DragSpec["onFn"];
    if (cmd.on !== undefined) {
      const c = this.compile(stripLhs(cmd.on), true);
      if (!c) return null;
      onFn = (x, values) => c.bind(values)(x);
    }
    const steps = dragSteps(f, cmd.snap);
    let x0 = clampN(cx.bind(NO_VALUES)(), f.xmin, f.xmax);
    let y0: number;
    if (onFn) {
      const on = onFn;
      const s = settleOn(f, (x) => on(x, NO_VALUES), x0);
      if (s === null) return null;
      x0 = s;
      y0 = on(x0, NO_VALUES);
    } else y0 = clampN(cy.bind(NO_VALUES)(), f.ymin, f.ymax);
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
    const stepX = cmd.snap ?? steps.gridX;
    const stepY = onFn ? undefined : (cmd.snap ?? steps.gridY);
    this.vars.set(xName, { value: x0, step: stepX });
    this.vars.set(yName, { value: y0, step: stepY });
    const label = labelOf();
    const drag: DragSpec = { xName, yName, name: cmd.id ?? "point", color: cmd.color, frame: f, x0, y0, snap: cmd.snap, gridX: steps.gridX, gridY: steps.gridY, onFn };
    const at = (values: Values): Built => {
      const x = values.get(xName) ?? x0;
      const y = values.get(yName) ?? y0;
      return draw(x, y, label ? label.render(values) : `(${formatCoord(x, stepX)}, ${formatCoord(y, stepY)})`, true);
    };
    return { ...at(NO_VALUES), live: { deps: [...new Set([xName, yName, ...(label?.deps ?? [])])], build: at }, drag };
  }

  private edge(cmd: Extract<Command, { cmd: "edge" }>, r: Rand) {
    const A = this.byId.get(cmd.from);
    const B = this.byId.get(cmd.to);
    if (!A || !B || A === B) return null;
    const boxA = shiftBox(A.el.box, A.offset);
    const boxB = shiftBox(B.el.box, B.offset);
    const ca: Pt = [boxA.x + boxA.w / 2, boxA.y + boxA.h / 2];
    const cb: Pt = [boxB.x + boxB.w / 2, boxB.y + boxB.h / 2];
    if (dist(ca, cb) < 1) return null;
    const exit = (b: Box, shape: Shape, c: Pt, toward: Pt): Pt => {
      if (shape === "circle") {
        const rr = b.w / 2;
        const d = dist(c, toward);
        return [c[0] + ((toward[0] - c[0]) / d) * rr, c[1] + ((toward[1] - c[1]) / d) * rr];
      }
      return boxExit(b, toward);
    };
    let a = exit(boxA, A.el.shape, ca, cb);
    let b = exit(boxB, B.el.shape, cb, ca);
    const gap = 7;
    const len = dist(a, b);
    if (len <= gap * 2 + 4) return null; // overlapping boxes: nothing sensible to draw
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    a = [a[0] + ux * gap, a[1] + uy * gap];
    b = [b[0] - ux * gap, b[1] - uy * gap];

    // A second edge between the same pair bends so the two stay distinguishable.
    const pairKey = [cmd.from, cmd.to].sort().join("\u0000");
    const count = this.edgePairs.get(pairKey) ?? 0;
    this.edgePairs.set(pairKey, count + 1);
    const bend = count === 0 ? 0 : 22 * Math.ceil(count / 2) * (count % 2 ? 1 : -1);
    const shaft = bend === 0 ? chalkSegment(a, b, r) : bentSegment(a, b, bend);

    const prims: Prim[] = [stroke(shaft, cmd.color, STROKE_W - 0.4, cmd.dashed)];
    if (cmd.directed) {
      const head = arrowHead(shaft[shaft.length - 2] ?? a, b, 15);
      if (head.length) prims.push(stroke(head, cmd.color, STROKE_W - 0.4));
    }
    const boxes = [ptsBox(shaft)];
    if (cmd.label) {
      const mid = shaft[Math.floor(shaft.length / 2)]!;
      const t = sideLabel(a, b, cmd.label, 20, cmd.color, this.pen, mid);
      prims.push(t);
      boxes.push(t.box);
    }
    return { prims, box: unionBox(boxes), shape: "box" as Shape };
  }
}

function shiftBox(b: Box, o: Pt): Box {
  return { x: b.x + o[0], y: b.y + o[1], w: b.w, h: b.h };
}

function stroke(pts: Pt[], color: ChalkColor, width: number, dashed = false, alpha = 0.92): StrokePrim {
  return { t: "stroke", d: toPathD(pts), len: polyLength(pts), color, width, alpha, dashed: dashed || undefined };
}

function fill(pts: Pt[], color: ChalkColor, alpha = 0.17): FillPrim {
  return { t: "fill", d: toPathD(pts, true), color, alpha };
}

function rectPts(x: number, y: number, w: number, h: number): Pt[] {
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

function circlePts(cx: number, cy: number, r: number): Pt[] {
  const n = Math.max(16, Math.min(96, Math.round(r * 0.8)));
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

/** Positions a w*h box for an anchor point, nudged to stay on the board. */
function fitBox(x: number, y: number, w: number, h: number, anchor: Align, board: BoardSize): { x: number; y: number; box: Box } {
  let left = anchor === "start" ? x : anchor === "middle" ? x - w / 2 : x - w;
  if (w <= board.w - 2 * MARGIN) left = clampN(left, MARGIN, board.w - MARGIN - w);
  let top = y - h / 2;
  if (h <= board.h - 2 * MARGIN) top = clampN(top, MARGIN, board.h - MARGIN - h);
  const ax = anchor === "start" ? left : anchor === "middle" ? left + w / 2 : left + w;
  return { x: ax, y: top + h / 2, box: { x: left, y: top, w, h } };
}

function textBlock(lines: string[], x: number, y: number, size: number, anchor: Align, color: ChalkColor, m: Pen, alpha = 0.95): TextPrim {
  const w = Math.max(0, ...lines.map((l) => m.measure(l, size)));
  const h = lines.length * size * LINE_HEIGHT;
  const fit = fitBox(x, y, w, h, anchor, m);
  return { t: "text", x: fit.x, y: fit.y, lines, size, anchor, color, alpha, box: fit.box };
}

/** Shrinks a centered label a little when it would overflow its shape. */
function labelSizeFor(label: string, avail: number, m: Pen): number {
  const longest = label.split("\n").reduce((a, b) => (b.length > a.length ? b : a), "");
  const w = m.measure(longest, LABEL_SIZE);
  if (w <= avail - 12 || avail <= 0) return LABEL_SIZE;
  return Math.max(16, (LABEL_SIZE * (avail - 12)) / w);
}

/** Label beside the midpoint of a->b: above horizontal-ish lines, right of vertical-ish ones. */
function sideLabel(a: Pt, b: Pt, text: string, size: number, color: ChalkColor, m: Pen, mid?: Pt): TextPrim {
  const len = dist(a, b) || 1;
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  const c = mid ?? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let nx = -uy;
  let ny = ux;
  if (Math.abs(uy) < 0.5) {
    if (ny > 0) (nx = -nx), (ny = -ny); // want above
  } else if (nx < 0) (nx = -nx), (ny = -ny); // want right
  const lines = text.split("\n");
  const w = Math.max(...lines.map((l) => m.measure(l, size)));
  const h = lines.length * size * LINE_HEIGHT;
  const place = (sx: number, sy: number) => {
    const anchor: Align = sx > 0.35 ? "start" : sx < -0.35 ? "end" : "middle";
    const gap = 12;
    const x = c[0] + sx * gap;
    const y = c[1] + sy * (gap + h / 2);
    const left = anchor === "start" ? x : anchor === "middle" ? x - w / 2 : x - w;
    const fits = left >= MARGIN && left + w <= m.w - MARGIN && y - h / 2 >= MARGIN && y + h / 2 <= m.h - MARGIN;
    return { x, y, anchor, fits };
  };
  let p = place(nx, ny);
  if (!p.fits) {
    const q = place(-nx, -ny);
    if (q.fits) p = q;
  }
  return textBlock(lines, p.x, p.y, size, p.anchor, color, m);
}

/** Label up and to the right of a dot, flipped left near the right edge. */
function cornerLabel(x: number, y: number, text: string, color: ChalkColor, m: Pen, gap = 12): TextPrim {
  const size = 21;
  const w = m.measure(text, size);
  const right = x + gap + w <= m.w - MARGIN;
  return textBlock(text.split("\n"), right ? x + gap : x - gap, y - gap - 4, size, right ? "start" : "end", color, m);
}

function table(cmd: Extract<Command, { cmd: "table" }>, r: Rand, m: Pen) {
  const size = FONT_SIZE[cmd.size];
  const rows = cmd.rows;
  const cols = Math.max(...rows.map((row) => row.length));
  const padX = size * 0.75;
  const rowH = size * 1.75;
  const colW: number[] = [];
  for (let c = 0; c < cols; c++) colW.push(Math.max(size * 1.5, ...rows.map((row) => m.measure(row[c] ?? "", size))) + padX * 2);
  const totalW = colW.reduce((s, v) => s + v, 0);
  const totalH = rowH * rows.length;
  const x0 = cmd.x;
  const y0 = cmd.y;
  const prims: Prim[] = [];
  // Header rule, then the column separators, then the cells row by row.
  if (rows.length > 1) prims.push(stroke(chalkSegment([x0 - 4, y0 + rowH], [x0 + totalW + 4, y0 + rowH], r), cmd.color, STROKE_W - 0.6));
  let cx = x0;
  for (let c = 0; c < cols - 1; c++) {
    cx += colW[c]!;
    prims.push(stroke(chalkSegment([cx, y0 + 4], [cx, y0 + totalH - 2], r), cmd.color, STROKE_W - 1, false, 0.7));
  }
  rows.forEach((row, ri) => {
    let x = x0;
    for (let c = 0; c < cols; c++) {
      const cell = row[c] ?? "";
      if (cell) {
        const t: TextPrim = {
          t: "text",
          x: x + colW[c]! / 2,
          y: y0 + rowH * ri + rowH / 2,
          lines: [cell],
          size,
          anchor: "middle",
          color: cmd.color,
          alpha: 0.95,
          box: { x: x + padX, y: y0 + rowH * ri + rowH / 2 - (size * LINE_HEIGHT) / 2, w: colW[c]! - padX * 2, h: size * LINE_HEIGHT },
        };
        prims.push(t);
      }
      x += colW[c]!;
    }
  });
  return { prims, box: { x: x0, y: y0, w: totalW, h: totalH }, shape: "box" as Shape };
}

function axes(cmd: Extract<Command, { cmd: "axes" }>, r: Rand, m: Pen) {
  const f: Frame = { x: cmd.x, y: cmd.y, w: cmd.w, h: cmd.h, xmin: cmd.xmin, xmax: cmd.xmax, ymin: cmd.ymin, ymax: cmd.ymax };
  const color = cmd.color;
  // Axes cross at the origin when it is in range, else sit on the frame's edge.
  const ax = cmd.xmin <= 0 && cmd.xmax >= 0 ? toScreen(f, 0, 0)[0] : cmd.x;
  const ay = cmd.ymin <= 0 && cmd.ymax >= 0 ? toScreen(f, 0, 0)[1] : cmd.y + cmd.h;
  const xt = ticks(cmd.xmin, cmd.xmax, clampN(Math.round(cmd.w / 85), 2, 10));
  const yt = ticks(cmd.ymin, cmd.ymax, clampN(Math.round(cmd.h / 70), 2, 8));
  const xStep = niceStep(cmd.xmax - cmd.xmin, clampN(Math.round(cmd.w / 85), 2, 10));
  const yStep = niceStep(cmd.ymax - cmd.ymin, clampN(Math.round(cmd.h / 70), 2, 8));
  const prims: Prim[] = [];

  if (cmd.grid) {
    let d = "";
    let len = 0;
    for (const v of xt) {
      const [sx] = toScreen(f, v, 0);
      if (Math.abs(sx - ax) < 1) continue;
      d += `M${sx.toFixed(1)} ${cmd.y}L${sx.toFixed(1)} ${cmd.y + cmd.h}`;
      len += cmd.h;
    }
    for (const v of yt) {
      const [, sy] = toScreen(f, 0, v);
      if (Math.abs(sy - ay) < 1) continue;
      d += `M${cmd.x} ${sy.toFixed(1)}L${cmd.x + cmd.w} ${sy.toFixed(1)}`;
      len += cmd.w;
    }
    if (d) prims.push({ t: "stroke", d, len, color: "dim", width: 1.3, alpha: 0.45, fade: true });
  }

  const xAxis = chalkSegment([cmd.x - 6, ay], [cmd.x + cmd.w + 12, ay], r, 0.5);
  const yAxis = chalkSegment([ax, cmd.y + cmd.h + 6], [ax, cmd.y - 12], r, 0.5);
  prims.push(stroke(xAxis, color, 3, false, 0.85));
  prims.push(stroke(arrowHead(xAxis[xAxis.length - 2]!, xAxis[xAxis.length - 1]!, 13), color, 3, false, 0.85));
  prims.push(stroke(yAxis, color, 3, false, 0.85));
  prims.push(stroke(arrowHead(yAxis[yAxis.length - 2]!, yAxis[yAxis.length - 1]!, 13), color, 3, false, 0.85));

  // Ticks as one faded multi-subpath stroke; labels skip zero (the origin speaks for itself).
  let td = "";
  let tlen = 0;
  const labels: TextPrim[] = [];
  const xLabelsBelow = ay + 30 <= m.h;
  for (const v of xt) {
    const [sx] = toScreen(f, v, 0);
    if (v === 0 && Math.abs(sx - ax) < 1) continue;
    td += `M${sx.toFixed(1)} ${(ay - 5).toFixed(1)}L${sx.toFixed(1)} ${(ay + 5).toFixed(1)}`;
    tlen += 10;
    const t = textBlock([formatTick(v, xStep)], sx, xLabelsBelow ? ay + 19 : ay - 19, TICK_SIZE, "middle", "dim", m);
    labels.push({ ...t, fade: true, alpha: 0.9 });
  }
  for (const v of yt) {
    const [, sy] = toScreen(f, 0, v);
    if (v === 0 && Math.abs(sy - ay) < 1) continue;
    td += `M${(ax - 5).toFixed(1)} ${sy.toFixed(1)}L${(ax + 5).toFixed(1)} ${sy.toFixed(1)}`;
    tlen += 10;
    const t = textBlock([formatTick(v, yStep)], ax - 10, sy, TICK_SIZE, "end", "dim", m);
    labels.push({ ...t, fade: true, alpha: 0.9 });
  }
  if (td) prims.push({ t: "stroke", d: td, len: tlen, color, width: 2.2, alpha: 0.75, fade: true });
  prims.push(...labels);

  if (cmd.xlabel) {
    const w = m.measure(cmd.xlabel, 22);
    const endX = cmd.x + cmd.w + 12;
    const t =
      endX + 10 + w <= m.w - MARGIN
        ? textBlock([cmd.xlabel], endX + 10, ay, 22, "start", color, m)
        : textBlock([cmd.xlabel], endX, ay + (xLabelsBelow ? 44 : -40), 22, "end", color, m);
    prims.push(t);
  }
  if (cmd.ylabel) {
    const top = cmd.y - 12;
    const t = top - 24 >= MARGIN ? textBlock([cmd.ylabel], ax, top - 18, 22, "middle", color, m) : textBlock([cmd.ylabel], ax + 14, top + 12, 22, "start", color, m);
    prims.push(t);
  }
  const boxes = [{ x: cmd.x - 6, y: cmd.y - 12, w: cmd.w + 18, h: cmd.h + 18 }, ...prims.filter((p): p is TextPrim => p.t === "text").map((p) => p.box)];
  return { prims, box: unionBox(boxes), shape: "box" as Shape };
}

/** Very rough rendered width of LaTeX, in ems. */
export function estimateTexWidth(tex: string): number {
  const visible = tex
    .replace(/\\(left|right|displaystyle|mathrm|text|mathbf|mathit|operatorname)\b/g, "")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, a: string, b: string) => (a.length > b.length ? a : b))
    .replace(/\\[a-zA-Z]+/g, "x")
    .replace(/[{}^_\s]/g, "");
  return Math.max(1, visible.length * 0.62 + 0.4);
}
