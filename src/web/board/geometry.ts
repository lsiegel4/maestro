// Hand-drawn chalk geometry. Every shape is built as a polyline (array of points) so its
// length is known exactly: that drives the stroke-dashoffset draw-on animation and lets
// the PNG export replay the same path. Jitter is seeded per element, so a shape looks the
// same every time it is rendered.

export type Pt = [number, number];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** mulberry32: tiny deterministic PRNG returning [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export type Rand = () => number;
const sym = (r: Rand) => r() * 2 - 1;

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function polyLength(pts: Pt[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1]!, pts[i]!);
  return len;
}

const f1 = (n: number) => (Math.round(n * 10) / 10).toString();

export function toPathD(pts: Pt[], close = false): string {
  if (pts.length === 0) return "";
  let d = `M${f1(pts[0]![0])} ${f1(pts[0]![1])}`;
  for (let i = 1; i < pts.length; i++) d += `L${f1(pts[i]![0])} ${f1(pts[i]![1])}`;
  return close ? d + "Z" : d;
}

/** A slightly bowed straight stroke from a to b (a hand never draws a perfect line). */
export function chalkSegment(a: Pt, b: Pt, r: Rand, wobble = 1): Pt[] {
  const len = dist(a, b);
  if (len < 0.5) return [a, b];
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const bow = sym(r) * Math.min(len * 0.01, 2.4) * wobble;
  const n = Math.max(2, Math.min(24, Math.ceil(len / 16)));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const o = Math.sin(Math.PI * t) * bow;
    pts.push([a[0] + (b[0] - a[0]) * t + nx * o, a[1] + (b[1] - a[1]) * t + ny * o]);
  }
  return pts;
}

/** Quadratic curve a -> b bulging `bend` units to the left of the direction of travel. */
export function bentSegment(a: Pt, b: Pt, bend: number): Pt[] {
  const len = dist(a, b);
  if (len < 0.5) return [a, b];
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const c: Pt = [(a[0] + b[0]) / 2 + nx * bend * 2, (a[1] + b[1]) / 2 + ny * bend * 2];
  const n = Math.max(8, Math.min(40, Math.ceil(len / 10)));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
  }
  return pts;
}

/** Two short barbs meeting at `tip`, drawn as one V stroke. `from` sets the direction. */
export function arrowHead(from: Pt, tip: Pt, size = 17): Pt[] {
  const len = dist(from, tip);
  if (len < 0.01) return [];
  const ux = (tip[0] - from[0]) / len;
  const uy = (tip[1] - from[1]) / len;
  const s = Math.min(size, len * 0.6);
  const ang = 0.46; // ~26 degrees
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const b1: Pt = [tip[0] - s * (ux * ca - uy * sa), tip[1] - s * (uy * ca + ux * sa)];
  const b2: Pt = [tip[0] - s * (ux * ca + uy * sa), tip[1] - s * (uy * ca - ux * sa)];
  return [b1, tip, b2];
}

/** Rectangle as one continuous stroke that overshoots its start, like a quick hand. */
export function chalkRect(x: number, y: number, w: number, h: number, r: Rand): Pt[] {
  const j = () => sym(r) * 1.2;
  const tl: Pt = [x + j(), y + j()];
  const tr: Pt = [x + w + j(), y + j()];
  const br: Pt = [x + w + j(), y + h + j()];
  const bl: Pt = [x + j(), y + h + j()];
  const over = Math.min(10, w * 0.15);
  const end: Pt = [tl[0] + over, tl[1] + sym(r) * 1.5];
  const pts: Pt[] = [];
  for (const [a, b] of [
    [tl, tr],
    [tr, br],
    [br, bl],
    [bl, tl],
    [tl, end],
  ] as [Pt, Pt][]) {
    const seg = chalkSegment(a, b, r, 0.8);
    if (pts.length > 0) seg.shift();
    pts.push(...seg);
  }
  return pts;
}

/** Rounded rectangle (node box) as one stroke with a small overshoot. */
export function chalkRoundRect(x: number, y: number, w: number, h: number, rad: number, r: Rand): Pt[] {
  const rr = Math.min(rad, w / 2, h / 2);
  const pts: Pt[] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  };
  const side = (a: Pt, b: Pt) => {
    const seg = chalkSegment(a, b, r, 0.6);
    seg.shift();
    seg.pop();
    pts.push(...seg);
  };
  const start: Pt = [x + rr + sym(r) * 2, y];
  pts.push(start);
  side(start, [x + w - rr, y]);
  corner(x + w - rr, y + rr, -Math.PI / 2);
  side([x + w, y + rr], [x + w, y + h - rr]);
  corner(x + w - rr, y + h - rr, 0);
  side([x + w - rr, y + h], [x + rr, y + h]);
  corner(x + rr, y + h - rr, Math.PI / 2);
  side([x, y + h - rr], [x, y + rr]);
  corner(x + rr, y + rr, Math.PI);
  pts.push([start[0] + Math.min(14, w * 0.2), y + sym(r) * 1.2]);
  return pts;
}

/** Ellipse drawn in one sweep that overlaps itself a little at the end. */
export function chalkEllipse(cx: number, cy: number, rx: number, ry: number, r: Rand, overlap = 0.22): Pt[] {
  const a0 = -Math.PI / 2 + sym(r) * 0.9;
  const sweep = Math.PI * 2 + overlap;
  const phase = r() * Math.PI * 2;
  const wob = 0.01 + r() * 0.008;
  const n = Math.max(28, Math.min(180, Math.ceil(((rx + ry) * Math.PI) / 7)));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + sweep * t;
    // Radius drifts inward slightly so the overlap does not retrace the start exactly.
    const k = 1 + Math.sin(a * 2 + phase) * wob - t * 0.018;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return pts;
}

/** Catmull-Rom spline through the points, sampled into a polyline. */
export function smoothPath(points: Pt[], closed: boolean): Pt[] {
  if (points.length < 3) return points.slice();
  const P = points;
  const n = P.length;
  const get = (i: number): Pt => (closed ? P[((i % n) + n) % n]! : P[Math.max(0, Math.min(n - 1, i))]!);
  const out: Pt[] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const steps = Math.max(4, Math.min(40, Math.ceil(dist(p1, p2) / 8)));
    for (let s = i === 0 ? 0 : 1; s <= steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const c = (a: number, b: number, c2: number, d: number) =>
        0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
      out.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out;
}

/** Point where the ray from a box's center toward `toward` leaves the box. */
export function boxExit(b: Box, toward: Pt): Pt {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const tx = dx === 0 ? Infinity : b.w / 2 / Math.abs(dx);
  const ty = dy === 0 ? Infinity : b.h / 2 / Math.abs(dy);
  const t = Math.min(tx, ty);
  return [cx + dx * t, cy + dy * t];
}

/** "Nice" tick step (1, 2 or 5 times a power of ten) for about `target` ticks. */
export function niceStep(range: number, target: number): number {
  if (!(range > 0) || !(target > 0)) return 1;
  const raw = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const nice = norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10;
  return nice * mag;
}

export function ticks(min: number, max: number, target: number): number[] {
  const step = niceStep(max - min, target);
  const out: number[] = [];
  const start = Math.ceil(min / step - 1e-9) * step;
  for (let v = start; v <= max + step * 1e-9 && out.length < 50; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

export function formatTick(v: number, step: number): string {
  const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));
  const s = v.toFixed(decimals);
  return s.startsWith("-") ? "−" + s.slice(1) : s;
}

export function unionBox(boxes: Box[]): Box {
  if (boxes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function ptsBox(pts: Pt[]): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return pts.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}
