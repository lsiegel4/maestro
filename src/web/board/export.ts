// PNG export for vision models: replays the scene model (not the DOM) onto a canvas, so
// it is safe in every browser (no tainting from foreignObject) and uses the real web
// font. LaTeX is written as readable plain text (KaTeX HTML cannot be rasterized here).

import type { Pt } from "./geometry";
import { HAND_FONT, HAND_WEIGHT, LINE_HEIGHT } from "./measure";
import type { ChalkColor } from "./parse";
import { FULL_SIZE, type SceneElement } from "./scene";
import { PHOTO_HALO, PHOTO_INK, PHOTO_PLATE_PAD, PHOTO_STROKE, type BoardPhoto } from "./stage";
import { GRAIN_UNITS, grainTile, type Palette } from "./texture";

export interface ExportInput {
  elements: { el: SceneElement; offset: Pt }[];
  title: SceneElement | null;
  ink: string[];
  photo?: BoardPhoto | null;
  palette: Palette;
  slate: string;
  scale?: number;
  /** One line under the board, e.g. the slider values ("a = 1.5, b = 0"). */
  footer?: string;
}

const FOOTER_H = 40;

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ",
  iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ",
  phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};
const SYMBOLS: Record<string, string> = {
  cdot: "·", times: "×", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠", approx: "≈",
  equiv: "≡", sim: "~", propto: "∝", infty: "∞", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐",
  iff: "⇔", implies: "⇒", sum: "Σ", prod: "Π", int: "∫", oint: "∮", partial: "∂", nabla: "∇", sqrt: "√", degree: "°",
  circ: "°", in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨",
  ldots: "…", cdots: "⋯", dots: "…", quad: " ", qquad: "  ", hbar: "ħ", ell: "ℓ", angle: "∠", perp: "⊥", parallel: "∥",
};
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻", n: "ⁿ", i: "ⁱ" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋" };

/** LaTeX to readable Unicode text (best effort, for the PNG export). */
export function latexToText(tex: string): string {
  let s = tex;
  // Innermost groups first so nesting works.
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_m, a: string, b: string) => `${wrap(a)}/${wrap(b)}`)
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, (_m, a: string) => `√${wrap(a)}`)
      .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|mathsf|textbf|boldsymbol|vec|hat|bar|overline)\s*\{([^{}]*)\}/g, "$1")
      .replace(/\^\s*\{([^{}]*)\}/g, (_m, a: string) => sup(a))
      .replace(/_\s*\{([^{}]*)\}/g, (_m, a: string) => sub(a));
    if (s === before) break;
  }
  s = s
    .replace(/\^([0-9a-zA-Z+-])/g, (_m, a: string) => sup(a))
    .replace(/_([0-9a-zA-Z])/g, (_m, a: string) => sub(a))
    .replace(/\\left|\\right|\\displaystyle|\\,|\\;|\\!|\\:/g, "")
    .replace(/\\\\/g, "  ")
    .replace(/\\([a-zA-Z]+)/g, (_m, name: string) => GREEK[name] ?? SYMBOLS[name] ?? name)
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function wrap(a: string): string {
  return /^[\w.]+$/.test(a.trim()) ? a.trim() : `(${a.trim()})`;
}
function sup(a: string): string {
  const chars = [...a];
  return chars.every((c) => SUP[c]) ? chars.map((c) => SUP[c]).join("") : `^(${a})`;
}
function sub(a: string): string {
  const chars = [...a];
  return chars.every((c) => SUB[c]) ? chars.map((c) => SUB[c]).join("") : `_${a.length > 1 ? `(${a})` : a}`;
}

async function fontsReady(sizes: number[]) {
  if (typeof document === "undefined" || !document.fonts) return;
  const loads = [...new Set(sizes)].map((s) => document.fonts.load(`${HAND_WEIGHT} ${s}px "Shantell Sans Variable"`).catch(() => []));
  await Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 800))]);
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

export async function renderPNG(input: ExportInput): Promise<string> {
  const photo = input.photo ?? null;
  const { w: W, h: H } = photo ?? FULL_SIZE;
  // A photo is big as a PNG, and its marks read well at 1x.
  const scale = input.scale ?? (photo ? 1 : 2);
  const canvas = document.createElement("canvas");
  const footerH = input.footer ? FOOTER_H : 0;
  canvas.width = W * scale;
  canvas.height = (H + footerH) * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const all = [...(input.title ? [{ el: input.title, offset: [0, 0] as Pt }] : []), ...input.elements];
  const sizes: number[] = [];
  for (const { el } of all) for (const p of el.prims) if (p.t === "text") sizes.push(p.size);
  const [img] = await Promise.all([photo ? loadImage(photo.url) : null, fontsReady(sizes)]);

  ctx.scale(scale, scale);
  ctx.fillStyle = input.slate;
  ctx.fillRect(0, 0, W, H + footerH);
  // The board area only: nothing drawn spills into the footer.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();

  if (img) ctx.drawImage(img, 0, 0, W, H);

  const patterns = new Map<ChalkColor, CanvasPattern | string>();
  const paint = (c: ChalkColor): CanvasPattern | string => {
    const hit = patterns.get(c);
    if (hit) return hit;
    let out: CanvasPattern | string = input.palette[c];
    const tile = grainTile(input.palette[c]);
    if (tile) {
      const pat = ctx.createPattern(tile, "repeat");
      if (pat) {
        pat.setTransform?.(new DOMMatrix().scale(GRAIN_UNITS / tile.width));
        out = pat;
      }
    }
    patterns.set(c, out);
    return out;
  };

  /** A dark edge around a filled shape, so chalk shows on a light photo. */
  const outline = (d: string) => {
    ctx.strokeStyle = input.slate;
    ctx.lineJoin = "round";
    ctx.lineWidth = PHOTO_HALO * 2;
    ctx.stroke(new Path2D(d));
  };

  for (const { el, offset } of all) {
    ctx.save();
    ctx.translate(offset[0], offset[1]);
    for (const p of el.prims) {
      ctx.save();
      if (p.t === "stroke") {
        ctx.globalAlpha = p.alpha;
        ctx.strokeStyle = paint(p.color);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.lineWidth = photo ? p.width * PHOTO_STROKE : p.width;
        if (photo) {
          ctx.save();
          ctx.strokeStyle = input.slate;
          ctx.lineWidth += PHOTO_HALO * 2;
          ctx.stroke(new Path2D(p.d));
          ctx.restore();
        }
        if (p.dashed) ctx.setLineDash([p.width * 3.4, p.width * 2.9]);
        ctx.stroke(new Path2D(p.d));
      } else if (p.t === "fill") {
        ctx.globalAlpha = p.alpha;
        if (photo) outline(p.d);
        ctx.fillStyle = paint(p.color);
        ctx.fill(new Path2D(p.d));
      } else if (p.t === "text") {
        if (photo) {
          const pad = PHOTO_PLATE_PAD;
          ctx.fillStyle = input.slate;
          ctx.fillRect(p.box.x - pad, p.box.y - pad / 2, p.box.w + pad * 2, p.box.h + pad);
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = paint(p.color);
        ctx.font = `${HAND_WEIGHT} ${p.size}px ${HAND_FONT}`;
        ctx.textAlign = p.anchor === "start" ? "left" : p.anchor === "middle" ? "center" : "right";
        ctx.textBaseline = "middle";
        const lh = p.size * LINE_HEIGHT;
        const y0 = p.y - ((p.lines.length - 1) * lh) / 2;
        p.lines.forEach((line, i) => ctx.fillText(line, p.x, y0 + i * lh));
      } else if (p.t === "eq") {
        ctx.fillStyle = input.palette[p.color];
        ctx.font = `${Math.round(p.size * 1.02)}px "KaTeX_Main", "Cambria Math", "STIX Two Math", "Times New Roman", serif`;
        ctx.textAlign = p.anchor === "start" ? "left" : p.anchor === "middle" ? "center" : "right";
        ctx.textBaseline = "middle";
        ctx.fillText(latexToText(p.tex), p.x, p.y);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  if (input.ink.length) {
    ctx.save();
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = photo ? PHOTO_INK : paint("yellow");
    for (const d of input.ink) {
      if (photo) outline(d);
      ctx.fill(new Path2D(d));
    }
    ctx.restore();
  }
  ctx.restore();

  if (input.footer) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
    ctx.fillRect(0, H, W, footerH);
    ctx.fillStyle = input.palette.white;
    ctx.globalAlpha = 0.9;
    ctx.font = `${HAND_WEIGHT} 19px ${HAND_FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(input.footer, 18, H + footerH / 2, W - 36);
  }
  return canvas.toDataURL("image/png");
}
