// Chalk texture, generated once per page on small canvases:
// - a grain tile per chalk color, used as an SVG pattern paint for strokes and text, so
//   chalk looks dry and slightly broken without any per-frame filter cost;
// - a static board surface (faint eraser haze and grain), used as a CSS background.

import type { ChalkColor } from "./parse";
import { rng } from "./geometry";

/** Pattern tile size in board units (the tile image is 2x for crisp grain). */
export const GRAIN_UNITS = 128;
const GRAIN_PX = 256;

export type Palette = Record<ChalkColor, string>;

export const DEFAULT_PALETTE: Palette = {
  white: "#eceae2",
  yellow: "#f3d46a",
  pink: "#f1a1b0",
  blue: "#93c9ee",
  green: "#a7dda0",
  orange: "#f4b37a",
  dim: "#8e9c95",
};

export const SLATE = "#23362e";

const CSS_VAR: Record<ChalkColor, string> = {
  white: "--chalk",
  yellow: "--chalk-yellow",
  pink: "--chalk-pink",
  blue: "--chalk-blue",
  green: "--chalk-green",
  orange: "--chalk-orange",
  dim: "--chalk-dim",
};

/** Chalk colors from the design tokens, falling back to the built-in values. */
export function readPalette(el: Element): { palette: Palette; slate: string } {
  const palette = { ...DEFAULT_PALETTE };
  let slate = SLATE;
  try {
    const cs = getComputedStyle(el);
    for (const k of Object.keys(CSS_VAR) as ChalkColor[]) {
      const v = cs.getPropertyValue(CSS_VAR[k]).trim();
      if (v) palette[k] = v;
    }
    const s = cs.getPropertyValue("--slate").trim();
    if (s) slate = s;
  } catch {
    /* defaults */
  }
  return { palette, slate };
}

let grainAlpha: Uint8ClampedArray | null = null;

/** Alpha mask shared by all colors: mostly solid, with sparse pits and a few dry streaks. */
function grainMask(): Uint8ClampedArray {
  if (grainAlpha) return grainAlpha;
  const n = GRAIN_PX;
  const a = new Uint8ClampedArray(n * n);
  const r = rng(0xc4a1c);
  for (let i = 0; i < a.length; i++) {
    const v = r();
    // Most pixels near-opaque; some lighter; a few deep pits where the chalk skipped.
    a[i] = v < 0.07 ? 40 + r() * 90 : v < 0.3 ? 170 + r() * 50 : 225 + r() * 30;
  }
  // Short diagonal dry streaks (chalk dragging over the board's tooth).
  for (let s = 0; s < 90; s++) {
    let x = Math.floor(r() * n);
    let y = Math.floor(r() * n);
    const len = 3 + Math.floor(r() * 7);
    for (let k = 0; k < len; k++) {
      const idx = ((y + n) % n) * n + ((x + n) % n);
      a[idx] = Math.min(a[idx]!, 70 + r() * 60);
      x += 1;
      if (r() < 0.4) y += 1;
    }
  }
  grainAlpha = a;
  return a;
}

function hexToRgb(color: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(color.trim());
  if (!m) return [236, 234, 226];
  let h = m[1]!;
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const tileCache = new Map<string, HTMLCanvasElement>();
const urlCache = new Map<string, string>();

/** Grain tile canvas for one color (null outside the browser). */
export function grainTile(color: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const hit = tileCache.get(color);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = c.height = GRAIN_PX;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(GRAIN_PX, GRAIN_PX);
  const [r, g, b] = hexToRgb(color);
  const mask = grainMask();
  for (let i = 0; i < mask.length; i++) {
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = mask[i]!;
  }
  ctx.putImageData(img, 0, 0);
  tileCache.set(color, c);
  return c;
}

export function grainUrl(color: string): string | null {
  const hit = urlCache.get(color);
  if (hit) return hit;
  const c = grainTile(color);
  if (!c) return null;
  const url = c.toDataURL("image/png");
  urlCache.set(color, url);
  return url;
}

let surface: { grain: string; haze: string } | null = null;

/**
 * Static board surface layers (transparent PNGs drawn over --slate as CSS backgrounds,
 * so they cost nothing per frame): a small repeating grain tile, and a low-res haze of
 * old erasing that is stretched over the whole board.
 */
export function surfaceLayers(): { grain: string; haze: string } | null {
  if (surface) return surface;
  if (typeof document === "undefined") return null;
  const r = rng(0x5ea7e);

  const G = 180;
  const g = document.createElement("canvas");
  g.width = g.height = G;
  const gctx = g.getContext("2d");
  const W = 250;
  const H = 150;
  const h = document.createElement("canvas");
  h.width = W;
  h.height = H;
  const hctx = h.getContext("2d");
  if (!gctx || !hctx) return null;

  const img = gctx.createImageData(G, G);
  const d = img.data;
  for (let i = 0; i < G * G; i++) {
    if (r() < 0.05) {
      const o = i * 4;
      const light = r() < 0.55;
      d[o] = light ? 236 : 6;
      d[o + 1] = light ? 234 : 18;
      d[o + 2] = light ? 226 : 14;
      d[o + 3] = light ? 8 + r() * 12 : 14 + r() * 18;
    }
  }
  gctx.putImageData(img, 0, 0);

  try {
    hctx.filter = "blur(5px)";
  } catch {
    /* unsupported: unblurred sweeps at this alpha are still fine */
  }
  hctx.lineCap = "round";
  for (let i = 0; i < 9; i++) {
    hctx.strokeStyle = `rgba(236,234,226,${0.016 + r() * 0.018})`;
    hctx.lineWidth = 12 + r() * 24;
    hctx.beginPath();
    const y = r() * H;
    const x = r() * W * 0.6;
    hctx.moveTo(x, y);
    hctx.bezierCurveTo(x + 30 + r() * 50, y - 10 + r() * 20, x + 50 + r() * 50, y - 10 + r() * 20, x + 75 + r() * 95, y - 8 + r() * 16);
    hctx.stroke();
  }
  surface = { grain: g.toDataURL("image/png"), haze: h.toDataURL("image/png") };
  return surface;
}
