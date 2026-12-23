// Student ink: pressure-aware freehand strokes over the board (chalk yellow, purple on photos), drawn into
// its own SVG overlay (same 1000x600 viewBox) so it never disturbs the board's elements.

import { getStroke } from "perfect-freehand";

const NS = "http://www.w3.org/2000/svg";

export interface InkStroke {
  d: string;
}

const avg = (a: number, b: number) => (a + b) / 2;

/** Outline polygon from perfect-freehand to a smooth closed SVG path. */
export function outlineToPath(points: number[][]): string {
  const n = points.length;
  if (n < 4) {
    if (n === 0) return "";
    // A tap: a small round dot.
    const [x, y] = points[0] as [number, number];
    return `M${(x - 3).toFixed(2)} ${y.toFixed(2)}a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z`;
  }
  let a = points[0]!;
  let b = points[1]!;
  const c = points[2]!;
  let d = `M${a[0]!.toFixed(2)} ${a[1]!.toFixed(2)}Q${b[0]!.toFixed(2)} ${b[1]!.toFixed(2)} ${avg(b[0]!, c[0]!).toFixed(2)} ${avg(b[1]!, c[1]!).toFixed(2)}T`;
  for (let i = 2; i < n - 1; i++) {
    a = points[i]!;
    b = points[i + 1]!;
    d += `${avg(a[0]!, b[0]!).toFixed(2)} ${avg(a[1]!, b[1]!).toFixed(2)} `;
  }
  return d + "Z";
}

const STROKE_OPTIONS = { size: 7, thinning: 0.55, smoothing: 0.55, streamline: 0.4 } as const;

export class InkSurface {
  readonly strokes: InkStroke[] = [];
  private enabled = false;
  private current: { id: number; points: number[][]; pen: boolean; path: SVGPathElement } | null = null;
  private rect: DOMRect | null = null;
  private raf = 0;
  private group: SVGGElement;

  constructor(
    private svg: SVGSVGElement,
    private paint: string,
    private onChange: (hasInk: boolean) => void,
  ) {
    this.group = document.createElementNS(NS, "g");
    svg.append(this.group);
    svg.addEventListener("pointerdown", this.down);
    svg.addEventListener("pointermove", this.move);
    svg.addEventListener("pointerup", this.up);
    svg.addEventListener("pointercancel", this.up);
    svg.addEventListener("lostpointercapture", this.up);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.svg.removeEventListener("pointerdown", this.down);
    this.svg.removeEventListener("pointermove", this.move);
    this.svg.removeEventListener("pointerup", this.up);
    this.svg.removeEventListener("pointercancel", this.up);
    this.svg.removeEventListener("lostpointercapture", this.up);
    this.group.remove();
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on && this.current) this.finish();
  }

  setPaint(paint: string) {
    this.paint = paint;
    for (const p of this.group.querySelectorAll("path")) p.setAttribute("fill", paint);
  }

  clear() {
    this.current = null;
    this.strokes.length = 0;
    this.group.replaceChildren();
    this.onChange(false);
  }

  private toLocal(e: PointerEvent): number[] {
    // Board coordinates under the pointer, whatever part of the board the camera shows.
    const m = this.svg.getScreenCTM();
    let x: number;
    let y: number;
    if (m) {
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      x = p.x;
      y = p.y;
    } else {
      const r = this.rect ?? this.svg.getBoundingClientRect();
      x = ((e.clientX - r.left) / r.width) * 1000;
      y = ((e.clientY - r.top) / r.height) * 600;
    }
    return [x, y, e.pointerType === "pen" ? Math.max(0.05, e.pressure || 0.5) : 0.5];
  }

  private down = (e: PointerEvent) => {
    if (!this.enabled || this.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    try {
      this.svg.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best effort */
    }
    this.rect = this.svg.getBoundingClientRect();
    const path = document.createElementNS(NS, "path");
    path.setAttribute("fill", this.paint);
    path.setAttribute("fill-opacity", "0.94");
    this.group.append(path);
    this.current = { id: e.pointerId, points: [this.toLocal(e)], pen: e.pointerType === "pen", path };
    this.schedule();
  };

  private move = (e: PointerEvent) => {
    const c = this.current;
    if (!c || e.pointerId !== c.id) return;
    e.preventDefault();
    const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    for (const ce of events.length ? events : [e]) c.points.push(this.toLocal(ce));
    this.schedule();
  };

  private up = (e: PointerEvent) => {
    const c = this.current;
    if (!c || e.pointerId !== c.id) return;
    this.finish();
  };

  private finish() {
    const c = this.current;
    if (!c) return;
    this.current = null;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    const d = this.render(c, true);
    if (d) {
      this.strokes.push({ d });
      this.onChange(true);
    } else c.path.remove();
  }

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.current) this.render(this.current, false);
    });
  }

  private render(c: { points: number[][]; pen: boolean; path: SVGPathElement }, last: boolean): string {
    const outline = getStroke(c.points, { ...STROKE_OPTIONS, simulatePressure: !c.pen, last });
    const d = outlineToPath(outline.length ? outline : c.points);
    c.path.setAttribute("d", d);
    return d;
  }
}
