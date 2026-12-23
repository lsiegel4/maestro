// Interactive boards in the page. Wraps the Stage, so every action (including explainer
// jumps and resets) passes through here:
// - sliders go into a VarState; Board.tsx renders them as native range inputs;
// - each draggable point gets a focusable handle in its own SVG layer, above the board and
//   below student ink (ink mode takes the pointer; the board's SVG stays a plain image);
// - a slider with `play` can sweep by itself, and a goal is checked as the student works;
// - a change redraws, at most once a frame, only the elements that read a changed variable.

import type { StageLike } from "./engine";
import type { ChalkColor } from "./parse";
import { fromScreen, toScreen } from "./plot";
import type { Action, SceneElement } from "./scene";
import type { Stage } from "./stage";
import { VarState, formatCoord, playSeconds, type GoalSpec, type GoalState, type SliderSpec } from "./vars";

const NS = "http://www.w3.org/2000/svg";
/** Quiet time after the student's last change before the tutor is told. */
const NOTIFY_MS = 400;
/** Longest step of a sweep, so a stalled frame doesn't jump past a goal. */
const MAX_FRAME_MS = 50;

export interface SliderView {
  spec: SliderSpec;
  value: number;
  playing: boolean;
}

interface Handle {
  g: SVGGElement;
  grab: { id: number; dx: number; dy: number } | null;
}

export class Interact implements StageLike {
  readonly vars = new VarState();
  /** Elements on the stage that read variables, as built by the scene (with `live`). */
  private live = new Map<number, SceneElement>();
  private handles = new Map<number, Handle>();
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ink = false;
  private view: SliderView[] = [];
  /** The slider being played, if any. */
  private playing: string | null = null;
  private playRaf = 0;
  /** The slider whose play goes on from where it is: nothing else changed since it stopped. */
  private resumable: string | null = null;
  private goal: GoalSpec | null = null;
  private goalMet = false;
  private goalView: GoalState | null = null;
  /** Progress by condition, so it survives the board being rebuilt. */
  private progress = new Map<string, { reached: boolean; tries: number }>();
  private listeners = new Set<() => void>();

  constructor(
    private stage: Stage,
    private layer: SVGSVGElement,
    private onStudentChange: (summary: string) => void,
  ) {}

  destroy() {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.playRaf);
    clearTimeout(this.timer);
    this.removeHandles();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- stage

  apply(a: Action, dur: number) {
    switch (a.type) {
      case "slider":
        this.vars.addSlider(a.slider);
        this.redraw();
        this.emit();
        return;
      case "goal":
        this.goal = a.goal;
        this.goalMet = a.goal.met(this.vars.values);
        this.emit();
        return;
      case "add": {
        const el = a.el;
        if (!el.live) return this.stage.apply(a, dur);
        if (el.drag) this.vars.addDrag(el.key, el.drag);
        this.redraw();
        this.live.set(el.key, el);
        this.stage.apply({ type: "add", el: this.built(el) }, dur);
        if (el.drag) this.addHandle(el.key, el.drag.color);
        return;
      }
      case "erase":
        this.drop(a.key);
        return this.stage.apply(a, dur);
      case "move":
        this.stage.apply(a, dur);
        this.place(a.key);
        return;
      case "clear":
        this.forget();
        this.stage.apply(a, dur);
        this.emit();
        return;
      default:
        return this.stage.apply(a, dur);
    }
  }

  staticHighlight(key: number, color: ChalkColor) {
    this.stage.staticHighlight(key, color);
  }

  reset() {
    this.forget();
    this.stage.reset();
    this.emit();
  }

  pause() {
    this.stage.pause();
  }

  resume() {
    this.stage.resume();
  }

  // ---------------------------------------------------------------- student input

  setSlider(name: string, value: number) {
    if (this.playing === name) this.stopPlay();
    if (!this.vars.setSlider(name, value)) return;
    this.emit();
    this.schedule();
    this.studentChanged(name);
  }

  /** The play button: sweeps a slider from its min to its max, or pauses it. */
  togglePlay(name: string) {
    const again = this.playing !== name;
    if (this.playing) this.pausePlay();
    const s = this.vars.sliders.find((q) => q.name === name);
    if (!again || !s) return;
    let v = this.vars.values.get(name) ?? s.min;
    if (this.resumable !== name || v >= s.max) v = s.min;
    this.playing = name;
    const rate = (s.max - s.min) / (playSeconds(s) * 1000);
    let last: number | undefined;
    const frame = (now: number) => {
      v = Math.min(s.max, v + rate * Math.min(MAX_FRAME_MS, last === undefined ? 0 : now - last));
      last = now;
      this.vars.sweep(name, v);
      this.redraw();
      const hit = this.checkGoal();
      if (hit || v >= s.max) {
        this.stopPlay();
        if (!hit && this.goalPlays()) this.countTry();
        this.studentChanged();
      } else this.playRaf = requestAnimationFrame(frame);
      this.emit();
    };
    this.playRaf = requestAnimationFrame(frame);
    this.emit();
  }

  private stopPlay() {
    cancelAnimationFrame(this.playRaf);
    this.playing = null;
  }

  /** Stops where it is, on the slider's grid. */
  private pausePlay() {
    const name = this.playing!;
    this.stopPlay();
    this.vars.setSlider(name, this.vars.values.get(name)!);
    this.redraw();
    this.studentChanged(name);
    this.emit();
  }

  /** The goal reads a slider with a play button, so a try is one full play. */
  private goalPlays(): boolean {
    return this.vars.sliders.some((s) => s.play && this.goal?.deps.includes(s.name));
  }

  private progressOf(g: GoalSpec) {
    return this.progress.get(g.condition) ?? { reached: false, tries: 0 };
  }

  private countTry(reached = false) {
    const g = this.goal!;
    const p = this.progressOf(g);
    // Exploring after the goal is reached doesn't add tries.
    if (!p.reached) this.progress.set(g.condition, { reached, tries: p.tries + 1 });
  }

  /** Returns true when the goal has just come true. */
  private checkGoal(): boolean {
    if (!this.goal) return false;
    const met = this.goal.met(this.vars.values);
    const hit = met && !this.goalMet;
    this.goalMet = met;
    if (hit) this.countTry(true);
    return hit;
  }

  setInk(on: boolean) {
    this.ink = on;
    this.layer.toggleAttribute("data-ink", on);
    if (on) for (const h of this.handles.values()) this.release(h);
  }

  /** Current values for the tutor: "a = 1.5, b = 0; P = (2, 4)". Empty when nothing is interactive. */
  summary(): string {
    const g = this.goalView;
    if (!g) return this.vars.summary();
    const tries = `${g.tries} ${g.tries === 1 ? "try" : "tries"}`;
    return `${this.vars.summary()}; goal "${g.label}" ${g.reached ? `reached in ${tries}` : `not reached yet (${tries})`}`;
  }

  // ---------------------------------------------------------------- slider store (React)

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSliders = (): SliderView[] => this.view;
  getGoal = (): GoalState | null => this.goalView;

  private emit() {
    this.view = this.vars.sliders.map((spec) => ({ spec, value: this.vars.values.get(spec.name) ?? spec.value, playing: this.playing === spec.name }));
    this.goalView = this.goal && { label: this.goal.label, ...this.progressOf(this.goal) };
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- redraw

  private built(el: SceneElement): SceneElement {
    return { ...el, ...el.live!.build(this.vars.values) };
  }

  /** Redraws whatever reads a variable that changed since the last redraw. */
  private redraw() {
    const changed = this.vars.settle();
    if (changed.size === 0) return;
    for (const el of this.live.values()) {
      if (el.live!.deps.some((d) => changed.has(d))) this.stage.update(this.built(el));
    }
    for (const key of this.handles.keys()) this.place(key);
  }

  private schedule() {
    if (this.raf || typeof requestAnimationFrame === "undefined") return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.redraw();
    });
  }

  private studentChanged(slider: string | null = null) {
    this.resumable = slider;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // Where the student settled counts, not values they passed on the way.
      if (this.goal && !this.playing && !this.checkGoal() && !this.goalPlays()) this.countTry();
      this.emit();
      const s = this.summary();
      if (s) this.onStudentChange(s);
    }, NOTIFY_MS);
  }

  private drop(key: number) {
    this.live.delete(key);
    this.handles.get(key)?.g.remove();
    this.handles.delete(key);
    this.vars.removeDrag(key);
  }

  /** The board was wiped: forget its elements and controls (the student's values are kept). */
  private forget() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.stopPlay();
    this.goal = null;
    this.vars.reset();
    this.live.clear();
    this.removeHandles();
  }

  // ---------------------------------------------------------------- draggable points

  private removeHandles() {
    for (const h of this.handles.values()) h.g.remove();
    this.handles.clear();
  }

  private addHandle(key: number, color: ChalkColor) {
    this.handles.get(key)?.g.remove();
    const d = this.vars.drags.get(key)!;
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "mb-drag");
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "slider");
    g.setAttribute("aria-roledescription", "draggable point");
    g.setAttribute("aria-valuemin", String(d.frame.xmin));
    g.setAttribute("aria-valuemax", String(d.frame.xmax));
    g.setAttribute("aria-keyshortcuts", d.onFn ? "ArrowLeft ArrowRight" : "ArrowLeft ArrowRight ArrowUp ArrowDown");
    // The visible ring (hover, focus, drag), and a hit area of at least ~44px whatever the zoom:
    // a non-scaling transparent stroke around a small disc.
    const ring = document.createElementNS(NS, "circle");
    ring.setAttribute("class", "mb-drag-ring");
    ring.setAttribute("r", "19");
    ring.setAttribute("stroke", this.stage.paint(color));
    const hit = document.createElementNS(NS, "circle");
    hit.setAttribute("class", "mb-drag-hit");
    hit.setAttribute("r", "12");
    g.append(ring, hit);
    const h: Handle = { g, grab: null };

    g.addEventListener("pointerdown", (e) => {
      if (this.ink || h.grab || (e.pointerType === "mouse" && e.button !== 0)) return;
      const at = this.toMath(key, e);
      const p = this.vars.point(key);
      if (!at || !p) return;
      e.preventDefault();
      try {
        g.setPointerCapture(e.pointerId);
      } catch {
        /* capture is best effort */
      }
      g.focus({ preventScroll: true });
      // Keep the grab offset, so the point doesn't jump under the finger.
      h.grab = { id: e.pointerId, dx: p.x - at[0], dy: p.y - at[1] };
      g.setAttribute("data-dragging", "");
    });
    g.addEventListener("pointermove", (e) => {
      const grab = h.grab;
      if (!grab || e.pointerId !== grab.id) return;
      e.preventDefault();
      const at = this.toMath(key, e);
      if (at && this.vars.dragTo(key, at[0] + grab.dx, at[1] + grab.dy)) {
        this.schedule();
        this.studentChanged();
      }
    });
    const end = (e: PointerEvent) => {
      if (h.grab && e.pointerId === h.grab.id) this.release(h);
    };
    g.addEventListener("pointerup", end);
    g.addEventListener("pointercancel", end);
    g.addEventListener("lostpointercapture", end);
    g.addEventListener("keydown", (e) => {
      const on = !!this.vars.drags.get(key)?.onFn;
      let dx = 0;
      let dy = 0;
      if (e.key === "ArrowLeft") dx = -1;
      else if (e.key === "ArrowRight") dx = 1;
      // On a curve, up/down move along it, like a slider.
      else if (e.key === "ArrowUp") on ? (dx = 1) : (dy = 1);
      else if (e.key === "ArrowDown") on ? (dx = -1) : (dy = -1);
      else return;
      e.preventDefault();
      const k = e.shiftKey ? 5 : 1;
      if (this.vars.nudge(key, dx * k, dy * k)) {
        this.redraw();
        this.studentChanged();
      }
    });

    this.layer.append(g);
    this.handles.set(key, h);
    this.place(key);
  }

  private release(h: Handle) {
    const grab = h.grab;
    if (!grab) return;
    h.grab = null;
    h.g.removeAttribute("data-dragging");
    try {
      if (h.g.hasPointerCapture(grab.id)) h.g.releasePointerCapture(grab.id);
    } catch {
      /* already released */
    }
  }

  /** Moves a handle onto its point and refreshes what assistive tech reads. */
  private place(key: number) {
    const h = this.handles.get(key);
    const d = this.vars.drags.get(key);
    const p = this.vars.point(key);
    if (!h || !d || !p) return;
    // Off its curve's visible part (a slider moved the curve): nothing to grab.
    h.g.style.display = p.visible ? "" : "none";
    if (!p.visible) return;
    const [sx, sy] = toScreen(d.frame, p.x, p.y);
    const [ox, oy] = this.stage.offsetOf(key);
    h.g.setAttribute("transform", `translate(${(sx + ox).toFixed(1)} ${(sy + oy).toFixed(1)})`);
    const at = `(${formatCoord(p.x, d.snap ?? d.gridX)}, ${formatCoord(p.y, d.onFn ? undefined : (d.snap ?? d.gridY))})`;
    h.g.setAttribute("aria-valuenow", String(p.x));
    h.g.setAttribute("aria-valuetext", at);
    h.g.setAttribute("aria-label", `${d.name === "point" ? "Point" : `Point ${d.name}`} at ${at}`);
  }

  /** Math coordinates under the pointer, through the camera's viewBox and any CSS scaling. */
  private toMath(key: number, e: PointerEvent): [number, number] | null {
    const d = this.vars.drags.get(key);
    const m = this.layer.getScreenCTM();
    if (!d || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const [ox, oy] = this.stage.offsetOf(key);
    return fromScreen(d.frame, p.x - ox, p.y - oy);
  }
}
