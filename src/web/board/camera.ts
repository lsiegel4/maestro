// Board camera: the view follows the drawing so the board fills its frame. The tutor always
// draws on the logical 1000x600 canvas; the camera picks which part of it (or more, for a
// tall frame) the SVG shows, by fitting the content's bounding box to the frame's aspect.
//
// - The fitted area only grows within a board (union of everything drawn since the last
//   clear), so the camera pulls back as a drawing grows and never hunts back and forth.
// - A minimum view size caps the zoom, so a lone label doesn't fill the screen.
// - Motion is exponential smoothing toward the target: many small retargets while a board
//   streams blend into one calm move. Reduced motion jumps instead.

import type { Box } from "./geometry";
import { BOARD_H, BOARD_W } from "./scene";

export const FULL_BOARD: Box = { x: 0, y: 0, w: BOARD_W, h: BOARD_H };

export interface FitOptions {
  /** Breathing room around the content, in board units. */
  pad?: number;
  /** Smallest view (caps zoom at about BOARD_W / minW). */
  minW?: number;
  minH?: number;
}

export function unionBox(a: Box | null, b: Box): Box {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The view box showing `content` (or the full board) at the frame's aspect ratio. */
export function fitView(content: Box | null, aspect: number, o: FitOptions = {}): Box {
  const pad = o.pad ?? 44;
  const minW = o.minW ?? 580;
  const minH = o.minH ?? 348;
  const c = content && content.w >= 0 && content.h >= 0 ? content : FULL_BOARD;
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : BOARD_W / BOARD_H;
  let w = Math.max(c.w + 2 * pad, minW);
  let h = Math.max(c.h + 2 * pad, minH);
  if (w / h < a) w = h * a;
  else h = w / a;
  const cx = c.x + c.w / 2;
  const cy = c.y + c.h / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

const close = (a: Box, b: Box) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 0.5;

/** Drives the viewBox of one or more SVG layers (board + student ink) that share coordinates. */
export class Camera {
  private seen: Box | null = null;
  private aspect = BOARD_W / BOARD_H;
  private view: Box;
  private target: Box;
  private raf = 0;
  private last = 0;
  private ro?: ResizeObserver;

  constructor(
    private layers: SVGSVGElement[],
    frame: HTMLElement,
    private reducedMotion: () => boolean,
    /** Time constant of the follow motion (ms); about 3x this to settle. */
    private tau = 170,
    /** A pinned photo: always in view, with little around it. */
    private photo: Box | null = null,
  ) {
    this.seen = photo;
    this.view = this.target = this.fit();
    this.write(this.view);
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(([entry]) => {
        const r = entry?.contentRect;
        if (!r || r.width < 2 || r.height < 2) return;
        this.aspect = r.width / r.height;
        this.retarget(true);
      });
      this.ro.observe(frame);
    }
  }

  /** Something was drawn (or moved) covering `box`. */
  include(box: Box, instant: boolean) {
    this.seen = unionBox(this.seen, box);
    this.retarget(instant);
  }

  /** The board was wiped (clear, reset, explainer jump). */
  reset(instant: boolean) {
    this.seen = this.photo;
    this.retarget(instant);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
  }

  private fit(): Box {
    return fitView(this.seen, this.aspect, this.photo ? { pad: 12 } : {});
  }

  private retarget(instant: boolean) {
    this.target = this.fit();
    if (instant || this.reducedMotion() || typeof requestAnimationFrame === "undefined") {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.view = this.target;
      this.write(this.view);
      return;
    }
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    const k = 1 - Math.exp(-(now - this.last) / this.tau);
    this.last = now;
    const v = this.view;
    const t = this.target;
    this.view = { x: v.x + (t.x - v.x) * k, y: v.y + (t.y - v.y) * k, w: v.w + (t.w - v.w) * k, h: v.h + (t.h - v.h) * k };
    if (close(this.view, t)) this.view = t;
    this.write(this.view);
    this.raf = this.view === t ? 0 : requestAnimationFrame(this.tick);
  };

  private write(b: Box) {
    const vb = `${b.x.toFixed(1)} ${b.y.toFixed(1)} ${b.w.toFixed(1)} ${b.h.toFixed(1)}`;
    for (const svg of this.layers) svg.setAttribute("viewBox", vb);
  }
}
