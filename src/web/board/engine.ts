// Board engine: turns a growing `source` into stage actions with the right timing.
// - Board mode: each new line animates in order; a backlog speeds up so the board stays
//   within ~1s of the stream.
// - Explainer mode: actions are grouped into steps and played like a short video, with
//   play/pause, replay and step jumps.
// DOM-free apart from the stage it drives, so the timing logic is unit-testable.

import { parseLine, type ChalkColor } from "./parse";
import { SceneBuilder, type BoardSize, type Action } from "./scene";
import type { Measure } from "./measure";
import { Clock } from "./clock";
import { MAX_ANIMATED_BACKLOG, MIN_DUR_MS, actionTiming, readingTimeMs, speedFactor } from "./timing";

export interface StageLike {
  apply(a: Action, dur: number): void;
  staticHighlight?(key: number, color: ChalkColor): void;
  reset(): void;
  pause(): void;
  resume(): void;
}

export interface PlayerStep {
  caption: string;
  complete: boolean;
}

export interface PlayerState {
  steps: PlayerStep[];
  /** Index of the step on screen, -1 before the first one starts. */
  current: number;
  playing: boolean;
  /** Finished the last step and nothing more is coming. */
  done: boolean;
  /** Playing, but the next step has not finished streaming yet. */
  waiting: boolean;
}

interface Step {
  caption: string;
  actions: Action[];
  complete: boolean;
  /** Holds commands written before the first `step` line; merged into step 1. */
  implicit: boolean;
}

type Phase = "idle" | "animating" | "reading" | "awaiting" | "shown" | "done";

/** Explainers play a little slower than live boards: they are meant to be watched. */
const EXPLAINER_PACE = 1.15;

/**
 * New complete lines when `next` extends `prev` line-wise, else null (a reset).
 * Both are bodies of complete lines joined by "\n".
 */
export function extension(prev: string, next: string): string[] | null {
  if (next === prev) return [];
  if (prev === "") return next.split("\n");
  if (next.length > prev.length && next.startsWith(prev) && next.charCodeAt(prev.length) === 10) {
    return next.slice(prev.length + 1).split("\n");
  }
  return null;
}

export interface EngineOptions {
  stage: StageLike;
  mode: "board" | "explainer";
  reducedMotion?: boolean;
  measure?: Measure;
  /** Board units, when a pinned photo gives the board its shape. */
  size?: BoardSize;
  /** Lines are held until this resolves (handwriting font loaded, so text measures right). */
  ready?: Promise<void>;
}

export class BoardEngine {
  private stage: StageLike;
  private mode: "board" | "explainer";
  private reduced: boolean;
  private measure?: Measure;
  private size?: BoardSize;
  private clock = new Clock();
  private builder: SceneBuilder;
  private source = "";
  private live = false;
  private started = false;
  private destroyed = false;
  private isReady: boolean;
  private held: { lines: string[]; animate: boolean }[] = [];
  private staticPending = false;

  // board mode
  private queue: Action[] = [];
  private busy = false;
  /** Catch-up speed; only rises back to 1 once the queue drains, so a burst ends on time. */
  private speed = 1;

  // explainer mode
  private steps: Step[] = [];
  private cur = -1;
  private playing = false;
  private phase: Phase = "idle";
  private state: PlayerState = { steps: [], current: -1, playing: false, done: false, waiting: false };
  private listeners = new Set<() => void>();

  constructor(opts: EngineOptions) {
    this.stage = opts.stage;
    this.mode = opts.mode;
    this.reduced = !!opts.reducedMotion;
    this.measure = opts.measure;
    this.size = opts.size;
    this.builder = new SceneBuilder(opts.measure, opts.size);
    this.isReady = !opts.ready;
    opts.ready?.then(() => {
      if (this.destroyed) return;
      this.isReady = true;
      const held = this.held;
      this.held = [];
      for (const h of held) this.ingest(h.lines, h.animate);
      if (this.staticPending) {
        this.staticPending = false;
        this.showAllStatic();
      }
    });
  }

  destroy() {
    this.destroyed = true;
    this.clock.clear();
    this.listeners.clear();
  }

  setReducedMotion(v: boolean) {
    this.reduced = v;
  }

  // ---------------------------------------------------------------- source

  /** Feed the current source. Call on every change; unchanged input is a no-op. */
  setSource(source: string, live: boolean) {
    const first = !this.started;
    this.started = true;
    const endedNow = this.live && !live;
    this.live = live;
    if (first || source !== this.source) {
      const lines = first ? null : extension(this.source, source);
      if (lines === null) {
        // Fresh mount or a different board: rebuild. Animate only while streaming.
        this.resetContent();
        this.source = source;
        if (this.mode === "explainer") this.playing = live;
        this.ingest(source === "" ? [] : source.split("\n"), live && !this.reduced);
        if (this.mode === "explainer" && !live) this.showAllStatic();
      } else {
        this.source = source;
        this.ingest(lines, !this.reduced);
      }
    }
    if (endedNow && this.mode === "explainer") this.onStreamEnd();
  }

  private resetContent() {
    this.clock.clear();
    this.stage.reset();
    this.builder = new SceneBuilder(this.measure, this.size);
    this.queue = [];
    this.busy = false;
    this.speed = 1;
    this.held = [];
    this.staticPending = false;
    this.steps = [];
    this.cur = -1;
    this.phase = "idle";
  }

  private ingest(lines: string[], animate: boolean) {
    if (!this.isReady) {
      this.held.push({ lines, animate });
      return;
    }
    const actions: Action[] = [];
    for (const line of lines) {
      const cmd = parseLine(line);
      if (cmd) actions.push(...this.builder.push(cmd, line));
    }
    if (actions.length === 0 && this.mode === "board") return;
    if (this.mode === "board") this.enqueue(actions, animate);
    else this.addToSteps(actions);
  }

  // ---------------------------------------------------------------- board mode

  private enqueue(actions: Action[], animate: boolean) {
    const visible = actions.filter((a) => a.type !== "step" && a.type !== "wait");
    if (!animate) {
      // Anything still queued goes first, so order is preserved.
      for (const a of this.queue.splice(0)) this.stage.apply(a, 0);
      for (const a of visible) this.stage.apply(a, 0);
      return;
    }
    this.queue.push(...visible);
    if (!this.busy) this.pump();
  }

  private pump = () => {
    this.busy = false;
    if (this.destroyed) return;
    while (this.queue.length > MAX_ANIMATED_BACKLOG) this.stage.apply(this.queue.shift()!, 0);
    const a = this.queue.shift();
    if (!a) {
      this.speed = 1;
      return;
    }
    const t = actionTiming(a);
    let backlog = t.gap;
    for (const q of this.queue) backlog += actionTiming(q).gap;
    const f = (this.speed = Math.min(this.speed, speedFactor(backlog)));
    this.applyAnimated(a, Math.max(MIN_DUR_MS, t.dur * f));
    this.busy = true;
    this.clock.after(t.gap * f, this.pump);
  };

  private applyAnimated(a: Action, dur: number) {
    if (this.reduced) {
      if (a.type === "highlight") this.stage.staticHighlight?.(a.key, a.color);
      else this.stage.apply(a, 0);
    } else this.stage.apply(a, dur);
  }

  // ---------------------------------------------------------------- explainer mode

  private addToSteps(actions: Action[]) {
    let changed = false;
    for (const a of actions) {
      if (a.type === "step") {
        const last = this.steps[this.steps.length - 1];
        if (last && last.implicit) {
          last.caption = a.caption;
          last.implicit = false;
        } else {
          if (last) last.complete = true;
          this.steps.push({ caption: a.caption, actions: [], complete: false, implicit: false });
        }
        changed = true;
      } else {
        if (this.steps.length === 0) {
          this.steps.push({ caption: "", actions: [], complete: false, implicit: true });
          changed = true;
        }
        this.steps[this.steps.length - 1]!.actions.push(a);
      }
    }
    if (!this.live && this.steps.length > 0 && !this.steps[this.steps.length - 1]!.complete) {
      this.steps[this.steps.length - 1]!.complete = true;
      changed = true;
    }
    this.advanceIfReady();
    if (changed) this.emit();
  }

  private onStreamEnd() {
    const last = this.steps[this.steps.length - 1];
    if (last) last.complete = true;
    this.advanceIfReady();
    this.emit();
  }

  /** Old explainer (not streaming): show its final frame, paused. */
  private showAllStatic() {
    if (!this.isReady) {
      this.staticPending = true;
      return;
    }
    if (this.steps.length === 0) {
      this.emit();
      return;
    }
    for (const s of this.steps) for (const a of s.actions) this.stage.apply(a, 0);
    this.cur = this.steps.length - 1;
    this.phase = "done";
    this.playing = false;
    this.emit();
  }

  private advanceIfReady() {
    if (!this.playing) return;
    if (this.cur === -1 && this.phase === "idle") {
      if (this.steps[0]?.complete) this.playStep(0);
    } else if (this.phase === "awaiting") {
      const n = this.cur + 1;
      if (this.steps[n]?.complete) this.playStep(n);
      else if (!this.live && !this.steps[n]) this.finish();
    }
  }

  private finish() {
    this.phase = "done";
    this.playing = false;
    this.emit();
  }

  /** Animates step k on top of what is already drawn, then reads, then advances. */
  private playStep(k: number) {
    const step = this.steps[k];
    if (!step) return;
    this.cur = k;
    this.phase = "animating";
    this.emit();
    const animate = !this.reduced;
    let i = 0;
    let tail = 0;
    const next = () => {
      while (i < step.actions.length) {
        const a = step.actions[i++]!;
        const t = actionTiming(a);
        if (a.type === "wait") {
          this.clock.after(Math.max(t.gap, tail), next);
          tail = 0;
          return;
        }
        if (!animate) {
          if (a.type === "highlight") this.stage.staticHighlight?.(a.key, a.color);
          else this.stage.apply(a, 0);
          continue;
        }
        const dur = t.dur * EXPLAINER_PACE;
        const gap = t.gap * EXPLAINER_PACE;
        this.stage.apply(a, dur);
        tail = Math.max(0, dur - gap);
        if (gap > 0) {
          this.clock.after(gap, next);
          return;
        }
      }
      this.clock.after(tail, () => this.afterStep());
    };
    next();
  }

  private afterStep() {
    this.phase = "reading";
    this.emit();
    this.clock.after(readingTimeMs(this.steps[this.cur]?.caption ?? ""), () => this.advance());
  }

  private advance() {
    const n = this.cur + 1;
    if (this.steps[n]?.complete) this.playStep(n);
    else if (this.live || this.steps[n]) {
      this.phase = "awaiting";
      this.emit();
    } else this.finish();
  }

  // ---------------------------------------------------------------- player controls

  play() {
    if (this.mode !== "explainer" || this.playing) return;
    if (this.phase === "done") {
      this.replay();
      return;
    }
    this.playing = true;
    this.clock.resume();
    this.stage.resume();
    if (this.phase === "shown") {
      // After a jump while paused, the step is fully visible: move on after a beat.
      this.phase = "reading";
      this.clock.after(450, () => this.advance());
    }
    this.advanceIfReady();
    this.emit();
  }

  pause() {
    if (this.mode !== "explainer" || !this.playing) return;
    this.playing = false;
    this.clock.pause();
    this.stage.pause();
    this.emit();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  replay() {
    if (this.mode !== "explainer" || !this.steps[0]?.complete) return;
    this.playing = true;
    this.clock.resume();
    this.stage.resume();
    this.goTo(0);
  }

  /** Jump to step k: earlier steps appear instantly, then k animates (or shows, if paused). */
  goTo(k: number) {
    if (this.mode !== "explainer") return;
    const target = this.steps[k];
    if (!target || !target.complete) return;
    this.clock.clear();
    this.stage.reset();
    for (let s = 0; s < k; s++) for (const a of this.steps[s]!.actions) this.stage.apply(a, 0);
    if (this.playing) {
      this.playStep(k);
    } else {
      for (const a of target.actions) this.stage.apply(a, 0);
      this.cur = k;
      this.phase = "shown";
      this.emit();
    }
  }

  step(delta: number) {
    if (this.mode !== "explainer") return;
    const base = this.cur;
    const k = Math.max(0, Math.min(this.steps.length - 1, base + delta));
    if (k !== this.cur || delta === 0) this.goTo(k);
  }

  // ---------------------------------------------------------------- store

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getState = (): PlayerState => this.state;

  private emit() {
    if (this.mode !== "explainer") return;
    this.state = {
      steps: this.steps.map((s) => ({ caption: s.caption, complete: s.complete })),
      current: this.cur,
      playing: this.playing,
      done: this.phase === "done",
      waiting: this.playing && (this.phase === "awaiting" || (this.cur === -1 && this.phase === "idle")),
    };
    for (const fn of this.listeners) fn();
  }
}
