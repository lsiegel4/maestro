// Text measurement in board units (1 unit = 1px at font-size N). Uses canvas measureText
// with the handwriting font, falling back to an estimate outside the browser (tests).

import type { TextSize } from "./parse";

export const HAND_FONT = `"Shantell Sans Variable", "Shantell Sans", "Comic Sans MS", "Comic Neue", cursive`;
export const HAND_WEIGHT = 440;

/** Font sizes in board units (the board is 1000 units wide). */
export const FONT_SIZE: Record<TextSize, number> = { sm: 20, md: 26, lg: 34, xl: 46 };

export const LINE_HEIGHT = 1.22;

export type Measure = (text: string, size: number) => number;

let ctx: CanvasRenderingContext2D | null | undefined;
const cache = new Map<string, number>();

/** Rough width for the handwriting font, used when canvas is unavailable. */
export function estimateWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " ") w += 0.3;
    else if ("il.,:;'!|".includes(ch)) w += 0.3;
    else if ("mwMW".includes(ch)) w += 0.85;
    else if (ch >= "A" && ch <= "Z") w += 0.66;
    else w += 0.56;
  }
  return w * size;
}

export const measureText: Measure = (text, size) => {
  if (ctx === undefined) {
    ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  }
  if (!ctx) return estimateWidth(text, size);
  const key = `${size}|${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  ctx.font = `${HAND_WEIGHT} ${size}px ${HAND_FONT}`;
  const w = ctx.measureText(text).width;
  if (cache.size > 4000) cache.clear();
  cache.set(key, w);
  return w;
};

/** Forget cached widths (call after the handwriting font finishes loading). */
export function resetMeasureCache() {
  cache.clear();
}

/** Resolves when the handwriting font is usable, or after `timeoutMs`. Never rejects. */
export function whenHandFontReady(timeoutMs = 700): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  const spec = `${HAND_WEIGHT} 26px "Shantell Sans Variable"`;
  try {
    if (document.fonts.check(spec)) return Promise.resolve();
  } catch {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const t = setTimeout(resolve, timeoutMs);
    document.fonts
      .load(spec)
      .then(() => {
        resetMeasureCache();
        clearTimeout(t);
        resolve();
      })
      .catch(() => resolve());
  });
}
