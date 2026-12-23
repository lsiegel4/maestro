// Board legibility linter. Pure (no DOM): runs the real scene builder with estimated text
// widths and reports what would make a board hard to read. Used by the tutor evals; cheap
// enough to run in the UI later (e.g. to warn or auto-fit).

import { compileCondition, compileExprIn, conditionSides, stripLhs, unknownNames } from "./expr";
import type { Box } from "./geometry";
import { estimateWidth } from "./measure";
import { parseLine, sliderProblem, type Command } from "./parse";
import { BOARD_H, BOARD_W, SceneBuilder, type SceneElement } from "./scene";
import { VarState, splitInterp, type GoalSpec } from "./vars";

export type LintKind = "parse" | "interactive" | "bounds" | "overlap" | "crowded" | "tiny-text" | "sparse";

export interface LintIssue {
  kind: LintKind;
  severity: "error" | "warn";
  detail: string;
  /** 1-based line in the board source, when the issue belongs to one line. */
  line?: number;
}

export interface LintReport {
  /** Elements visible at the end (after clear/erase). */
  elements: number;
  texts: number;
  /** Fraction of the canvas covered by the content's bounding box (0..1). */
  coverage: number;
  contentBox: Box | null;
  issues: LintIssue[];
}

const MAX_ELEMENTS_WARN = 14;
const MAX_ELEMENTS_ERROR = 22;
const SMALL_TEXT = 20; // px on the 1000-wide canvas: ~12px on a 600px-wide panel
const OVERLAP_FRACTION = 0.2;
const BOUNDS_SLACK = 6;

interface Placed {
  el: SceneElement;
  line: number;
  dx: number;
  dy: number;
}

const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h);
const shift = (b: Box, dx: number, dy: number): Box => ({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h });

function intersection(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function textBoxes(p: Placed): { box: Box; size: number }[] {
  const out: { box: Box; size: number }[] = [];
  for (const prim of p.el.prims) {
    if (prim.t === "text" || prim.t === "eq") out.push({ box: shift(prim.box, p.dx, p.dy), size: prim.size });
  }
  return out;
}

/** Mistakes in sliders and draggable points: undefined variables, a drag point without axes. */
function interactiveIssues(cmd: Command, names: string[], hasFrame: boolean): string[] {
  const out: string[] = [];
  const check = (what: string, src: string, extra: string[] = []) => {
    const u = unknownNames(src, [...extra, ...names]);
    if (u.length) out.push(`${what} uses undefined ${u.length > 1 ? "variables" : "variable"} ${u.join(", ")}`);
  };
  // Braces in text are only an expression when they would compile with the names declared.
  const checkText = (what: string, text: string) => {
    for (const p of splitInterp(text)) {
      if (typeof p === "string") continue;
      const u = unknownNames(p.src, names);
      if (u.length && compileExprIn(p.src, [...names, ...u])) out.push(`${what} uses undefined ${u.length > 1 ? "variables" : "variable"} ${u.join(", ")}`);
    }
  };
  if (cmd.cmd === "plot") {
    check("plot", stripLhs(cmd.expr), ["x"]);
    if (typeof cmd.from === "string") check("plot from=", cmd.from);
    if (typeof cmd.to === "string") check("plot to=", cmd.to);
  } else if (cmd.cmd === "text") checkText("text", cmd.text);
  else if (cmd.cmd === "point") {
    if (cmd.drag && !hasFrame) out.push("draggable point needs axes before it");
    for (const c of [cmd.px, cmd.py]) if (typeof c === "string") check("point", c);
    if (cmd.on !== undefined) check("point on=", stripLhs(cmd.on), ["x"]);
    if (cmd.label !== undefined) checkText("point label", cmd.label);
  }
  else if (cmd.cmd === "goal") {
    for (const s of conditionSides(cmd.condition)) check("goal", s);
    if (!out.length && !compileCondition(cmd.condition, names)) out.push(`goal condition is unreadable: ${cmd.condition}`);
  }
  return out;
}

/** Most combinations of values tried when checking that a goal can be reached. */
const MAX_COMBOS = 300_000;

/** A goal the student has already met, or can't meet with these controls. */
function goalIssue(goal: GoalSpec, vars: VarState): string | null {
  if (goal.met(vars.values)) return "goal is already met at the start";
  // Every value of each control the goal reads: sliders, then each direction of a drag point.
  const axes: { values: number[]; set(v: number): void }[] = [];
  const range = (min: number, max: number, step: number) => Array.from({ length: Math.floor((max - min) / step + 1e-6) + 1 }, (_, i) => min + i * step);
  for (const s of vars.sliders) if (goal.deps.includes(s.name)) axes.push({ values: range(s.min, s.max, s.play ? (s.max - s.min) / 1000 : s.step), set: (v) => vars.sweep(s.name, v) });
  for (const [key, d] of vars.drags) {
    if (!goal.deps.includes(d.xName) && !goal.deps.includes(d.yName)) continue;
    const f = d.frame;
    axes.push({ values: range(f.xmin, f.xmax, d.snap ?? d.gridX), set: (v) => void vars.dragTo(key, v, vars.point(key)!.y) });
    if (!d.onFn) axes.push({ values: range(f.ymin, f.ymax, d.snap ?? d.gridY), set: (v) => void vars.dragTo(key, vars.point(key)!.x, v) });
  }
  if (axes.reduce((n, a) => n * a.values.length, 1) > MAX_COMBOS) return null;
  const reachable = (i: number): boolean => {
    if (i === axes.length) {
      vars.settle();
      return goal.met(vars.values);
    }
    return axes[i]!.values.some((v) => (axes[i]!.set(v), reachable(i + 1)));
  };
  return reachable(0) ? null : "goal can't be reached with these controls";
}

export function lintBoard(source: string): LintReport {
  const issues: LintIssue[] = [];
  const builder = new SceneBuilder(estimateWidth);
  let placed: Placed[] = [];
  let vars = new VarState();
  let goal: { spec: GoalSpec; line: number } | null = null;

  source.split("\n").forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;
    const cmd = parseLine(raw);
    if (!cmd) {
      const slider = sliderProblem(raw);
      if (slider) issues.push({ kind: "interactive", severity: "error", detail: slider, line });
      else issues.push({ kind: "parse", severity: "error", detail: `unreadable line: ${raw.trim().slice(0, 60)}`, line });
      return;
    }
    for (const detail of interactiveIssues(cmd, builder.varNames, builder.hasFrame)) issues.push({ kind: "interactive", severity: "error", detail, line });
    for (const a of builder.push(cmd, raw)) {
      if (a.type === "add") {
        placed.push({ el: a.el, line, dx: 0, dy: 0 });
        if (a.el.drag) vars.addDrag(a.el.key, a.el.drag);
      } else if (a.type === "slider") vars.addSlider(a.slider);
      else if (a.type === "goal") goal = { spec: a.goal, line };
      else if (a.type === "clear") {
        placed = [];
        vars = new VarState();
        goal = null;
      }
      else if (a.type === "erase") placed = placed.filter((p) => p.el.key !== a.key);
      else if (a.type === "move") {
        const p = placed.find((q) => q.el.key === a.key);
        if (p) [p.dx, p.dy] = a.to;
      }
    }
  });

  // TypeScript can't see that the callback above assigns it.
  const last = goal as { spec: GoalSpec; line: number } | null;
  const unfair = last && goalIssue(last.spec, vars);
  if (unfair) issues.push({ kind: "interactive", severity: "error", detail: unfair, line: last.line });

  // Off the board.
  for (const p of placed) {
    const b = shift(p.el.box, p.dx, p.dy);
    const out = Math.max(-b.x, -b.y, b.x + b.w - BOARD_W, b.y + b.h - BOARD_H);
    if (out > BOUNDS_SLACK) issues.push({ kind: "bounds", severity: "error", detail: `${p.el.kind} runs ${Math.round(out)} units off the board`, line: p.line });
  }

  // Text on top of other text (labels colliding are the most common legibility failure).
  const texts = placed.flatMap((p) => textBoxes(p).map((t) => ({ ...t, p })));
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i]!;
      const b = texts[j]!;
      if (a.p === b.p) continue;
      const overlap = intersection(a.box, b.box);
      if (overlap > OVERLAP_FRACTION * Math.min(area(a.box), area(b.box))) {
        issues.push({ kind: "overlap", severity: "error", detail: `text of ${a.p.el.kind} (line ${a.p.line}) overlaps text of ${b.p.el.kind}`, line: b.p.line });
      }
    }
  }

  if (placed.length > MAX_ELEMENTS_ERROR) issues.push({ kind: "crowded", severity: "error", detail: `${placed.length} elements on one board` });
  else if (placed.length > MAX_ELEMENTS_WARN) issues.push({ kind: "crowded", severity: "warn", detail: `${placed.length} elements on one board` });

  const small = texts.filter((t) => t.size <= SMALL_TEXT).length;
  if (texts.length >= 3 && small / texts.length > 0.5) issues.push({ kind: "tiny-text", severity: "warn", detail: `${small} of ${texts.length} texts are small` });

  let contentBox: Box | null = null;
  let coverage = 0;
  if (placed.length) {
    const boxes = placed.map((p) => shift(p.el.box, p.dx, p.dy));
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y1 = Math.max(...boxes.map((b) => b.y + b.h));
    contentBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    coverage = Math.min(1, area(contentBox) / (BOARD_W * BOARD_H));
    if (coverage < 0.2) issues.push({ kind: "sparse", severity: "warn", detail: `drawing uses ${Math.round(coverage * 100)}% of the board` });
  }

  return { elements: placed.length, texts: texts.length, coverage, contentBox, issues };
}
