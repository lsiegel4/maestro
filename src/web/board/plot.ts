// Function sampling for `plot`: uniform samples, clipped to the axes' y-range, with the
// path broken at NaN/Infinity and at discontinuities (tan's asymptotes, 1/x at 0).

import type { Pt } from "./geometry";

export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
}

export function toScreen(f: Frame, mx: number, my: number): Pt {
  return [f.x + ((mx - f.xmin) / (f.xmax - f.xmin)) * f.w, f.y + f.h - ((my - f.ymin) / (f.ymax - f.ymin)) * f.h];
}

/** Inverse of toScreen: board units to math coordinates. */
export function fromScreen(f: Frame, sx: number, sy: number): Pt {
  return [f.xmin + ((sx - f.x) / f.w) * (f.xmax - f.xmin), f.ymin + ((f.y + f.h - sy) / f.h) * (f.ymax - f.ymin)];
}

/** Samples y = fn(x) on [from, to] and returns screen-space polylines inside the frame. */
export function samplePlot(fn: (x: number) => number, frame: Frame, from = frame.xmin, to = frame.xmax, samples?: number): Pt[][] {
  const a = Math.max(Math.min(from, to), frame.xmin);
  const b = Math.min(Math.max(from, to), frame.xmax);
  if (!(b > a)) return [];
  const n = samples ?? Math.max(200, Math.min(900, Math.round(frame.w * 1.4 * ((b - a) / (frame.xmax - frame.xmin)))));
  const lo = frame.ymin;
  const hi = frame.ymax;
  const span = hi - lo;
  const ev = (x: number) => {
    try {
      return fn(x);
    } catch {
      return NaN;
    }
  };
  const inside = (y: number) => y >= lo && y <= hi;
  const between = (v: number, p: number, q: number) => v >= Math.min(p, q) - span * 0.02 && v <= Math.max(p, q) + span * 0.02;

  /** Finds where the curve crosses `bound` between x0 (inside) and x1 (outside); null at a pole. */
  const crossing = (x0: number, x1: number, bound: number): Pt | null => {
    let l = x0;
    let r = x1;
    const sIn = Math.sign(ev(x0) - bound);
    for (let i = 0; i < 18; i++) {
      const m = (l + r) / 2;
      const v = ev(m);
      if (!Number.isFinite(v)) return null;
      if (Math.sign(v - bound) === sIn) l = m;
      else r = m;
    }
    const xm = (l + r) / 2;
    const v = ev(xm);
    if (!Number.isFinite(v) || Math.abs(v - bound) > span * 0.05) return null; // pole, not a crossing
    return toScreen(frame, xm, bound);
  };

  const polys: Pt[][] = [];
  let cur: Pt[] = [];
  const flush = () => {
    if (cur.length >= 2) polys.push(cur);
    cur = [];
  };
  const push = (p: Pt) => {
    const last = cur[cur.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 0.6 && Math.abs(last[1] - p[1]) < 0.6) return;
    cur.push(p);
  };

  let px = NaN;
  let py = NaN;
  for (let i = 0; i <= n; i++) {
    const x = a + ((b - a) * i) / n;
    const y = ev(x);
    if (!Number.isFinite(y)) {
      flush();
      px = x;
      py = NaN;
      continue;
    }
    const inNow = inside(y);
    if (Number.isFinite(py)) {
      const inPrev = inside(py);
      if (inPrev && inNow) {
        if (Math.abs(y - py) > span * 0.4 && !between(ev((px + x) / 2), py, y)) flush();
        push(toScreen(frame, x, y));
      } else if (inPrev && !inNow) {
        const c = crossing(px, x, y > hi ? hi : lo);
        if (c) push(c);
        flush();
      } else if (!inPrev && inNow) {
        flush();
        const c = crossing(x, px, py > hi ? hi : lo);
        if (c) push(c);
        push(toScreen(frame, x, y));
      }
      // Both outside: nothing visible (or an asymptote jump); keep the path broken.
    } else if (inNow) {
      push(toScreen(frame, x, y));
    }
    px = x;
    py = y;
  }
  flush();
  return polys;
}
