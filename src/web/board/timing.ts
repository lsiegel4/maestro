// Draw-on durations and the backlog rule that keeps a live board close to the stream.

import type { Action, SceneElement } from "./scene";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Natural draw-on duration of an element, in ms (before any speed-up). */
export function drawDuration(el: SceneElement): number {
  let strokeLen = 0;
  let chars = 0;
  let hasStroke = false;
  let hasText = false;
  for (const p of el.prims) {
    if (p.t === "stroke" && !p.fade) {
      strokeLen += p.len;
      hasStroke = true;
    } else if (p.t === "text" && !p.fade) {
      chars += p.lines.reduce((s, l) => s + l.length, 0);
      hasText = true;
    } else if (p.t === "eq") {
      chars += Math.min(30, p.tex.length * 0.6);
      hasText = true;
    } else if (p.t === "fill" && !hasStroke) {
      hasStroke = true;
      strokeLen += 60;
    }
  }
  const s = hasStroke ? clamp(170 + strokeLen * 0.42, 200, 440) : 0;
  const t = hasText ? clamp(150 + chars * 13, 180, 440) : 0;
  return clamp(s + t * (hasStroke ? 0.6 : 1), 200, 720);
}

/** Natural duration of an action and how long the next one waits before starting. */
export function actionTiming(a: Action): { dur: number; gap: number } {
  switch (a.type) {
    case "add": {
      const dur = drawDuration(a.el);
      return { dur, gap: dur * 0.82 };
    }
    case "highlight":
      return { dur: 1500, gap: 420 };
    case "erase":
      return { dur: 380, gap: 260 };
    case "move":
      return { dur: 620, gap: 480 };
    case "clear":
      return { dur: 320, gap: 340 };
    case "wait":
      return { dur: 0, gap: a.seconds * 1000 };
    case "step":
    case "slider":
    case "goal":
      return { dur: 0, gap: 0 };
  }
}

/** Board mode never lags more than about this much behind the stream. */
export const LAG_BUDGET_MS = 1000;
/** Shortest draw-on when catching up; below this it would just flicker. */
export const MIN_DUR_MS = 45;
/** With more queued actions than this, the oldest are drawn instantly. */
export const MAX_ANIMATED_BACKLOG = 20;

/**
 * Speed factor (0..1] for the next action, given the natural gaps of everything queued
 * (including the next one). 1 means natural speed.
 */
export function speedFactor(queuedGapsMs: number, budgetMs = LAG_BUDGET_MS): number {
  if (queuedGapsMs <= budgetMs || queuedGapsMs <= 0) return 1;
  return budgetMs / queuedGapsMs;
}

/** Reading time for an explainer caption before advancing. */
export function readingTimeMs(caption: string): number {
  return 1200 + 50 * caption.length;
}
